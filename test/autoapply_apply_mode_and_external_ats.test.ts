import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AutoApplyEngine } from '../src/agent/autoApply/autoApplyEngine';
import { ExternalFormFiller } from '../src/agent/normalApply/externalFormFiller';
import { stealthEngine } from '../src/agent/stealth/stealthEngine';
import { orchestrator } from '../src/agent/workflow/orchestrator';
import { INJECTED_SCANNER_SCRIPT } from '../src/agent/domScanner/injectedScanner';
import type { PersonaData } from '../src/types';

describe('Apply Modes (Easy / Normal / Both) and External ATS Resilience', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(stealthEngine, 'getHumanInterApplicationDelay').mockReturnValue(5);
  });

  const basePersona: PersonaData = {
    fullName: 'Alex Morgan',
    email: 'alex.morgan@example.com',
    phone: '555-0199',
    location: 'San Francisco, CA',
    linkedIn: 'https://linkedin.com/in/alexmorgan',
    gitHub: 'https://github.com/alexmorgan',
    portfolio: 'https://alexmorgan.dev',
    experienceYears: 6,
    minSalary: 160000,
    workPreference: 'Remote',
    tone: 'Professional',
    techStack: ['TypeScript', 'React', 'Node.js'],
    targetRoles: ['Senior Frontend Engineer'],
    verified: true,
    applicationLimit: 5,
  };

  function makeExternalTabMock(url: string, platform: string, displayName: string, fieldId: string, label: string) {
    let didSubmit = false;
    return {
      getURL: () => url,
      executeJavaScript: vi.fn().mockImplementation(async (script: string) => {
        if (script.includes('elementCount') && script.includes('hasActiveBlocker')) {
          return { isComplete: true, hasActiveBlocker: false, hasRequired: true, requiredCount: 1, elementCount: 120 };
        }
        if (script.includes('you have been blocked')) return false;
        if (script.includes('elementCount') && script.includes('hasActiveBlocker')) {
          return { isComplete: true, hasActiveBlocker: false, hasRequired: true, requiredCount: 1, elementCount: 120 };
        }
        if (script.includes('greenhouse') && script.includes('workday') && script.includes('platform')) {
          return {
            platform,
            displayName,
            structure: 'single_page_form',
            stage: 'active_form_step',
            containerSelector: '#application_form',
            hasErrors: false,
            errorCount: 0,
            canAdvance: true,
            canSubmit: true,
          };
        }
        if (script.includes('data-za-action-target') || script.includes('data-za-external-btn')) {
          didSubmit = true;
          return { exists: true, action: 'submit', selector: '#submit_app', text: 'Submit Application', disabled: false };
        }
        if (script.includes('processedElements')) {
          return [{ id: fieldId, label, fieldType: 'text', currentValue: '', required: true, rect: { left: 0, top: 0, width: 120, height: 30 } }];
        }
        if (script.includes('missingRequired') || script.includes('unansweredQuestions')) {
          return { ready: true, missingRequired: [], unansweredQuestions: [], errors: [] };
        }
        if (script.includes('successUrlKeywords')) {
          return { isConfirmed: didSubmit, reason: didSubmit ? 'Confirmed' : '' };
        }
        if (script.includes('atsDomainPattern')) return null;
        if (script.includes('hasCaptcha')) return { kind: 'none', message: '' };
        if (script.trim() === 'location.href') return url;
        return true;
      }),
    };
  }

  it('skips Easy Apply cards and runs external apply when applyMode is "normal"', async () => {
    const clickedCards: number[] = [];
    const openedTabs: string[] = [];
    let currentCardIndex = -1;

    const tab1Webview = {
      getURL: () => 'https://www.linkedin.com/jobs/search/',
      executeJavaScript: vi.fn().mockImplementation(async (script: string) => {
        if (script.includes('elementCount') && script.includes('hasActiveBlocker')) {
          return { isComplete: true, hasActiveBlocker: false, hasRequired: true, requiredCount: 1, elementCount: 120 };
        }
        if (script.includes('you have been blocked')) return false;
        if (script.includes('your application (?:was|has been) sent') || script.includes('SUBMISSION_EVIDENCE_SCRIPT')) {
          return false;
        }
        if (script.includes('isEasyApplyCard') && script.includes('jobs-search-results__list-item')) {
          return [
            { index: 0, title: 'Easy Apply Role', company: 'EasyCo', isApplied: false, isEasyApplyCard: true, url: 'https://www.linkedin.com/jobs/view/1001/' },
            { index: 1, title: 'External Role', company: 'Acme Corp', isApplied: false, isEasyApplyCard: false, url: 'https://www.linkedin.com/jobs/view/1002/' },
          ];
        }
        if (script.includes('cards[') && script.includes('.click()')) {
          if (script.includes('cards[0]')) currentCardIndex = 0;
          if (script.includes('cards[1]')) currentCardIndex = 1;
          clickedCards.push(currentCardIndex);
          return true;
        }
        if (script.includes('jobs-apply-button') && !script.includes('external_apply')) {
          return 'external';
        }
        if (script.includes('external_apply') && script.includes('easy_apply_triggered')) {
          return { status: 'external_apply', url: 'https://boards.greenhouse.io/acme/jobs/1002' };
        }
        return true;
      }),
    };

    const tab2Webview = makeExternalTabMock('https://boards.greenhouse.io/acme/jobs/1002', 'greenhouse', 'Greenhouse ATS', 'first_name', 'First Name');

    const engine = new AutoApplyEngine();
    await engine.startBatchApply(
      tab1Webview as any,
      { ...basePersona, applyMode: 'normal', applicationLimit: 1 },
      'LinkedIn',
      true,
      async (url?: string) => {
        openedTabs.push(url || '');
        return tab2Webview;
      },
      async () => {},
      { stepDelayMs: 0 }
    );

    expect(clickedCards).toEqual([1]);
    expect(openedTabs).toEqual(['https://boards.greenhouse.io/acme/jobs/1002']);
  }, 20000);

  it('ignores external_apply when applyMode is "easy" and opens both in "both" mode', async () => {
    const easyRun = vi.spyOn(orchestrator, 'runApplication').mockResolvedValue({
      outcome: 'submitted',
      stepsExecuted: 1,
      fieldsFilled: 2,
      recoveryCount: 0,
    });

    const openedInEasy: string[] = [];
    const openedInBoth: string[] = [];
    let cardIdx = 0;

    const makeTab1 = (jobOffset: number, tag: string) => ({
      getURL: () => 'https://www.linkedin.com/jobs/search/',
      executeJavaScript: vi.fn().mockImplementation(async (script: string) => {
        if (script.includes('elementCount') && script.includes('hasActiveBlocker')) {
          return { isComplete: true, hasActiveBlocker: false, hasRequired: true, requiredCount: 1, elementCount: 120 };
        }
        if (script.includes('you have been blocked')) return false;
        if (script.includes('your application (?:was|has been) sent') || script.includes('SUBMISSION_EVIDENCE_SCRIPT')) {
          return false;
        }
        if (script.includes('isEasyApplyCard') && script.includes('jobs-search-results__list-item')) {
          return [
            { index: 0, title: `Company Site Role ${tag}`, company: `Beta ${tag}`, isApplied: false, isEasyApplyCard: false, url: `https://www.linkedin.com/jobs/view/${jobOffset + 1}/` },
            { index: 1, title: `Quick Apply Role ${tag}`, company: `Gamma ${tag}`, isApplied: false, isEasyApplyCard: true, url: `https://www.linkedin.com/jobs/view/${jobOffset + 2}/` },
          ];
        }
        if (script.includes('cards[') && script.includes('.click()')) {
          cardIdx = script.includes('cards[0]') ? 0 : 1;
          return true;
        }
        if (script.includes('jobs-apply-button') && !script.includes('external_apply')) {
          return cardIdx === 0 ? 'external' : 'easy';
        }
        if (script.includes('external_apply') && script.includes('easy_apply_triggered')) {
          if (cardIdx === 0) return { status: 'external_apply', url: 'https://jobs.lever.co/beta/2001' };
          return { status: 'easy_apply_triggered' };
        }
        return true;
      }),
    });

    const tab2Webview = makeExternalTabMock('https://jobs.lever.co/beta/2001', 'lever', 'Lever', 'name', 'Full Name');

    const engine = new AutoApplyEngine();
    await engine.startBatchApply(
      makeTab1(2000, 'EasyPass') as any,
      { ...basePersona, applyMode: 'easy', applicationLimit: 2 },
      'LinkedIn',
      true,
      async (url?: string) => {
        openedInEasy.push(url || '');
        return tab2Webview;
      },
      async () => {},
      { stepDelayMs: 0 }
    );
    expect(openedInEasy).toEqual([]);
    expect(easyRun).toHaveBeenCalledTimes(1);

    await engine.startBatchApply(
      makeTab1(3000, 'BothPass') as any,
      { ...basePersona, applyMode: 'both', applicationLimit: 2 },
      'LinkedIn',
      true,
      async (url?: string) => {
        openedInBoth.push(url || '');
        return tab2Webview;
      },
      async () => {},
      { stepDelayMs: 0 }
    );
    expect(openedInBoth).toEqual(['https://jobs.lever.co/beta/2001']);
    expect(easyRun).toHaveBeenCalledTimes(2);
  }, 20000);

  it('ExternalFormFiller loads embedded cross-origin ATS iframe URL when top page has 0 fields and pauses on CAPTCHA/OTP/login gates', async () => {
    const filler = new ExternalFormFiller();
    let loadedUrl = '';
    let hasLoadedFrame = false;
    let didSubmit = false;

    const iframeHostWebview = {
      loadURL: vi.fn().mockImplementation(async (url: string) => {
        loadedUrl = url;
        hasLoadedFrame = true;
      }),
      executeJavaScript: vi.fn().mockImplementation(async (script: string) => {
        if (script.trim() === 'location.href') return 'https://company.com/careers/123';
        if (script.includes('processedElements')) {
          return hasLoadedFrame
            ? [{ id: 'email', label: 'Email', fieldType: 'email', currentValue: '', required: true, rect: { left: 0, top: 0, width: 100, height: 30 } }]
            : [];
        }
        if (script.includes('atsDomainPattern')) {
          return 'https://boards.greenhouse.io/embed/job_app?token=abc';
        }
        if (script.includes('missingRequired') || script.includes('unansweredQuestions')) {
          return { ready: true, missingRequired: [], unansweredQuestions: [], errors: [] };
        }
        if (script.includes('data-za-action-target') || script.includes('data-za-external-btn')) {
          if (hasLoadedFrame) {
            didSubmit = true;
            return { exists: true, action: 'submit', selector: '#submit_app', text: 'Submit Application', disabled: false };
          }
          return { exists: false, action: 'none', text: '', selector: '', disabled: true };
        }
        if (script.includes('successUrlKeywords')) {
          return { isConfirmed: didSubmit, reason: didSubmit ? 'Confirmed' : '' };
        }
        if (script.includes('hasCaptcha')) {
          return { kind: 'none', message: '' };
        }
        return true;
      }),
    };

    const iframeRes = await filler.fillAndSubmitExternalForm(
      iframeHostWebview,
      { ...basePersona, applyMode: 'normal' },
      'Frontend Engineer',
      { companyName: 'Acme', allowSubmit: true, stepDelayMs: 0 }
    );
    expect(loadedUrl).toBe('https://boards.greenhouse.io/embed/job_app?token=abc');
    expect(iframeRes.submitted).toBe(true);
    expect(iframeRes.isConfirmed).toBe(true);

    const gatedWebview = {
      executeJavaScript: vi.fn().mockImplementation(async (script: string) => {
        if (script.trim() === 'location.href') return 'https://acme.myworkdayjobs.com/login';
        if (script.includes('processedElements')) return [];
        if (script.includes('atsDomainPattern')) return null;
        if (script.includes('missingRequired') || script.includes('unansweredQuestions')) {
          return { ready: true, missingRequired: [], unansweredQuestions: [], errors: [] };
        }
        if (script.includes('data-za-action-target') || script.includes('data-za-external-btn')) {
          return { exists: false, action: 'none', text: '', selector: '', disabled: true };
        }
        if (script.includes('successUrlKeywords')) {
          return { isConfirmed: false, reason: '' };
        }
        if (script.includes('hasCaptcha')) {
          return {
            kind: 'login',
            message: 'External ATS requires account sign-in or creation. Sign in inside the browser tab, then resume.',
          };
        }
        return false;
      }),
    };

    const gateRes = await filler.fillAndSubmitExternalForm(
      gatedWebview,
      { ...basePersona, applyMode: 'normal' },
      'Staff Engineer',
      { companyName: 'WorkdayCo', allowSubmit: true, stepDelayMs: 0 }
    );
    expect(gateRes.submitted).toBe(false);
    expect(gateRes.error).toContain('sign-in');

    // Scanner script allows accessible srcdoc/inline iframes while filtering tracking frames
    expect(INJECTED_SCANNER_SCRIPT).toContain('frameDoc.body.children');
    expect(INJECTED_SCANNER_SCRIPT).toContain('googletagmanager');
  }, 15000);
});
