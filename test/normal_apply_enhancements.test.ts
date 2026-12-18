import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createOptionMatchers, matchSelectOption } from '../src/agent/formFiller/optionMatching';
import { findBestLocationOption } from '../src/agent/location/geoIntelligence';
import { parseResumeExperiences, parseResumeEducations } from '../src/agent/normalApply/resumeSectionRepeater';
import { isRarePersonalFactQuestion, resolveQuestion } from '../src/agent/localLlm/questionResolver';
import { QuestionMemoryBank } from '../src/agent/memory/questionMemoryBank';
import { AutoApplyEngine } from '../src/agent/autoApply/autoApplyEngine';
import { ExternalFormFiller } from '../src/agent/normalApply/externalFormFiller';
import { stealthEngine } from '../src/agent/stealth/stealthEngine';
import type { PersonaData } from '../src/types';

describe('Normal Apply: Dial Code, Nearby Location, Repeater, Resume-First, Rare Qs & CAPTCHA', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(stealthEngine, 'getHumanInterApplicationDelay').mockReturnValue(5);
  });

  const candidatePersona: PersonaData = {
    fullName: 'Sai Prasad Chary',
    email: 'sai@example.com',
    phone: '+91 83743 70572',
    location: 'Secunderabad, Telangana, India',
    linkedIn: 'https://linkedin.com/in/sai',
    gitHub: 'https://github.com/sai',
    portfolio: 'https://sai.dev',
    experienceYears: 2,
    minSalary: 1000000,
    workPreference: 'Hybrid',
    tone: 'Professional',
    techStack: ['TypeScript', 'React', 'Node.js'],
    targetRoles: ['Full Stack Engineer'],
    verified: true,
    applicationLimit: 5,
    resumeText: `Sai Prasad Chary
Hyderabad, Telangana, India
Experience
Full Stack Developer - Acme Systems (Jan 2024 - Present)
Built scalable React and Node.js applications and automated CI pipelines.
Education
B.Tech in Computer Science, JNTU Hyderabad (2020 - 2024)
CGPA: 8.6`,
  };

  it('matches +91 / 91+ / IN (+91) phone country codes without breaking numeric boundary checks', () => {
    const matchers = createOptionMatchers();
    expect(matchSelectOption('India (+91)', ['United States (+1)', '91+', 'United Kingdom (+44)'])).toBe('91+');
    expect(matchSelectOption('India (+91)', ['+1', '+91', '+44'])).toBe('+91');
    expect(matchSelectOption('India (+91)', ['US (+1)', 'IN (+91)', 'UK (+44)'])).toBe('IN (+91)');
    expect(matchers.optionMatchScore('1', '10 years')).toBe(0);
  });

  it('selects user city first and falls back to nearest metro/region when dropdown lacks exact city', () => {
    expect(findBestLocationOption('Secunderabad, Telangana, India', ['Mumbai', 'Hyderabad', 'Delhi NCR'], candidatePersona)).toBe('Hyderabad');
    expect(findBestLocationOption('Warangal, Telangana, India', ['Pune', 'Bengaluru', 'Hyderabad'], candidatePersona)).toBe('Hyderabad');
    expect(findBestLocationOption('Noida, India', ['Mumbai', 'Delhi NCR', 'Chennai'], candidatePersona)).toBe('Delhi NCR');
  });

  it('extracts structured experience and education details from resume text', () => {
    const exps = parseResumeExperiences(candidatePersona);
    expect(exps.length).toBeGreaterThanOrEqual(1);
    expect(exps[0].jobTitle).toContain('Full Stack Developer');
    expect(exps[0].company).toContain('Acme Systems');
    expect(exps[0].isCurrent).toBe(true);
    expect(exps[0].startYear).toBe('2024');

    const edus = parseResumeEducations(candidatePersona);
    expect(edus.length).toBe(1);
    expect(edus[0].degree).toBe("Bachelor's Degree");
    expect(edus[0].major).toBe('Computer Science');
    expect(edus[0].gpa).toBe('8.6');
  });

  it('never fabricates unknown rare personal questions (Date of Birth), then reuses once saved', async () => {
    QuestionMemoryBank.getInstance().clear();
    expect(isRarePersonalFactQuestion('Date of Birth')).toBe(true);

    const unresolved = await resolveQuestion(
      {
        id: 'dob',
        name: 'dob',
        label: 'Date of Birth',
        inputType: 'text',
        selector: '#dob',
        required: true,
        currentValue: '',
      } as any,
      candidatePersona
    );
    expect(unresolved.answer).toBe('');

    QuestionMemoryBank.getInstance().addOrUpdateEntry('Date of Birth', '1999-05-14', 'user', 1.0);
    const resolved = await resolveQuestion(
      {
        id: 'dob',
        name: 'dob',
        label: 'Date of Birth',
        inputType: 'text',
        selector: '#dob',
        required: true,
        currentValue: '',
      } as any,
      candidatePersona
    );
    expect(resolved.answer).toBe('1999-05-14');
  });

  it('keeps the filled external tab visible when CAPTCHA blocks submission (never closes tab)', async () => {
    const filler = new ExternalFormFiller();
    const executionOrder: string[] = [];

    const mockExtView = {
      getURL: () => 'https://boards.greenhouse.io/acme/jobs/777',
      executeJavaScript: vi.fn().mockImplementation(async (script: string) => {
        if (script.includes('you have been blocked')) return false;
        if (script.includes('elementCount') && script.includes('hasActiveBlocker')) {
          return { isComplete: true, hasActiveBlocker: false, hasRequired: true, requiredCount: 1, elementCount: 80 };
        }
        if (script.trim() === 'location.href') return 'https://boards.greenhouse.io/acme/jobs/777';
        if (script.includes('candidateInput') && script.includes('hasUpload')) {
          executionOrder.push('upload_check');
          return { hasUpload: false };
        }
        if (script.includes('processedElements')) {
          executionOrder.push('scan_fields');
          return [
            { id: 'full_name', name: 'name', label: 'Full Name', inputType: 'text', tagName: 'input', selector: '#full_name', currentValue: 'Sai Prasad Chary', required: true, rect: { left: 0, top: 0, width: 150, height: 30 } },
          ];
        }
        if (script.includes('missingRequired') || script.includes('unansweredQuestions')) {
          return { ready: true, missingRequired: [], unansweredQuestions: [], errors: [] };
        }
        if (script.includes('data-za-action-target') || script.includes('data-za-external-btn')) {
          return { exists: true, action: 'submit', selector: '#submit', text: 'Submit Application', disabled: false };
        }
        if (script.includes('hasCaptcha')) {
          executionOrder.push('captcha_check');
          return { kind: 'captcha', message: 'External portal requires human CAPTCHA verification. Complete it in the browser, then resume.' };
        }
        return true;
      }),
    };

    const fillRes = await filler.fillAndSubmitExternalForm(mockExtView, candidatePersona, 'Full Stack Engineer', {
      companyName: 'Acme',
      allowSubmit: true,
      stepDelayMs: 0,
    });
    expect(fillRes.submitted).toBe(false);
    expect(fillRes.error).toContain('CAPTCHA');
    // Resume upload check runs BEFORE scanning/filling fields
    expect(executionOrder.indexOf('upload_check')).toBeLessThan(executionOrder.indexOf('scan_fields'));

    // AutoApplyEngine must keep the filled tab open (not call closeTabAndReturn) when manual_intervention_required
    const closedTabs: string[] = [];
    const tab1 = {
      getURL: () => 'https://www.linkedin.com/jobs/search/',
      executeJavaScript: vi.fn().mockImplementation(async (script: string) => {
        if (script.includes('you have been blocked')) return false;
        if (script.includes('elementCount') && script.includes('hasActiveBlocker')) {
          return { isComplete: true, hasActiveBlocker: false, hasRequired: true, requiredCount: 1, elementCount: 80 };
        }
        if (script.includes('your application (?:was|has been) sent') || script.includes('SUBMISSION_EVIDENCE_SCRIPT')) return false;
        if (script.includes('isEasyApplyCard') && script.includes('jobs-search-results__list-item')) {
          return [{ index: 0, title: 'Full Stack Engineer', company: 'Acme', isApplied: false, isEasyApplyCard: false, url: 'https://www.linkedin.com/jobs/view/9001/' }];
        }
        if (script.includes('cards[') && script.includes('.click()')) return true;
        if (script.includes('external_apply') && script.includes('easy_apply_triggered')) {
          return { status: 'external_apply', url: 'https://boards.greenhouse.io/acme/jobs/777' };
        }
        return true;
      }),
    };

    const engine = new AutoApplyEngine();
    await engine.startBatchApply(
      tab1 as any,
      { ...candidatePersona, applyMode: 'normal', applicationLimit: 2 },
      'LinkedIn',
      true,
      async () => mockExtView,
      async () => { closedTabs.push('closed'); },
      { stepDelayMs: 0 }
    );
    expect(closedTabs).toEqual([]);
  }, 15000);
});
