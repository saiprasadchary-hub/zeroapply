import { dismissSubmissionReceipt } from '../recovery/postSubmissionDismissal';
import { detectAtsArchitecture } from '../domScanner/atsDetector';
import { SUBMISSION_EVIDENCE_SCRIPT } from '../normalApply/submissionEvidence';
import { assertSiteAccessible } from '../security/siteAccess';
import type { PersonaData } from '../../types';
import { AgentEngine } from '../orchestrator/agentEngine';
import { ApplicationLogger } from '../tracker/applicationLogger';
import { unansweredQuestionsStore } from '../tracker/unansweredQuestionsStore';
import {
  dailyQuotaManager,
  stealthEngine,
  ensureLinkedInSafeSession,
  uncheckLinkedInFollowCompany,
  handleLinkedInJobSafetyReminder,
} from '../stealth';
import { orchestrator } from '../workflow/orchestrator';
import { checkpointFor } from '../workflow/automationStore';
import { ensureVisualCursor } from '../stealth/agentCursor';
import { processTracker } from '../tracker/processTracker';
import { waitForPageSettled, waitForJobDetailPaneSettled, waitForEasyApplyModalOpened } from '../navigation/pageSettler';
import { ensureAllModalsClosed, dismissInterruptingModals } from '../recovery/modalDismissGuard';
import { normalApplyEngine } from '../normalApply';
import { isAutoScrollJobsEnabled } from '../../settings/settingsManager';

import type { WebviewTarget } from '../domScanner/injectedScanner';

interface JobCardMetadata {
  index: number;
  title: string;
  company: string;
  isApplied: boolean;
  isEasyApplyCard?: boolean;
  url?: string;
}
interface ApplyTriggerResult { status: string; url?: string }

export const MAX_APPLICATIONS_PER_RUN = 50;

export function isExpectedPortalUrl(rawUrl: string, expectedDomain: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase();
    const domain = expectedDomain.toLowerCase();
    return hostname === domain || hostname.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}

export function isAllowedPlatformHost(hostname: string, expectedHost: string): boolean {
  return hostname === expectedHost || hostname.endsWith(`.${expectedHost}`);
}

export class AutoApplyEngine {
  private isRunning = false;
  private stopReason: string | null = null;
  private agentEngine: AgentEngine = new AgentEngine();
  private statusCallback: ((status: string) => void) | null = null;
  private logCallback: ((log: any) => void) | null = null;

  public setStatusCallback(callback: (status: string) => void): void {
    this.statusCallback = callback;
  }

  public setLogCallback(callback: (log: any) => void): void {
    this.logCallback = callback;
  }

  public getAgentEngine(): AgentEngine {
    return this.agentEngine;
  }

  private notifyStatus(status: string): void {
    if (this.statusCallback) {
      try {
        this.statusCallback(status);
      } catch { }
    }
  }

  private notifyLog(message: string, type: 'info' | 'success' | 'error' | 'warning' = 'info'): void {
    if (this.logCallback) {
      try {
        const now = new Date();
        const timestamp =
          now.getHours().toString().padStart(2, '0') +
          ':' +
          now.getMinutes().toString().padStart(2, '0') +
          ':' +
          now.getSeconds().toString().padStart(2, '0');

        this.logCallback({
          id: Math.random().toString(36).substring(2, 9),
          timestamp,
          message,
          type,
        });
      } catch { }
    }
  }

  public async startBatchApply(
    view: WebviewTarget,
    persona: PersonaData,
    platformLabel = 'LinkedIn',
    allowSubmit = false,
    openTab?: (url?: string) => Promise<any | null>,
    closeTabAndReturn?: (tabView?: any) => Promise<void>,
    options: { stepDelayMs?: number; singleJobOnly?: boolean; maxJobs?: number } = {}
  ): Promise<void> {
    this.isRunning = true;
    this.stopReason = null;
    let appliedCount = 0;
    const effectiveSubmit = allowSubmit;
    const activeApplyMode: 'easy' | 'normal' | 'both' =
      persona.applyMode === 'easy' || persona.applyMode === 'normal' || persona.applyMode === 'both'
        ? persona.applyMode
        : 'both';
    const batchLimit = Math.max(1, options.maxJobs ?? persona.applicationLimit ?? 5);
    this.notifyStatus(`Starting Auto-Apply on ${platformLabel} (${activeApplyMode} mode)... (Batch Limit: ${batchLimit} jobs, submit=${effectiveSubmit})`);
    this.notifyLog(`AutoApplyEngine started for ${platformLabel} (Mode: ${activeApplyMode}, Batch Limit: ${batchLimit} jobs max, Daily Quota: ${dailyQuotaManager.getRemainingQuota()} remaining)`, 'info');

    try {
      if (!view || typeof view.executeJavaScript !== 'function') {
        throw new Error('Webview view target is unavailable');
      }

      await assertSiteAccessible(view);

      // Recover a late receipt without reopening or resubmitting the application.
      if (await view.executeJavaScript<boolean>(SUBMISSION_EVIDENCE_SCRIPT).catch(() => false)) {
        const receipt = await view.executeJavaScript<{ title: string; company: string; url: string }>(`(() => {
          const roots = [document];
          for (let i = 0; i < roots.length; i++) for (const el of roots[i].querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
          const text = roots.map(root => root === document ? document.body?.innerText || '' : root.textContent || '').join(' ');
          const match = text.match(/your application (?:was|has been) sent to ([^!\\n]+)/i);
          return { title: document.title.split('|')[0].trim(), company: match?.[1]?.trim() || '', url: location.href };
        })()`);
        if (receipt.company) {
          ApplicationLogger.log({
            portal: platformLabel, jobTitle: receipt.title, companyName: receipt.company, jobUrl: receipt.url,
            status: 'SUCCESS', submissionEvidence: 'LinkedIn application-sent confirmation visible on page.'
          });
          processTracker.recordSubmissionCheck(true, 'Late application-sent receipt verified; no repeat submission.');
          this.notifyStatus(`Application confirmed: ${receipt.title} at ${receipt.company}.`);
          await dismissSubmissionReceipt(view);
          this.notifyLog('Recovered the visible submission receipt without sending another submit click.', 'success');
          return;
        }
      }

      // Enforce Daily Application Safety Quota
      if (!dailyQuotaManager.canApply()) {
        const stats = dailyQuotaManager.getDailyStats();
        this.notifyLog(`Daily application limit reached (${stats.count}/${stats.maxDaily}). Pausing to protect account from platform rate limits.`, 'warning');
        this.notifyStatus(`Daily quota reached (${stats.count}/${stats.maxDaily}). Auto-apply paused until midnight.`);
        this.isRunning = false;
        return;
      }

      // Step 0: Detect target ATS architecture dynamically
      try {
        const ats = await detectAtsArchitecture(view);
        if (ats && ats.platform !== 'generic_portal') {
          platformLabel = ats.displayName;
          this.notifyLog(`Universal ATS Perception: Identified ${ats.displayName} [${ats.structure}]`, 'info');
        }
      } catch { }

      // Universal modern job card selectors covering LinkedIn (modern & classic), Indeed, and testbeds
      const UNIVERSAL_JOB_CARD_SELECTORS = [
        '[componentkey^="job-card-component-ref-"]',
        'a[href*="/jobs/view/"]',
        'li.jobs-search-results-list__list-item',
        'li.jobs-search-results__list-item',
        'div.job-card-container',
        '[data-occludable-job-id]',
        'div[data-job-id]',
        'li[data-occludable-job-id]',
        'div[data-view-name="job-card"]',
        '[data-view-name="job-card"]',
        '.jobs-search-results-list > li',
        '.scaffold-layout__list-container > li',
        '.job-card',
        'div.job_seen_beacon',
      ].join(', ');

      // Step 1: Wait for search page and job listings to fully load and settle (snappy detection)
      this.notifyStatus(`Waiting for ${platformLabel} page to fully load...`);
      await waitForPageSettled(view, {
        timeoutMs: 3500,
        minStableMs: 80,
        requiredSelector: `${UNIVERSAL_JOB_CARD_SELECTORS}, button.jobs-apply-button, button[aria-label^="Easy Apply to " i], .jobs-s-apply button`,
        checkLoaders: false,
      });

      // Initialize visual cursor on target page
      await ensureVisualCursor(view);

      const detectCardsScript = `
        (() => {
          const cardSelectors = ${JSON.stringify(UNIVERSAL_JOB_CARD_SELECTORS)};
          const roots = [document];
          for (let r = 0; r < roots.length; r++) for (const element of roots[r].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot);
          const rawCards = roots.flatMap(root => Array.from(root.querySelectorAll(cardSelectors)));
          // Deduplicate nested card elements (keep outer-most card)
          const cards = rawCards.filter((el) => {
            return !rawCards.some((parent) => parent !== el && parent.contains(el));
          });

          return cards.map((c, i) => {
            const cardText = c.innerText || c.textContent || '';
            const lines = cardText.split('\\n').map(line => line.trim()).filter(Boolean);
            const title = c.querySelector('.job-card__title, .job-card-list__title, .base-search-card__title, h2, h3, a[href*="/jobs/view/"], [role="heading"]')?.textContent?.trim() || lines[0]?.replace(/^Selected,? */i, '') || ('Job ' + (i + 1));
            const company = c.querySelector('.job-card__company, .company-name, [class*="company"], .job-card-container__company-name, .job-card-container__primary-description')?.textContent?.trim() || lines[1] || '';
            const isApplied = /(^|[^a-z])applied([^a-z]|$)/i.test(cardText);
            const isEasyApplyCard = /(?:easy|in|simply)\\s*apply/i.test(cardText)
              || Boolean(c.querySelector('[aria-label*="Easy Apply" i], .job-card-container__apply-method, [data-test-easy-apply-badge]'));
            const id = c.getAttribute('componentkey')?.match(/[0-9]+$/)?.[0] || c.getAttribute('data-occludable-job-id') || c.getAttribute('data-job-id');
            const url = (c.matches('a[href*="/jobs/view/"]') ? c.href : '') || c.querySelector('a[href*="/jobs/view/"]')?.href || (id ? 'https://www.linkedin.com/jobs/view/' + id + '/' : c.querySelector('a[href]')?.href || '');
            return { index: i, title, company, isApplied, isEasyApplyCard, url };
          });
        })()
      `;

      let detectedCards = (await view.executeJavaScript<JobCardMetadata[]>(detectCardsScript).catch(() => [])) || [];

      // If cards are not rendered yet, nudge the feed scroll to dynamically trigger lazy hydration
      if (detectedCards.length === 0 && isAutoScrollJobsEnabled()) {
        this.notifyStatus('Scanning & scrolling job postings feed...');
        await view.executeJavaScript(`
          (async () => {
            const listContainer = document.querySelector(
              '.jobs-search-results-list, .scaffold-layout__list-detail-inner, .jobs-search__left-rail, ul.jobs-search__results-list, [data-view-name="job-search-results-list"], .scaffold-layout__list-container'
            );
            if (listContainer) {
              listContainer.scrollBy({ top: 350, behavior: 'smooth' });
              await new Promise((r) => setTimeout(r, 200));
              listContainer.scrollTo({ top: 0, behavior: 'smooth' });
            } else {
              window.scrollBy({ top: 300, behavior: 'smooth' });
              await new Promise((r) => setTimeout(r, 200));
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          })()
        `).catch(() => { });
        detectedCards = (await view.executeJavaScript<JobCardMetadata[]>(detectCardsScript).catch(() => [])) || [];
      }

      // React may paint the results shell before hydrating job cards. Never
      // interpret one empty scan as a single-job page.
      for (let attempt = 0; detectedCards.length === 0 && this.isRunning && attempt < 10; attempt++) {
        await new Promise<void>(resolve => setTimeout(resolve, 500));
        detectedCards = await view.executeJavaScript<JobCardMetadata[]>(detectCardsScript);
      }
      if (!this.isRunning) return;

      const totalCards = detectedCards.length;

      if (totalCards > 0) {
        this.notifyLog(`Detected ${totalCards} job postings in search results. Initiating multi-job queue...`, 'info');

        for (let cardIndex = 0; cardIndex < Math.min(totalCards, MAX_APPLICATIONS_PER_RUN) && this.isRunning; cardIndex++) {
          if (appliedCount >= batchLimit) {
            this.notifyStatus(`Application batch limit reached (${appliedCount}/${batchLimit} jobs). Completed application pass.`);
            this.notifyLog(`Application batch limit of ${batchLimit} reached (${appliedCount} submitted). Pausing batch.`, 'success');
            break;
          }

          const cardMeta = detectedCards[cardIndex];
          const isCardAlreadyApplied = cardMeta && (
            cardMeta.isApplied
            || ApplicationLogger.hasSubmitted({ jobUrl: cardMeta.url, jobTitle: cardMeta.title, companyName: cardMeta.company, portal: platformLabel })
            || (Boolean(cardMeta.url) && checkpointFor(persona, cardMeta.url || '')?.phase === 'confirmed')
          );
          if (isCardAlreadyApplied) {
            this.notifyLog(`Job ${cardIndex + 1}/${totalCards} (${cardMeta.title}) already applied. Moving to next job...`, 'info');
            continue;
          }
          if (activeApplyMode === 'normal' && cardMeta?.isEasyApplyCard) {
            this.notifyLog(`Job ${cardIndex + 1}/${totalCards} (${cardMeta.title}) is Easy Apply and Apply Mode is Normal Apply. Skipping...`, 'info');
            continue;
          }

          this.notifyStatus(`Going to job ${cardIndex + 1}/${totalCards}: "${cardMeta?.title || 'Role'}" at "${cardMeta?.company || 'Company'}"`);
          this.notifyLog(`Selecting job card ${cardIndex + 1}/${totalCards}: ${cardMeta?.title}`, 'info');

          processTracker.startNewJob(cardMeta?.title || 'Role', cardMeta?.company || 'Company', platformLabel);

          // Clear any lingering modals or discard popups before selecting card
          await ensureAllModalsClosed(view);

          // Ensure LinkedIn session stealth & safety checks
          if (platformLabel.toLowerCase().includes('linkedin')) {
            await ensureLinkedInSafeSession(view);
          }

          // Initialize visual cursor on page
          await ensureVisualCursor(view);

          // Glide cursor to the selected job card and click with smooth scroll
          const clickCardScript = `
            (async () => {
              try {
                const cardSelectors = ${JSON.stringify(UNIVERSAL_JOB_CARD_SELECTORS)};
                const roots = [document];
          for (let r = 0; r < roots.length; r++) for (const element of roots[r].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot);
          const rawCards = roots.flatMap(root => Array.from(root.querySelectorAll(cardSelectors)));
                const cards = rawCards.filter((el) => {
                  return !rawCards.some((parent) => parent !== el && parent.contains(el));
                });

                const target = cards[${cardIndex}];
                if (target) {
                  try {
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  } catch(e) {}
                  const allAnchors = target.querySelectorAll('a[target="_blank"]');
                  allAnchors.forEach((a) => {
                    a.removeAttribute('target');
                    a.setAttribute('target', '_self');
                  });
                  if (target.tagName === 'A') {
                    target.removeAttribute('target');
                    target.setAttribute('target', '_self');
                  }
                  const clickTarget = target.querySelector(
                    'a.job-card-list__title, a.job-card-container__link, a[data-control-name*="job_card"], a[href*="/jobs/view/"], .job-card-list__title, h2 a, h3 a'
                  ) || target;
                  if (clickTarget && clickTarget.tagName === 'A') {
                    clickTarget.removeAttribute('target');
                    clickTarget.setAttribute('target', '_self');
                  }
                  if (window.__zeroapplyCursor?.clickElement) {
                    return await window.__zeroapplyCursor.clickElement(clickTarget, 'AI: Open job');
                  }
                  clickTarget.click();
                  return true;
                }
                return false;
              } catch(e) {
                return false;
              }
            })()
          `;
          await view.executeJavaScript(clickCardScript).catch(() => false);
          // Wait for job details pane to finish loading (no skeleton loaders, Easy Apply button rendered)
          this.notifyStatus(`Waiting for job details to load: "${cardMeta?.title}"...`);

          // For subsequent jobs, simulate reading scroll; for Card 0, LinkedIn already loads the details pane
          if (cardIndex > 0) {
            await view.executeJavaScript(`
              (() => {
                try {
                  const pane = document.querySelector(
                    '.scaffold-layout__detail, .jobs-search__job-details, .job-view-layout, .jobs-details, [data-job-details="true"], .jobs-description__container, .jobs-box__html-content'
                  );
                  if (pane && pane.scrollHeight > pane.clientHeight) {
                    pane.scrollBy({ top: 180, behavior: 'smooth' });
                    setTimeout(() => {
                      pane.scrollTo({ top: 0, behavior: 'smooth' });
                    }, 200);
                  }
                } catch(e) {}
              })()
            `).catch(() => { });
          }
          await waitForJobDetailPaneSettled(view, 3500);

          // Check for Easy Apply or External Apply button
          await ensureVisualCursor(view);
          const applySelector = 'button.jobs-apply-button, .jobs-s-apply button, .jobs-s-apply a, button[aria-label^="Easy Apply to " i], button#main-easy-apply-btn, a.jobs-apply-button, button[data-za-apply-btn], [data-control-name="jobdetails_topcard_inapply"], [aria-label*="Apply on company" i], .jobs-apply-button--top-card button, .jobs-apply-button--top-card a, [data-view-name="job-apply-button"] button, [data-view-name="job-apply-button"] a';
          const inspectApplyTypeScript = `
            (() => {
              try {
                const roots = [document];
                for (let r = 0; r < roots.length; r++) for (const element of roots[r].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot);
                const deepQuery = (selector) => roots.map(root => root.querySelector(selector)).find(Boolean);
                const detailPane = deepQuery('.scaffold-layout__detail, .jobs-search__job-details, .job-view-layout, .jobs-details, .jobs-details__main-content, [data-job-details="true"], .jobs-description__container') || document;
                let btn = detailPane.querySelector(${JSON.stringify(applySelector)}) || deepQuery(${JSON.stringify(applySelector)});
                if (!btn) btn = roots.flatMap(root => Array.from(root.querySelectorAll('button, a[href], [role="button"]'))).find(candidate => {
                  const text = (candidate.textContent || '').trim();
                  const label = candidate.getAttribute('aria-label') || '';
                  return /^(?:easy\\s*apply|apply(?:\\s+now|\\s+externally|\\s+on\\s+company(?:\\s+site|\\s+website)?)?)$/i.test(text)
                    && !/filter|saved|sign\\s*in/i.test(label + ' ' + text)
                    && !candidate.closest('[role="toolbar"], [role="radiogroup"], [componentkey^="job-card-component-ref-"], nav, header')
                    && candidate.getClientRects().length > 0;
                });
                if (!btn || btn.disabled) return 'none';
                const text = (btn.textContent || btn.getAttribute('aria-label') || '').trim();
                return /easy\\s*apply|in\\s*apply/i.test(text) ? 'easy' : 'external';
              } catch {
                return 'none';
              }
            })()
          `;
          if (activeApplyMode !== 'both') {
            const detectedApplyKind = await view.executeJavaScript<'easy' | 'external' | 'none'>(inspectApplyTypeScript).catch(() => 'none');
            if ((activeApplyMode === 'normal' && detectedApplyKind === 'easy') || (activeApplyMode === 'easy' && detectedApplyKind === 'external')) {
              this.notifyLog(`Skipping "${cardMeta?.title || 'Job'}": Apply button (${detectedApplyKind}) does not match "${activeApplyMode}" mode.`, 'info');
              continue;
            }
          }

          const openModalScript = `
            (async function() {
              try {
                const roots = [document];
                for (let r = 0; r < roots.length; r++) for (const element of roots[r].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot);
                const deepQuery = (selector) => roots.map(root => root.querySelector(selector)).find(Boolean);
                const detailPane = deepQuery(
                  '.scaffold-layout__detail, .jobs-search__job-details, .job-view-layout, .jobs-details, .jobs-details__main-content, [data-job-details="true"], .jobs-description__container'
                ) || document;
                const applySelector = 'button.jobs-apply-button, .jobs-s-apply button, .jobs-s-apply a, button[aria-label^="Easy Apply to " i], button#main-easy-apply-btn, a.jobs-apply-button, button[data-za-apply-btn], [data-control-name="jobdetails_topcard_inapply"], [aria-label*="Apply on company" i], .jobs-apply-button--top-card button, .jobs-apply-button--top-card a, [data-view-name="job-apply-button"] button, [data-view-name="job-apply-button"] a';
                let btn = detailPane.querySelector(applySelector);
                if (!btn) {
                  btn = deepQuery(applySelector);
                }
                if (!btn) btn = roots.flatMap(root => Array.from(root.querySelectorAll('button, a[href], [role="button"]'))).find(candidate => {
                  const text = (candidate.textContent || '').trim();
                  const label = candidate.getAttribute('aria-label') || '';
                  return /^(?:easy\\s*apply|apply(?:\\s+now|\\s+externally|\\s+on\\s+company(?:\\s+site|\\s+website)?)?)$/i.test(text)
                    && !/filter|saved|sign\\s*in/i.test(label + ' ' + text)
                    && !candidate.closest('[role="toolbar"], [role="radiogroup"], [componentkey^="job-card-component-ref-"], nav, header')
                    && candidate.getClientRects().length > 0;
                });
                if (btn && !btn.disabled) {
                  const text = (btn.textContent || btn.getAttribute('aria-label') || '').trim();
                  const isEasy = /easy\\s*apply|in\\s*apply/i.test(text);
                  if (isEasy) {
                    if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                      await window.__zeroapplyCursor.clickElement(btn, 'AI: Click "Easy Apply"');
                    } else {
                      const rect = btn.getBoundingClientRect();
                      if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.glideTo === 'function') {
                        window.__zeroapplyCursor.glideTo(rect.left + rect.width / 2, rect.top + rect.height / 2, 'AI: Click "Easy Apply"');
                      }
                      try { if (typeof btn.focus === 'function') btn.focus(); } catch(e) {}
                      btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                      btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                      btn.click();
                    }
                    return { status: 'easy_apply_triggered' };
                  }
                  let capturedUrl = '';
                  try {
                    const origOpen = window.open;
                    window.open = function(u) {
                      if (u) capturedUrl = String(u);
                      return origOpen ? origOpen.apply(this, arguments) : null;
                    };
                  } catch(e) {}

                  const link = btn.closest('a')?.href || (btn.tagName === 'A' ? btn.href : '') || btn.getAttribute('data-href') || '';
                  if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                    await window.__zeroapplyCursor.clickElement(btn, 'AI: Click "Apply" (External)');
                  } else {
                    const rect = btn.getBoundingClientRect();
                    if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.glideTo === 'function') {
                      window.__zeroapplyCursor.glideTo(rect.left + rect.width / 2, rect.top + rect.height / 2, 'AI: Click "Apply" (External)');
                    }
                    try { if (typeof btn.focus === 'function') btn.focus(); } catch(e) {}
                    btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                    btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                    btn.click();
                  }
                  return { status: 'external_apply', url: link || capturedUrl };
                }
                return { status: 'none' };
              } catch(e) {
                return { status: 'none' };
              }
            })()
          `;

          let modalStatus = await view.executeJavaScript<ApplyTriggerResult>(openModalScript).catch((): ApplyTriggerResult => ({ status: 'none' }));
          let statusType = modalStatus?.status || modalStatus;

          if (statusType === 'skipped_wrong_mode') {
            this.notifyLog(`Skipping "${cardMeta?.title || 'Job'}": Apply button does not match "${activeApplyMode}" mode.`, 'info');
            continue;
          }

          if (statusType === 'easy_apply_triggered') {
            processTracker.recordTabOpened('modal');
            if (platformLabel.toLowerCase().includes('linkedin')) {
              await handleLinkedInJobSafetyReminder(view);
            }
            // Wait for Easy Apply application modal to fully open (up to 3 attempts) before form filling!
            this.notifyStatus('Waiting for Easy Apply modal to fully load...');
            let modalOpened = false;
            for (let openAttempt = 1; openAttempt <= 3 && this.isRunning; openAttempt++) {
              modalOpened = await waitForEasyApplyModalOpened(view, 6000);
              if (modalOpened) break;
              if (openAttempt < 3) {
                this.notifyStatus(`Easy Apply modal did not open yet. Retrying (${openAttempt + 1}/3)...`);
                modalStatus = await view.executeJavaScript<ApplyTriggerResult>(openModalScript).catch((): ApplyTriggerResult => ({ status: 'none' }));
                statusType = modalStatus?.status || modalStatus;
                if (statusType !== 'easy_apply_triggered') break;
              }
            }
            if (!modalOpened) {
              this.notifyLog(`Skipping "${cardMeta?.title || 'Job'}": Easy Apply modal did not open after 3 attempts.`, 'warning');
              this.notifyStatus(`Skipped "${cardMeta?.title || 'Job'}". Moving to next job...`);
              await ensureAllModalsClosed(view);
              continue;
            }
            if (platformLabel.toLowerCase().includes('linkedin')) {
              await handleLinkedInJobSafetyReminder(view);
              await uncheckLinkedInFollowCompany(view);
            }
          } else if (statusType === 'external_apply') {
            if (activeApplyMode === 'easy') {
              this.notifyLog(`Skipping "${cardMeta?.title || 'Job'}": external application ignored while Apply Mode is Easy Apply.`, 'info');
              continue;
            }
            if (platformLabel.toLowerCase().includes('linkedin')) {
              await handleLinkedInJobSafetyReminder(view);
            }
            if (openTab) {
              const rawExtUrl = modalStatus?.url || '';
              let externalUrl: string | undefined = undefined;
              if (rawExtUrl) {
                try {
                  const u = new URL(rawExtUrl);
                  const host = u.hostname.toLowerCase();
                  const isInternalPortal = (host.includes('linkedin.com') || host.includes('indeed.com')) && (
                    u.pathname.includes('/jobs/search') ||
                    u.pathname.includes('/jobs/view') ||
                    u.pathname.includes('/jobs/') ||
                    u.searchParams.has('currentJobId')
                  );
                  if (!isInternalPortal) {
                    externalUrl = rawExtUrl;
                  }
                } catch { }
              }
              let extResult: Awaited<ReturnType<typeof normalApplyEngine.executeNormalApply>> = { outcome: 'skipped', stepsExecuted: 0, fieldsFilled: 0 };
              for (let extAttempt = 1; extAttempt <= 3 && this.isRunning; extAttempt++) {
                extResult = await normalApplyEngine.executeNormalApply(
                  {
                    jobTitle: cardMeta?.title || persona.targetRoles[0] || 'Software Engineer',
                    companyName: cardMeta?.company || 'Target Company',
                    platform: platformLabel,
                    externalUrl,
                    cardIndex,
                    jobUrl: cardMeta?.url,
                  },
                  persona,
                  {
                    openTab,
                    closeTabAndReturn,
                    notifyStatus: (s) => this.notifyStatus(s),
                    notifyLog: (m, t) => this.notifyLog(m, t),
                  },
                  {
                    allowSubmit: effectiveSubmit,
                    stepDelayMs: options.stepDelayMs ?? 650,
                    maxSteps: 15,
                  }
                );
                if (extResult.outcome === 'submitted' || extResult.outcome === 'skipped' || extResult.outcome === 'manual_intervention_required') break;
                if (extAttempt < 3 && !options.singleJobOnly) {
                  this.notifyStatus(`Retrying external application for "${cardMeta?.title || 'Job'}" (${extAttempt + 1}/3)...`);
                  await new Promise((r) => setTimeout(r, 600));
                }
              }

              if (!this.isRunning) break;
              if (extResult.outcome === 'submitted') {
                appliedCount++;
                processTracker.recordMovingToNext(detectedCards[cardIndex + 1]?.title);

                if (options.singleJobOnly) {
                  this.notifyStatus(`Demo finished. External application completed!`);
                  break;
                }

                if (appliedCount >= batchLimit) {
                  this.notifyStatus(`Application batch limit reached (${appliedCount}/${batchLimit} jobs). Completed application pass.`);
                  this.notifyLog(`Completed ${appliedCount} job application(s) (Application Batch Limit: ${batchLimit} reached). Pausing batch.`, 'success');
                  break;
                }

                // Humanized Gaussian inter-application delay
                const interDelay = stealthEngine.getHumanInterApplicationDelay();
                this.notifyLog(`Stealth Pacing: pausing ${(interDelay / 1000).toFixed(1)}s before selecting next job posting...`, 'info');

                await new Promise((r) => setTimeout(r, interDelay));
                continue;
              } else if (extResult.outcome === 'manual_intervention_required') {
                // Keep the filled external tab visible so user can solve CAPTCHA, enter OTP/sign-in, or answer rare questions (like DOB).
                this.notifyStatus(extResult.error || 'Action needed on filled external application. Tab kept open in Browser.');
                this.notifyLog(`Paused on "${cardMeta?.title || 'Job'}" with filled tab open: ${extResult.error || 'Manual input needed'}`, 'warning');
                this.isRunning = false;
                break;
              } else {
                await closeTabAndReturn?.().catch(() => { });
                if (options.singleJobOnly) {
                  this.notifyStatus(extResult.error || 'External application needs completion. Keeping tab open.');
                  this.notifyLog(`New tab kept open: application for "${cardMeta?.title || 'Job'}" requires completion before returning to main search list.`, 'warning');
                  break;
                }
                this.notifyLog(`Skipping "${cardMeta?.title || 'Job'}" after 3 attempts (${extResult.error || extResult.outcome}). Moving to next job...`, 'warning');
                this.notifyStatus(`Skipped "${cardMeta?.title || 'Job'}". Moving to next job...`);
                continue;
              }
            }

            this.notifyLog(`Job ${cardIndex + 1} has external application link. Moving to next job...`, 'info');
            await new Promise((r) => setTimeout(r, 600));
            continue;
          } else if (statusType === 'none') {
            this.notifyLog(`Job ${cardIndex + 1} has no open apply button. Moving to next job...`, 'info');
            continue;
          }

          this.notifyStatus(`Filling application for "${cardMeta?.title || 'Job'}"...`);
          this.notifyLog(`Easy Apply modal opened for ${cardMeta?.title}. Executing application with 3D Purple Visual Cursor & Local Qwen...`, 'success');
          await new Promise((r) => setTimeout(r, 150));

          // Execute full orchestrated application up to 3 attempts; if still incomplete, skip cleanly to the next job
          const configuredDelay = options.stepDelayMs ?? 400;
          const MAX_JOB_APPLICATION_ATTEMPTS = 3;
          let appResult: Awaited<ReturnType<typeof orchestrator.runApplication>> = {
            outcome: 'skipped',
            stepsExecuted: 0,
            fieldsFilled: 0,
            recoveryCount: 0,
          };
          let isEasyApplySubmitted = false;

          for (let jobAttempt = 1; jobAttempt <= MAX_JOB_APPLICATION_ATTEMPTS && this.isRunning; jobAttempt++) {
            appResult = await orchestrator.runApplication(view, persona, {
              allowSubmit: effectiveSubmit,
              companyName: cardMeta?.company,
              jobTitle: cardMeta?.title,
              maxSteps: 12,
              stepDelayMs: configuredDelay,
              isCancelled: () => !this.isRunning,
            });
            this.notifyLog(
              `Attempt ${jobAttempt}/${MAX_JOB_APPLICATION_ATTEMPTS} for "${cardMeta?.title}": outcome=${appResult.outcome}, fields=${appResult.fieldsFilled}`,
              appResult.outcome === 'submitted' ? 'success' : 'info'
            );

            isEasyApplySubmitted = appResult.outcome === 'submitted';
            if (!isEasyApplySubmitted) {
              const pageSubmissionDetected = await view.executeJavaScript<boolean>(SUBMISSION_EVIDENCE_SCRIPT).catch(() => false);
              if (pageSubmissionDetected) {
                isEasyApplySubmitted = true;
                this.notifyLog(`Submission confirmed via page inspection for "${cardMeta?.title}".`, 'success');
              }
            }

            if (isEasyApplySubmitted || !this.isRunning || appResult.error?.includes('previous submission')) {
              break;
            }
            if (options.singleJobOnly) {
              break;
            }
            if (jobAttempt < MAX_JOB_APPLICATION_ATTEMPTS) {
              this.notifyLog(
                `Retrying "${cardMeta?.title}" (${jobAttempt + 1}/${MAX_JOB_APPLICATION_ATTEMPTS}) to fill remaining details: ${appResult.error || appResult.outcome}`,
                'warning'
              );
              this.notifyStatus(`Retrying "${cardMeta?.title}" (${jobAttempt + 1}/${MAX_JOB_APPLICATION_ATTEMPTS})...`);
              await new Promise((r) => setTimeout(r, 300));
            }
          }

          processTracker.recordSubmissionCheck(isEasyApplySubmitted, isEasyApplySubmitted ? 'Easy Apply submitted cleanly!' : 'Skipped after 3 attempts.');

          if (!this.isRunning) {
            break;
          }

          if (isEasyApplySubmitted) {
            appliedCount++;
            processTracker.recordMovingToNext(detectedCards[cardIndex + 1]?.title);

            // Close success / completion modal so we return cleanly to the search list
            await new Promise((r) => setTimeout(r, 350));
            await ensureVisualCursor(view);
            await view.executeJavaScript(`
              (async () => {
                try {
                  const modal = document.querySelector(
                    '#easy-apply-modal-overlay.active, .jobs-easy-apply-modal, [role="dialog"][aria-modal="true"], [role="dialog"], .artdeco-modal'
                  );
                  // If modal is already closed, do NOT search document and do NOT click anything!
                  if (!modal) return true;

                  // Priority 1: "Not now" button on the post-submission upsell dialog
                  // Strictly dismiss upsell prompts WITHOUT updating candidate profile
                  const allButtons = Array.from(modal.querySelectorAll('button, [role="button"], a.artdeco-button, a[role="button"]'));
                  const notNowBtn = allButtons.find(b => {
                    const txt = (b.textContent || b.getAttribute('aria-label') || '').trim().toLowerCase();
                    if (/update.*profile|save.*profile|add.*skills.*profile|add.*to.*profile/i.test(txt)) return false;
                    return /not\s*now|no\s*thanks|maybe\s*later/i.test(txt);
                  });
                  if (notNowBtn) {
                    if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                      await window.__zeroapplyCursor.clickElement(notNowBtn, 'AI: Click "Not now" (Skip profile update)');
                    } else {
                      notNowBtn.click();
                    }
                    return true;
                  }

                  // Priority 2: Modal's own Close / Dismiss / 'X' button
                  const closeBtn = modal.querySelector(
                    'button.artdeco-modal__dismiss, [data-test-modal-close-btn], button[data-control-name*="close"], button:has(li-icon[type="cancel-icon"]), button:has(svg[data-test-icon*="close"])'
                  );

                  if (closeBtn) {
                    if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                      await window.__zeroapplyCursor.clickElement(closeBtn, 'AI: Application Sent! Dismissing confirmation');
                    } else {
                      closeBtn.click();
                    }
                    return true;
                  }

                  // Priority 3: Success "Done" button
                  const doneBtn = modal.querySelector(
                    '#btn-success-done, [data-test-modal-close-btn], .success-view button, [class*="application-submitted"] button, [data-za-action="done"]'
                  );
                  if (doneBtn) {
                    const doneTxt = (doneBtn.textContent || '').trim().toLowerCase();
                    if (!/update.*profile|save.*profile/i.test(doneTxt)) {
                      if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                        await window.__zeroapplyCursor.clickElement(doneBtn, 'AI: Application Sent! Click Done');
                      } else {
                        doneBtn.click();
                      }
                      return true;
                    }
                  }

                  return false;
                } catch(e) {
                  return false;
                }
              })()
            `).catch(() => { });
            await new Promise((r) => setTimeout(r, 500));
            await dismissSubmissionReceipt(view);
            await ensureAllModalsClosed(view);

            // Log application
            ApplicationLogger.log({
              portal: platformLabel,
              jobTitle: cardMeta?.title || persona.targetRoles[0] || 'Software Engineer',
              companyName: cardMeta?.company || 'Target Company',
              status: 'SUCCESS',
              jobUrl: cardMeta?.url,
              evidenceId: appResult.evidenceId, evidenceError: appResult.evidenceError,
              fieldsFilled: appResult.fieldsFilled || 5,
              totalFields: appResult.fieldsFilled || 5,
            });

            dailyQuotaManager.recordApplication();
            const remaining = dailyQuotaManager.getRemainingQuota();
            this.notifyLog(`✓ Submitted application for "${cardMeta?.title}". Daily quota remaining: ${remaining}`, 'success');

            if (options.singleJobOnly) {
              this.notifyStatus(`Demo finished. Application submitted and confirmed!`);
              this.notifyLog(`Single-job demonstration complete. Pausing so you can inspect the result.`, 'success');
              break;
            }

            if (appliedCount >= batchLimit) {
              this.notifyStatus(`Application batch limit reached (${appliedCount}/${batchLimit} jobs). Completed application pass.`);
              this.notifyLog(`Completed ${appliedCount} job application(s) (Application Batch Limit: ${batchLimit} reached). Pausing batch.`, 'success');
              break;
            }

            this.notifyStatus(`${appliedCount}/${batchLimit} applications confirmed. Moving to next job...`);

            // Safeguard: halt loop if daily cap reached
            if (!dailyQuotaManager.canApply()) {
              this.notifyLog('Daily application safety limit reached. Pausing batch to safeguard account.', 'warning');
              break;
            }

            // Humanized Gaussian inter-application delay before advancing to next job posting
            const interDelay = stealthEngine.getHumanInterApplicationDelay();
            this.notifyLog(`Stealth Pacing: pausing ${(interDelay / 1000).toFixed(1)}s before selecting next job posting...`, 'info');

            await new Promise((r) => setTimeout(r, interDelay));
          } else {
            // If skipped due to a previous submission, smoothly move to the next job in batch
            if (appResult.outcome === 'skipped' && appResult.error?.includes('previous submission')) {
              this.notifyLog(`Skipping "${cardMeta?.title}": ${appResult.error}`, 'info');
              this.notifyStatus(`Skipped "${cardMeta?.title}" (previous submission protected). Moving to next job...`);
              await ensureAllModalsClosed(view);
              continue;
            }
            if (options.singleJobOnly) {
              // Single-job mode keeps modal open for inspection
              this.notifyLog(`Easy Apply for "${cardMeta?.title}" is open on screen (${appResult.outcome}). Modal kept open for user review.`, 'warning');
              this.notifyStatus(`Application paused for "${cardMeta?.title}": ${this.stopReason || appResult.error || 'Review form on screen.'}`);
              break;
            }
            // Batch mode: after 3 unsuccessful attempts, dismiss the modal cleanly and advance to the next job
            const pendingQuestions = unansweredQuestionsStore.getPendingCount();
            this.notifyLog(`Skipping "${cardMeta?.title}" after ${MAX_JOB_APPLICATION_ATTEMPTS} attempts (${appResult.error || appResult.outcome}). Closing modal and moving to next job...`, 'warning');
            this.notifyStatus(
              pendingQuestions > 0
                ? `Skipped "${cardMeta?.title}" after 3 tries — answer saved in Alerts (${pendingQuestions} pending).`
                : `Skipped "${cardMeta?.title}" after 3 tries. Moving to next job...`
            );
            await ensureAllModalsClosed(view);
            await new Promise((r) => setTimeout(r, 200));
            continue;
          }
        }

        if (appliedCount >= batchLimit) this.notifyStatus(`Auto-Apply completed: ${appliedCount} confirmed applications.`);
      } else {
        // Fallback for single job detail view
        await ensureVisualCursor(view);

        // Detect job metadata from page
        const singleMetaScript = `
          (() => {
            const title = document.querySelector('#detail-job-title, .jobs-unified-top-card__job-title, .job-details__title')?.textContent?.trim() || document.title.split('|')[0].trim();
            const company = document.querySelector('#detail-company-name, .jobs-unified-top-card__company-name, .job-details__company, .company-name')?.textContent?.trim() || document.title.split('|')[1]?.trim() || '';
            return { title, company };
          })()
        `;
        const pageMeta = await view.executeJavaScript<{ title: string; company: string }>(singleMetaScript).catch(() => ({ title: '', company: '' }));
        const singleJobTitle = pageMeta?.title || detectedCards[0]?.title || persona.targetRoles[0] || 'Software Engineer';
        const singleCompany = pageMeta?.company || detectedCards[0]?.company || 'Target Company';

        const singleJobUrl = await view.executeJavaScript<string>('window.location.href').catch(() => '');
        if (ApplicationLogger.hasSubmitted({ jobUrl: singleJobUrl, jobTitle: singleJobTitle, companyName: singleCompany, portal: platformLabel })
          || (Boolean(singleJobUrl) && checkpointFor(persona, singleJobUrl)?.phase === 'confirmed')) {
          this.notifyStatus('Already submitted this application. Skipping.');
          return;
        }
        processTracker.startNewJob(singleJobTitle, singleCompany, platformLabel);

        this.notifyStatus('Waiting for job detail view to settle...');
        await waitForPageSettled(view, {
          timeoutMs: 3000,
          minStableMs: 100,
          requiredSelector: 'button.jobs-apply-button, button[aria-label^="Easy Apply to " i], button#main-easy-apply-btn, a.jobs-apply-button, .jobs-s-apply button, button[data-za-apply-btn], [data-view-name="job-apply-button"] button',
          checkLoaders: false,
        });

        const singleApplyScript = `
          (async function() {
            try {
              const roots = [document];
              for (let r = 0; r < roots.length; r++) for (const element of roots[r].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot);
              let btn = roots.map(root => root.querySelector('button.jobs-apply-button, button[aria-label^="Easy Apply to " i], button#main-easy-apply-btn, a.jobs-apply-button, .jobs-s-apply button, .jobs-s-apply a, button[data-za-apply-btn], [data-control-name="jobdetails_topcard_inapply"], [aria-label*="Apply on company" i]')).find(Boolean);
              if (!btn) btn = roots.flatMap(root => Array.from(root.querySelectorAll('button, a[href], [role="button"]'))).find(candidate => /^(?:easy\\s*apply|apply(?:\\s+now|\\s+externally|\\s+on\\s+company(?:\\s+site|\\s+website)?)?)$/i.test((candidate.textContent || '').trim()) && !/filter|saved|sign\\s*in/i.test((candidate.getAttribute('aria-label') || '') + ' ' + (candidate.textContent || '')) && !candidate.closest('[role="toolbar"], [role="radiogroup"], [componentkey^="job-card-component-ref-"], nav, header') && candidate.getClientRects().length > 0);
              if (btn && !btn.disabled) {
                const text = (btn.textContent || btn.getAttribute('aria-label') || '').trim();
                if (/easy\\s*apply|in\\s*apply/i.test(text)) {
                  if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                    await window.__zeroapplyCursor.clickElement(btn, 'AI: Click "Easy Apply"');
                  } else {
                    btn.click();
                  }
                  return { status: 'easy_apply' };
                }
                let capturedUrl = '';
                try {
                  const origOpen = window.open;
                  window.open = function(u) {
                    if (u) capturedUrl = String(u);
                    return origOpen ? origOpen.apply(this, arguments) : null;
                  };
                } catch(e) {}

                const link = btn.closest('a')?.href || (btn.tagName === 'A' ? btn.href : '') || btn.getAttribute('data-href') || '';
                if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                  await window.__zeroapplyCursor.clickElement(btn, 'AI: Click "Apply" (External)');
                } else {
                  btn.click();
                }
                return { status: 'external_apply', url: link || capturedUrl };
              }
              return { status: 'none' };
            } catch(e) {
              return { status: 'none' };
            }
          })()
        `;

        if (activeApplyMode !== 'both') {
          const singleKind = await view.executeJavaScript<'easy' | 'external' | 'none'>(`
            (() => {
              const roots = [document];
              for (let r = 0; r < roots.length; r++) for (const element of roots[r].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot);
              let btn = roots.map(root => root.querySelector('button.jobs-apply-button, button[aria-label^="Easy Apply to " i], button#main-easy-apply-btn, a.jobs-apply-button, .jobs-s-apply button, .jobs-s-apply a, button[data-za-apply-btn], [data-control-name="jobdetails_topcard_inapply"], [aria-label*="Apply on company" i]')).find(Boolean);
              if (!btn) btn = roots.flatMap(root => Array.from(root.querySelectorAll('button, a[href], [role="button"]'))).find(candidate => /^(?:easy\\s*apply|apply(?:\\s+now|\\s+externally|\\s+on\\s+company(?:\\s+site|\\s+website)?)?)$/i.test((candidate.textContent || '').trim()) && !/filter|saved|sign\\s*in/i.test((candidate.getAttribute('aria-label') || '') + ' ' + (candidate.textContent || '')) && !candidate.closest('[role="toolbar"], [role="radiogroup"], [componentkey^="job-card-component-ref-"], nav, header') && candidate.getClientRects().length > 0);
              if (!btn || btn.disabled) return 'none';
              const text = (btn.textContent || btn.getAttribute('aria-label') || '').trim();
              return /easy\\s*apply|in\\s*apply/i.test(text) ? 'easy' : 'external';
            })()
          `).catch(() => 'none');
          if ((activeApplyMode === 'normal' && singleKind === 'easy') || (activeApplyMode === 'easy' && singleKind === 'external')) {
            this.notifyStatus(`Skipped "${singleJobTitle}": Apply Mode is set to ${activeApplyMode}.`);
            this.notifyLog(`Skipped "${singleJobTitle}" because its apply button (${singleKind}) does not match "${activeApplyMode}" mode.`, 'info');
            return;
          }
        }

        const applyResult = await view.executeJavaScript<ApplyTriggerResult>(singleApplyScript).catch((): ApplyTriggerResult => ({ status: 'none' }));

        if (applyResult?.status === 'external_apply' && openTab) {
          const extResult = await normalApplyEngine.executeNormalApply(
            {
              jobTitle: singleJobTitle,
              companyName: singleCompany,
              platform: platformLabel,
              externalUrl: applyResult.url || undefined,
            },
            persona,
            {
              openTab,
              closeTabAndReturn,
              notifyStatus: (s) => this.notifyStatus(s),
              notifyLog: (m, t) => this.notifyLog(m, t),
            },
            {
              allowSubmit: effectiveSubmit,

              stepDelayMs: options.stepDelayMs ?? 650,
              maxSteps: 15,
            }
          );

          if (extResult.outcome === 'submitted') {
            this.notifyStatus(`Normal application complete! Returned to 1st tab.`);
          } else {
            this.notifyStatus(extResult.error || 'Normal application tab kept open until completely filled and submitted.');
          }
          return;
        }

        if (applyResult?.status === 'easy_apply') {
          processTracker.recordTabOpened('modal');
          this.notifyStatus('Waiting for Easy Apply application modal to fully load...');
          await waitForEasyApplyModalOpened(view, 8000);
          this.notifyLog('Easy Apply modal opened and fully settled', 'success');
        }

        // A missing Apply button is not an open application. In particular,
        // already-applied result pages must never enter the form orchestrator.
        if (applyResult?.status !== 'easy_apply') {
          const hasDialog = await waitForEasyApplyModalOpened(view, 1500);
          if (!hasDialog) {
            this.notifyStatus('No open application or available Apply button was found. Refresh the job results and retry.');
            this.notifyLog('Job discovery returned no cards and no application was open; form filling was not started.', 'warning');
            return;
          }
        }

        // Execute full orchestrated application with 3D Purple Visual Cursor & Local Qwen
        await ensureVisualCursor(view);
        const appRes = await orchestrator.runApplication(view, persona, {
          allowSubmit: effectiveSubmit,
          companyName: singleCompany,
          jobTitle: singleJobTitle,
          maxSteps: 12,
          stepDelayMs: 400,
          isCancelled: () => !this.isRunning,
        });
        this.notifyLog(`Application completed: outcome=${appRes.outcome}, fields=${appRes.fieldsFilled}`, 'success');

        let isEasyApplySubmitted = appRes.outcome === 'submitted';

        if (!isEasyApplySubmitted) {
          const pageSubmissionDetected = await view.executeJavaScript<boolean>(SUBMISSION_EVIDENCE_SCRIPT).catch(() => false);

          if (pageSubmissionDetected) {
            isEasyApplySubmitted = true;
            this.notifyLog(`Submission confirmed via page inspection.`, 'success');
          }
        }

        processTracker.recordSubmissionCheck(isEasyApplySubmitted, isEasyApplySubmitted ? 'Easy Apply submitted cleanly!' : 'Form advance halted.');

        if (isEasyApplySubmitted) {
          // Close completion modal with visual cursor ONLY when submitted
          await new Promise((r) => setTimeout(r, 600));
          await view.executeJavaScript(`
            (async () => {
              try {
                const modal = document.querySelector(
                  '#easy-apply-modal-overlay.active, .jobs-easy-apply-modal, [role="dialog"][aria-modal="true"], [role="dialog"], .artdeco-modal'
                );
                // If modal is already closed, do NOT search document and do NOT click anything!
                if (!modal) return true;

                // Priority 1: "Not now" button on the post-submission upsell dialog
                // Strictly dismiss upsell prompts WITHOUT updating candidate profile
                const allButtons = Array.from(modal.querySelectorAll('button, [role="button"], a.artdeco-button, a[role="button"]'));
                const notNowBtn = allButtons.find(b => {
                  const txt = (b.textContent || b.getAttribute('aria-label') || '').trim().toLowerCase();
                  if (/update.*profile|save.*profile|add.*skills.*profile|add.*to.*profile/i.test(txt)) return false;
                  return /not\s*now|no\s*thanks|maybe\s*later/i.test(txt);
                });
                if (notNowBtn) {
                  if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                    await window.__zeroapplyCursor.clickElement(notNowBtn, 'AI: Click "Not now" (Skip profile update)');
                  } else {
                    notNowBtn.click();
                  }
                  return true;
                }

                // Priority 2: Modal's own Close / Dismiss / 'X' button
                const closeBtn = modal.querySelector(
                  'button.artdeco-modal__dismiss, [data-test-modal-close-btn], button[data-control-name*="close"], button:has(li-icon[type="cancel-icon"]), button:has(svg[data-test-icon*="close"])'
                );

                if (closeBtn) {
                  if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                    await window.__zeroapplyCursor.clickElement(closeBtn, 'AI: Application Sent! Dismissing confirmation');
                  } else {
                    closeBtn.click();
                  }
                  return true;
                }

                // Priority 3: Success "Done" button
                const doneBtn = modal.querySelector(
                  '#btn-success-done, [data-test-modal-close-btn], .success-view button, [class*="application-submitted"] button, [data-za-action="done"]'
                );
                if (doneBtn) {
                  const doneTxt = (doneBtn.textContent || '').trim().toLowerCase();
                  if (!/update.*profile|save.*profile/i.test(doneTxt)) {
                    if (window.__zeroapplyCursor && typeof window.__zeroapplyCursor.clickElement === 'function') {
                      await window.__zeroapplyCursor.clickElement(doneBtn, 'AI: Application Sent! Click Done');
                    } else {
                      doneBtn.click();
                    }
                    return true;
                  }
                }
                return false;
              } catch(e) {
                return false;
              }
            })()
          `).catch(() => { });
          await new Promise((r) => setTimeout(r, 400));
          await dismissSubmissionReceipt(view);
          await ensureAllModalsClosed(view);

          ApplicationLogger.log({
            portal: platformLabel,
            jobTitle: singleJobTitle,
            companyName: singleCompany,
            status: 'SUCCESS',
            jobUrl: singleJobUrl,
            evidenceId: appRes.evidenceId, evidenceError: appRes.evidenceError,
            fieldsFilled: appRes.fieldsFilled,
            totalFields: Math.max(appRes.fieldsFilled, 5),
          });

          dailyQuotaManager.recordApplication();
          this.notifyStatus(`Application successfully submitted for ${platformLabel}!`);
          this.notifyLog(`Application submitted and confirmed for "${singleJobTitle}"!`, 'success');
        } else {
          if (appRes.outcome === 'skipped' && appRes.error?.includes('previous submission')) {
            this.notifyStatus(`Job "${singleJobTitle}" already has a recorded submission. Form was not repeated.`);
            this.notifyLog(`Submission protected: ${appRes.error}`, 'info');
            await ensureAllModalsClosed(view);
            return;
          }
          // Unsubmitted / in-progress modal: DO NOT close, DO NOT dismiss! Keep open for user review!
          this.notifyLog(`Easy Apply for "${singleJobTitle}" is open on screen (${appRes.outcome}). Modal kept open for user review.`, 'warning');
          this.notifyStatus(`Application paused for "${singleJobTitle}": ${this.stopReason || appRes.error || 'Review form on screen.'}`);
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.notifyLog(`AutoApply error: ${msg}`, 'error');
      console.error('[AutoApplyEngine] Error:', err);
    } finally {
      this.isRunning = false;
    }
  }

  public stop(reason = 'Stopped by user'): void {
    if (!this.isRunning) return;
    this.stopReason = reason;
    this.isRunning = false;
    this.agentEngine.stop();
    this.notifyStatus(`AutoApply stopped: ${reason}`);
    this.notifyLog(`AutoApply stopped: ${reason}`, 'warning');
  }
}
