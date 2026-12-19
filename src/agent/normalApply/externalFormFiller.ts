import { assertSecureStorageHealthy } from '../../services/secureStorage';
import type { SubmissionAnswer } from '../tracker/submissionEvidenceStore';
import { isGenderQuestion, resolveGenderAnswer } from '../autofill/genderAnswer';
import type { PersonaData } from '../../types';
import { scanFormFields } from '../domScanner/injectedScanner';
import { classifyFields } from '../domScanner/fieldClassifier';
import { resolveQuestion } from '../localLlm/questionResolver';
import { resolveFormStepBatch } from '../localLlm/ultraQuestionResolver';
import { isChatGptApplyModeEnabled } from '../../settings/settingsManager';
import { hasChatGptExecutor } from '../localLlm/chatgptApplyBridge';
import { fillFieldWithRecovery as fillField } from '../formFiller/fillRecovery';
import { checkpointFor, newCheckpoint, saveCheckpoint } from '../workflow/automationStore';
import { recordQuality } from '../telemetry/qualityMetrics';
import { clarifyVisualFields } from '../vision/visualFieldFallback';
import { auditFormFields } from '../formFiller/formAuditor';
import { attachResumeFile } from '../fileUpload/fileUploadBridge';
import { stepNavigator } from '../navigation/wizardStepNavigator';
import { liveTelemetry } from '../telemetry/liveTelemetry';
import { notifyManualInterventionNeeded } from '../telemetry/nativeAlertNotifier';
import { processTracker } from '../tracker/processTracker';
import { ApplicationLogger } from '../tracker/applicationLogger';
import { unansweredQuestionsStore } from '../tracker/unansweredQuestionsStore';
import { ensureVisualCursor } from '../stealth/agentCursor';
import { SubmissionVerifier } from './submissionVerifier';
import type { NormalApplyConfig } from './normalApplyTypes';
import { scanAndHandleWhatsApp } from '../workflow/whatsappHandler';
import { isPlaceholderOption } from '../formFiller/optionMatching';
import type { ScannedField } from '../domScanner/fieldClassifier';
import { isRarePersonalFactQuestion } from '../localLlm/questionResolver';
import { QuestionMemoryBank } from '../memory/questionMemoryBank';
import { getScopedQuestionMemory } from '../memory/scopedQuestionMemory';
import { confirmResumeAutofillOverwrite, expandCollapsedRepeaterSections } from './resumeSectionRepeater';

export interface FormFillProgress {
  answers?: SubmissionAnswer[];
  totalFieldsFilled: number;
  stepsCount: number;
  submitted: boolean;
  isConfirmed: boolean;
  error?: string;
}

export class ExternalFormFiller {
  private verifier = new SubmissionVerifier();

  /**
   * Orchestrates the multi-step form filling lifecycle on an external ATS tab.
   * Guarantees complete field scanning, answering, and verified submission before completion.
   */
  public async fillAndSubmitExternalForm(
    view: any,
    persona: PersonaData,
    jobTitle: string,
    config: NormalApplyConfig = {}
  ): Promise<FormFillProgress> {
  assertSecureStorageHealthy();
    const { maxSteps = 15, stepDelayMs = 600, allowSubmit = true, auditMaxPasses = 3 } = config;

    const verifiedAnswers = new Map<string, SubmissionAnswer>();
    const jobUrl = await view.executeJavaScript('location.href').catch(() => '');
    let checkpoint = newCheckpoint(persona, typeof jobUrl === 'string' ? jobUrl : '', config.companyName, jobTitle);
    const previous = checkpointFor(persona, checkpoint.jobUrl);
    if (previous && ['submitting', 'uncertain', 'confirmed'].includes(previous.phase)) {
      const confirmation = await this.verifier.verifySubmission(view);
      if (previous.phase === 'confirmed' || confirmation.isConfirmed || ApplicationLogger.hasSubmitted({ jobUrl: checkpoint.jobUrl, jobTitle, companyName: config.companyName })) {
        await saveCheckpoint({ ...previous, phase: 'confirmed', pending: [] });
        return { totalFieldsFilled: previous.answers.length, stepsCount: previous.step, submitted: true, isConfirmed: true, answers: previous.answers };
      }
      return { totalFieldsFilled: 0, stepsCount: 0, submitted: false, isConfirmed: false, error: 'A previous submission needs confirmation. No repeat Submit click was sent.' };
    }
    await saveCheckpoint(checkpoint);
    let totalFieldsFilled = 0;
    let stepsCount = 0;
    let submitted = false;
    let isConfirmed = false;

    await ensureVisualCursor(view).catch(() => {});

    while (stepsCount < maxSteps) {
      stepsCount++;

      liveTelemetry.emit({
        type: 'think',
        title: `External ATS Step ${stepsCount}: Scanning and filling fields for "${jobTitle}"`,
        status: 'running',
      });

      // 1. Check if the page transitioned to a submission confirmation state from previous step
      if (stepsCount > 1) {
        const intermediateConfirmation = await this.verifier.verifySubmission(view);
        if (intermediateConfirmation.isConfirmed) {
          submitted = true;
          isConfirmed = true;
          break;
        }
      }

      // Proactively scan for WhatsApp links or joining invites: copy to clipboard, notify, and disarm opening
      await scanAndHandleWhatsApp(view).catch(() => {});

      // On step 1: If we are on a job details landing page with an unclicked "Apply Now" button, trigger it first!
      if (stepsCount === 1) {
        const hasTriggeredLanding = await view.executeJavaScript(`
          (() => {
            const isVisible = (el) => {
              if (!el) return false;
              const rect = el.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0;
            };
            const isCandidateInput = (el) => {
              if (!isVisible(el)) return false;
              const p = el.closest('header, nav, .jobs-search-box, [role="search"], .keywordsearch, .jobsearch, [class*="alert"], [class*="subscribe"], form[action*="alert"], .search-wrapper, .search-container, #search-wrapper, [class*="talentnetwork"], [class*="talent-community"], .searchfield');
              if (p) return false;
              const desc = ((el.name || '') + ' ' + (el.id || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.placeholder || '')).toLowerCase();
              return !/search|keyword|location|postal|alert|subscribe|frequency/i.test(desc);
            };
            const realInputs = Array.from(document.querySelectorAll('input:not([type="hidden"]), textarea, select')).filter(isCandidateInput);
            if (realInputs.length >= 2) return false;

            const candidates = Array.from(document.querySelectorAll('a, button, [role="button"], input[type="button"], input[type="submit"]'));
            const btn = candidates.find(b => 
              /apply now|apply for this job|start application|apply online|^apply\\b/i.test((b.textContent || b.value || '').trim()) &&
              isVisible(b) &&
              !/easy\\s*apply|applied/i.test((b.textContent || b.value || '').trim())
            );
            if (btn) {
              if (window.__zeroapplyCursor) {
                try { window.__zeroapplyCursor.clickElement(btn.tagName.toLowerCase(), 'AI: Reveal Application Form'); } catch(e) {}
              }
              btn.click();
              setTimeout(() => {
                const subOptions = Array.from(document.querySelectorAll('.dropdown-menu a, [role="menu"] [role="menuitem"], .dropdown-content a, ul[class*="apply"] li a'));
                const sub = subOptions.find(opt => /apply now|apply manually|standard apply|direct apply/i.test(opt.textContent || '') && isVisible(opt));
                if (sub) sub.click();
              }, 350);
              return true;
            }
            return false;
          })()
        `).catch(() => false);

        if (hasTriggeredLanding) {
          liveTelemetry.emit({
            type: 'click',
            title: 'Revealing application form via Apply Now button',
            status: 'completed',
          });
          await new Promise((r) => setTimeout(r, 1600));
        }
      }

      // 2a. Upload Resume FIRST on this step & say Yes to "Autofill / Overwrite from resume?" before filling fields
      const uploadCheck = await view.executeJavaScript(`
        (() => {
          const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
          const candidateInput = fileInputs.find((el) => {
            if (el.disabled) return false;
            if (el.files && el.files.length > 0) return false;
            const desc = ((el.name || '') + ' ' + (el.id || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.accept || '')).toLowerCase();
            return !/photo|avatar|headshot/i.test(desc);
          }) || fileInputs.find((el) => !el.disabled && (!el.files || el.files.length === 0));
          if (candidateInput) return { hasUpload: true };
          const dropzone = document.querySelector('.dropzone, [data-dropzone="true"], [data-automation-id*="file-upload"]');
          if (!dropzone) return { hasUpload: false };
          const rect = dropzone.getBoundingClientRect ? dropzone.getBoundingClientRect() : { width: 0, height: 0 };
          return { hasUpload: rect.width > 0 || rect.height > 0 || dropzone.offsetParent !== null };
        })()
      `).catch(() => ({ hasUpload: false }));

      if (uploadCheck && typeof uploadCheck === 'object' && uploadCheck.hasUpload === true) {
        liveTelemetry.emit({
          type: 'click',
          title: 'Uploading candidate resume first to trigger ATS autofill',
          status: 'running',
        });
        const uploadRes = await attachResumeFile(view, undefined, persona.fullName);
        if (uploadRes.success) {
          totalFieldsFilled++;
          // Poll briefly in case async "Parsing Resume..." triggers an Overwrite/Allow prompt 1-2s after upload
          for (let attempt = 0; attempt < 4; attempt++) {
            await new Promise((r) => setTimeout(r, attempt === 0 ? 900 : 650));
            const confirmedOverwrite = await confirmResumeAutofillOverwrite(view);
            if (confirmedOverwrite) {
              liveTelemetry.emit({
                type: 'click',
                title: 'Confirmed ATS "Autofill / Overwrite from resume"',
                status: 'completed',
              });
              await new Promise((r) => setTimeout(r, 1400));
              break;
            }
          }
        }
      }

      // 2b. Scan Form Fields on current step (navigating directly into cross-origin ATS iframe if top page has 0 fields)
      let fields = await clarifyVisualFields(view, await scanFormFields(view));
      if (fields.length === 0 && stepsCount === 1) {
        const embeddedAtsUrl = await this.findEmbeddedAtsIframeUrl(view);
        if (embeddedAtsUrl) {
          liveTelemetry.emit({
            type: 'think',
            title: 'Opening embedded ATS application frame directly',
            status: 'running',
          });
          if (typeof view.loadURL === 'function') {
            await view.loadURL(embeddedAtsUrl).catch(() => {});
          } else {
            await view.executeJavaScript(`location.href = ${JSON.stringify(embeddedAtsUrl)}`).catch(() => {});
          }
          await new Promise((r) => setTimeout(r, 1800));
          await ensureVisualCursor(view).catch(() => {});
          fields = await clarifyVisualFields(view, await scanFormFields(view));
        }
      }

      // 2c. Expand collapsed "+ Add Experience" / "+ Add Education" sections only if 0 inputs exist for them
      const expandedFlags = { experience: false, education: false };
      const expandedRes = await expandCollapsedRepeaterSections(view, fields, persona, expandedFlags);
      if (expandedRes.clickedExperience || expandedRes.clickedEducation) {
        await new Promise((r) => setTimeout(r, 600));
        fields = await clarifyVisualFields(view, await scanFormFields(view));
      }

      // Persist any rare/personal answers user manually typed on the visible website before resuming
      this.learnUserEnteredAnswers(fields, persona);

      const classified = classifyFields(fields, persona);

      processTracker.recordFormStep(stepsCount, `External Step ${stepsCount}`, classified.length);

      if (classified.length > 0) {
        let batchedAnswers: Map<string, { answer: string; source: string }> | null = null;
        if (isChatGptApplyModeEnabled() && hasChatGptExecutor()) {
          const batchCandidates = classified.filter((field) => {
            if (field.fieldType === 'resume' || field.fieldType === 'resume_upload' || field.inputType === 'file' || /resume|\.pdf|\.docx?|cv\b/i.test(field.label || '')) {
              return false;
            }
            if (this.isFieldAlreadyFilled(field) || field.mappedValue) return false;
            return true;
          });
          if (batchCandidates.length > 0) {
            batchedAnswers = await resolveFormStepBatch(
              batchCandidates.map((f) => ({
                id: f.id,
                selector: f.selector,
                label: f.label || f.name || f.placeholder || 'Question',
                name: f.name,
                placeholder: f.placeholder,
                inputType: f.inputType,
                options: f.options,
                required: f.required,
                helperText: f.helperText,
                contextHint: f.contextHint,
                validationError: f.validationError,
                jobContext: { jobTitle, companyName: config.companyName },
              })),
              persona,
              { jobTitle, companyName: config.companyName }
            );
          }
        }

        for (const field of classified) {
          if (field.fieldType === 'resume' || field.fieldType === 'resume_upload' || field.inputType === 'file' || /resume|\.pdf|\.docx?|cv\b/i.test(field.label || '')) {
            continue;
          }
          // Skip fields already populated cleanly by ATS resume-autofill or earlier user entry (no double filling!)
          if (this.isFieldAlreadyFilled(field)) {
            verifiedAnswers.set(field.label, { question: field.label, answer: field.currentValue, source: 'ats autofill' });
            continue;
          }
          let answerVal = field.mappedValue;
          let source: 'persona' | 'ollama' = 'persona';

          if (!answerVal) {
            const batchKey = field.id || field.selector || field.label || field.name || field.placeholder || 'Question';
            const batchHit = batchedAnswers?.get(batchKey);
            if (batchHit) {
              answerVal = batchHit.answer;
              source = batchHit.source === 'persona' ? 'persona' : 'ollama';
            } else {
              const res = await resolveQuestion({ ...field, jobUrl: checkpoint.jobUrl, jobContext: { jobTitle, companyName: config.companyName } }, persona);
              answerVal = res.answer;
              source = res.source === 'persona' ? 'persona' : 'ollama';
            }
          }

          if (answerVal) {
            liveTelemetry.emit({
              type: 'type',
              title: `External Fill: (${field.label || 'Field'}) -> "${answerVal}"`,
              target: field.label,
              value: answerVal,
              source,
              status: 'completed',
            });

            processTracker.recordQuestionAnswer(
              field.label || 'Field',
              answerVal,
              source === 'ollama' ? 'llm' : 'persona',
              field.inputType
            );

            const fillRes = await fillField(view, field, answerVal, persona);
            if (fillRes.success) {
              totalFieldsFilled++;
              verifiedAnswers.set(field.label, { question: field.label, answer: fillRes.value || answerVal, source });
              checkpoint = { ...checkpoint, step: stepsCount, answers: [...verifiedAnswers.values()] };
              await saveCheckpoint(checkpoint);
            }
            if (stepDelayMs > 0) {
              await new Promise((r) => setTimeout(r, Math.min(stepDelayMs, 300)));
            }
          }
        }
      }

      // 3. Audit & Resolve Missing Required Questions (including Rare Personal Questions)
      let audit = await auditFormFields(view);
      const missingGender = classified.find(field => field.required && !field.currentValue
        && isGenderQuestion(`${field.contextHint || ''} ${field.label || field.name}`)
        && !resolveGenderAnswer(persona, field.options));
      if (missingGender) {
        const error = 'Gender answer needed. Set Gender in your persona or select an answer on this form, then resume.';
        liveTelemetry.emit({ type: 'status', title: error, status: 'failed' });
        return { totalFieldsFilled, stepsCount, submitted: false, isConfirmed: false, error };
      }
      let auditPasses = 0;

      while ((!audit.ready || (audit.unansweredQuestions || []).some(question => question.isRequired || question.hasError)) && auditPasses < auditMaxPasses) {
        const unanswered = (audit.unansweredQuestions || []).filter(
          (u) => u.isRequired || u.hasError || ((audit.unansweredQuestions?.length || 0) <= 3)
        );
        if (unanswered.length === 0 && (!audit.errors || audit.errors.length === 0)) break;

        auditPasses++;
        liveTelemetry.emit({
          type: 'check',
          title: `Audit Pass ${auditPasses}/${auditMaxPasses}: Resolving ${unanswered.length} unanswered question(s)...`,
          status: 'running',
        });

        // Proactively scan for WhatsApp links or joining invites
        await scanAndHandleWhatsApp(view).catch(() => {});

        const freshFields = await scanFormFields(view);
        const freshClassified = classifyFields(freshFields, persona);

        for (const ff of freshClassified) {
          if (ff.fieldType === 'resume' || ff.fieldType === 'resume_upload' || ff.inputType === 'file' || /resume|\.pdf|\.docx?|cv\b/i.test(ff.label || '')) {
            continue;
          }
          const isUnanswered =
            (ff.inputType === 'checkbox' || ff.inputType === 'switch')
              ? (ff.currentValue !== 'true' && (ff.required || ff.fieldType === 'terms' || /agree|verify|accurate|terms|consent|joined|whatsapp|community/i.test(ff.label || '')))
              : (!ff.currentValue ||
                 /^(select|choose|select an option|please select|--|option auswählen|auswählen|bitte auswählen|seleccionar|seleccione|sélectionner|choisir|selecionar|selezionare|selecteer|kies)$/i.test((ff.currentValue || '').trim()) ||
                 ff.hasError ||
                 (ff.inputType === 'radio' && !ff.currentValue));

          if (isUnanswered) {
            let answerVal = ff.mappedValue;
            if (!answerVal) {
              const res = await resolveQuestion({ ...ff, jobUrl: checkpoint.jobUrl, jobContext: { jobTitle, companyName: config.companyName } }, persona);
              answerVal = res.answer;
            }

            if (answerVal) {
              const fillRes = await fillField(view, ff, answerVal, persona);
              if (fillRes.success) totalFieldsFilled++;
              await new Promise((r) => setTimeout(r, 200));
            }
          }
        }

        await new Promise((r) => setTimeout(r, 300));
        audit = await auditFormFields(view);
      }

      if (!audit.ready) {
        const pendingFields = await scanFormFields(view);
        const missingFields = pendingFields.filter(field => field.required && (!field.currentValue || field.hasError));
        const rareMissing = missingFields.find(f => isRarePersonalFactQuestion(f.label || f.name || '', f.inputType));
        const missingNames = audit.missingRequired.join(', ') || missingFields.map(f => f.label).filter(Boolean).join(', ') || audit.errors.join(', ') || 'required questions remain unanswered';
        const error = rareMissing
          ? `Rare question needs your input (${rareMissing.label || 'personal detail'}). Fill it on the visible website and it will be saved automatically for future jobs.`
          : `Application needs your input: ${missingNames}.`;

        for (const mf of missingFields.slice(0, 5)) {
          if (mf.label) {
            unansweredQuestionsStore.recordUnanswered({
              question: mf.label,
              jobTitle,
              companyName: config.companyName,
              inputType: mf.inputType,
              options: mf.options,
              reason: rareMissing ? 'Rare personal detail needed (saved automatically once answered)' : 'Required ATS question needs user input',
            });
          }
        }

        await notifyManualInterventionNeeded({
          kind: 'rare_question',
          title: rareMissing ? `Input needed: ${rareMissing.label || 'Personal detail'}` : 'Input needed on filled application',
          body: `Open Browser to complete ${missingNames} for "${jobTitle}". Your answer will be saved for future applications.`,
          jobTitle,
          companyName: config.companyName,
        });

        checkpoint = { ...checkpoint, phase: 'blocked', step: stepsCount, reason: error, answers: [...verifiedAnswers.values()], pending: missingFields.map(field => ({ label: field.label, inputType: field.inputType, options: field.options, error: field.errorMessage })) };
        await saveCheckpoint(checkpoint);
        recordQuality('blockedForms');
        return { totalFieldsFilled, stepsCount, submitted: false, isConfirmed: false, error };
      }

      // 5. Detect forward action button (Next / Continue / Review / Submit)
      const persisted = await scanFormFields(view).catch(() => []);
      for (const field of persisted) {
        if (field.label && field.currentValue && !/password|file/i.test(field.inputType || '')) {
          verifiedAnswers.set(field.label, { question: field.label, answer: field.currentValue, source: 'verified form value' });
        }
      }

      let forwardBtn = await stepNavigator.detectForwardButton(view);

      // Deep ATS search fallback if default detector didn't find button
      if (!forwardBtn.exists) {
        forwardBtn = await this.detectExternalAtsButton(view);
      }

      if (!forwardBtn.exists) {
        // Double-check if page submitted asynchronously
        const postCheck = await this.verifier.verifySubmission(view);
        if (postCheck.isConfirmed) {
          submitted = true;
          isConfirmed = true;
          break;
        }
        const gate = await this.detectBlockingGate(view);
        if (gate) {
          await notifyManualInterventionNeeded({
            kind: gate.kind,
            title: gate.kind === 'captcha' ? 'CAPTCHA Check Needed' : gate.kind === 'otp' ? 'OTP / Verification Needed' : 'Sign-In Required',
            body: gate.message,
            jobTitle,
            companyName: config.companyName,
          });
          checkpoint = { ...checkpoint, phase: 'draft', step: stepsCount, answers: [...verifiedAnswers.values()] };
          await saveCheckpoint(checkpoint);
          return {
            answers: [...verifiedAnswers.values()],
            totalFieldsFilled,
            stepsCount,
            submitted: false,
            isConfirmed: false,
            error: gate.message,
          };
        }
        break;
      }

      // Check CAPTCHA/OTP right before final Submit click so user sees the already-filled website and solves CAPTCHA cleanly!
      if (forwardBtn.action === 'submit') {
        const preSubmitGate = await this.detectBlockingGate(view);
        if (preSubmitGate && (preSubmitGate.kind === 'captcha' || preSubmitGate.kind === 'otp')) {
          await notifyManualInterventionNeeded({
            kind: preSubmitGate.kind,
            title: preSubmitGate.kind === 'captcha' ? 'Solve CAPTCHA to Submit' : 'Enter Verification Code',
            body: `Form is filled for "${jobTitle}". ${preSubmitGate.message}`,
            jobTitle,
            companyName: config.companyName,
          });
          checkpoint = { ...checkpoint, phase: 'draft', step: stepsCount, answers: [...verifiedAnswers.values()] };
          await saveCheckpoint(checkpoint);
          return {
            answers: [...verifiedAnswers.values()],
            totalFieldsFilled,
            stepsCount,
            submitted: false,
            isConfirmed: false,
            error: preSubmitGate.message,
          };
        }
      }

      const forwardText = (forwardBtn.text || forwardBtn.action).trim();
      liveTelemetry.emit({
        type: 'click',
        title: `Clicking: "${forwardText}"`,
        target: forwardText,
        status: 'running',
      });

      if (forwardBtn.action === 'submit') {
        if (allowSubmit) {
          checkpoint = { ...checkpoint, phase: 'submitting', step: stepsCount, answers: [...verifiedAnswers.values()], pending: [] };
          await saveCheckpoint(checkpoint);
          liveTelemetry.emit({
            type: 'submit',
            title: `Submitting external job application (${forwardText})`,
            status: 'running',
          });

          // Click submit
          if (forwardBtn.selector) {
            await view.executeJavaScript(`
              (() => {
                const btn = document.querySelector(${JSON.stringify(forwardBtn.selector)});
                if (btn) {
                  try { btn.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch(e) {}
                  try { btn.focus(); } catch(e) {}
                  btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                  btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                  btn.click();
                  return true;
                }
                return false;
              })()
            `).catch(() => {});
          } else {
            await stepNavigator.advance(view);
          }

          submitted = true;

          // Poll up to 8 seconds for server response / confirmation page
          for (let poll = 0; poll < 8; poll++) {
            await new Promise((r) => setTimeout(r, 1000));
            const verifyCheck = await this.verifier.verifySubmission(view);
            if (verifyCheck.isConfirmed) {
              isConfirmed = true;
              break;
            }
          }
        } else {
          liveTelemetry.emit({
            type: 'status',
            title: 'Submit skipped (safe review mode enabled).',
            status: 'completed',
          });
        }
        break;
      } else {
        // Advance to next step in the wizard
        if (forwardBtn.selector) {
          await view.executeJavaScript(`
            (() => {
              const btn = document.querySelector(${JSON.stringify(forwardBtn.selector)});
              if (btn) {
                try { btn.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch(e) {}
                try { btn.focus(); } catch(e) {}
                btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                btn.click();
                return true;
              }
              return false;
            })()
          `).catch(() => {});
        } else {
          await stepNavigator.advance(view);
        }

        if (stepDelayMs > 0) {
          await new Promise((r) => setTimeout(r, stepDelayMs));
        }
      }
    }

    checkpoint = { ...checkpoint, phase: isConfirmed ? 'confirmed' : submitted ? 'uncertain' : 'draft', step: stepsCount, answers: [...verifiedAnswers.values()] };
    await saveCheckpoint(checkpoint);
    if (isConfirmed) recordQuality('confirmedApplications');
    else if (submitted) recordQuality('uncertainApplications');
    return {
      answers: [...verifiedAnswers.values()],
      totalFieldsFilled,
      stepsCount,
      submitted,
      isConfirmed,
    };
  }

  /**
   * Deep fallback button detector tailored for external ATS portals (Greenhouse, Lever, Workday, etc.).
   */
  private async detectExternalAtsButton(view: any): Promise<{ exists: boolean; action: 'next' | 'submit' | 'none'; text: string; selector: string; disabled: boolean }> {
    const script = `
      (() => {
        const isVisible = (el) => {
          if (!el) return false;
          const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
          if (r.width === 0 && r.height === 0) return false;
          const s = window.getComputedStyle ? window.getComputedStyle(el) : null;
          if (s && (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0')) return false;
          return true;
        };

        const candidates = Array.from(document.querySelectorAll(
          'button, input[type="submit"], input[type="button"], a[role="button"], [role="button"], a.postings-btn, .btn, .button, [data-automation-id*="submit"], [data-automation-id*="next"]'
        )).filter(isVisible);

        // 1. Submit action candidates
        const submitRegex = /submit\\s*application|submit|send\\s*application|complete\\s*application|finish|apply\\s*now/i;
        for (const el of candidates) {
          const text = (el.textContent || el.value || el.getAttribute('aria-label') || '').trim();
          if (/back|previous|cancel|close|dismiss/i.test(text)) continue;
          if (submitRegex.test(text) || el.type === 'submit') {
            el.setAttribute('data-za-external-btn', 'submit');
            return {
              exists: true,
              action: 'submit',
              text: text || 'Submit application',
              selector: '[data-za-external-btn="submit"]',
              disabled: el.disabled || el.getAttribute('aria-disabled') === 'true'
            };
          }
        }

        // 2. Next / Continue / Review action candidates
        const nextRegex = /next\\s*step|next|continue|review\\s*and\\s*submit|review|save\\s*&\\s*continue|proceed/i;
        for (const el of candidates) {
          const text = (el.textContent || el.value || el.getAttribute('aria-label') || '').trim();
          if (/back|previous|cancel|close|dismiss/i.test(text)) continue;
          if (nextRegex.test(text)) {
            el.setAttribute('data-za-external-btn', 'next');
            return {
              exists: true,
              action: 'next',
              text: text || 'Next',
              selector: '[data-za-external-btn="next"]',
              disabled: el.disabled || el.getAttribute('aria-disabled') === 'true'
            };
          }
        }

        return { exists: false, action: 'none', text: '', selector: '', disabled: false };
      })()
    `;

    try {
      const res = await view.executeJavaScript(script);
      if (res && res.exists) return res;
    } catch {}

    return { exists: false, action: 'none', text: '', selector: '', disabled: false };
  }

  /**
   * Detects a cross-origin ATS iframe embed (Greenhouse, Lever, Ashby, Workable, etc.)
   * so we can load the application frame directly when top-level DOM has 0 fields.
   */
  private async findEmbeddedAtsIframeUrl(view: any): Promise<string | null> {
    const script = `
      (() => {
        const frames = Array.from(document.querySelectorAll('iframe[src]'));
        const atsDomainPattern = /greenhouse\\.io|lever\\.co|ashbyhq\\.com|smartrecruiters\\.com|workable\\.com|bamboohr\\.com|jobvite\\.com|icims\\.com|myworkdayjobs\\.com|taleo\\.net|successfactors|paylocity|rippling\\.com|pinpointhq\\.com|recruitee\\.com|teamtailor\\.com/i;
        const trackingPattern = /ns1p\\.net|demdex|rubicon|doubleclick|adnxs|adsystem|visitor|analytics|pixel|ads\\.|recaptcha|hcaptcha|turnstile|googletagmanager/i;
        for (const frame of frames) {
          const src = (frame.src || frame.getAttribute('src') || '').trim();
          if (!/^https?:\\/\\//i.test(src) || trackingPattern.test(src)) continue;
          const meta = ((frame.id || '') + ' ' + (frame.name || '') + ' ' + (frame.title || '')).toLowerCase();
          if (atsDomainPattern.test(src) || /apply|application|job|career|form|greenhouse|lever|ashby|workable/i.test(meta)) {
            return src;
          }
        }
        return null;
      })()
    `;
    try {
      const result = await view.executeJavaScript(script);
      if (typeof result === 'string' && /^https?:\/\//i.test(result)) {
        return result;
      }
    } catch {}
    return null;
  }

  /**
   * Detects CAPTCHA, OTP/email verification, or account login walls on external ATS pages
   * so Auto-Apply pauses cleanly and lets the user complete verification and resume.
   */
  private async detectBlockingGate(view: any): Promise<{ kind: 'captcha' | 'otp' | 'login'; message: string } | null> {
    const script = `
      (() => {
        const isVisible = (el) => {
          if (!el) return false;
          const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
          return r.width > 0 && r.height > 0;
        };
        const text = (document.body?.innerText || '').slice(0, 3500);
        const hasCaptcha = Boolean(
          Array.from(document.querySelectorAll('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .cf-turnstile, .h-captcha')).find(isVisible)
          || /verify you are human|complete the captcha|i am not a robot|security verification required/i.test(text)
        );
        if (hasCaptcha) {
          return {
            kind: 'captcha',
            message: 'External portal requires human CAPTCHA verification. Complete it in the browser, then resume.'
          };
        }
        const hasOtp = Boolean(
          document.querySelector('input[autocomplete="one-time-code"]')
          || /enter verification code|one-time passcode|enter otp|two-factor authentication|check your email for.*code|security code sent/i.test(text)
        );
        if (hasOtp) {
          return {
            kind: 'otp',
            message: 'External portal is waiting for an OTP or email verification code. Enter it in the browser, then resume.'
          };
        }
        const hasPasswordInput = Boolean(Array.from(document.querySelectorAll('input[type="password"]')).find(isVisible));
        const hasAuthHeading = /sign in to|create an account|create your account|log in to apply|already have an account/i.test(text);
        if (hasPasswordInput || hasAuthHeading) {
          return {
            kind: 'login',
            message: 'External ATS requires account sign-in or creation. Sign in inside the browser tab, then resume.'
          };
        }
        return { kind: 'none', message: '' };
      })()
    `;
    try {
      const res = await view.executeJavaScript(script);
      if (
        res
        && typeof res === 'object'
        && (res.kind === 'captcha' || res.kind === 'otp' || res.kind === 'login')
        && typeof res.message === 'string'
        && res.message.length > 0
      ) {
        return { kind: res.kind, message: res.message };
      }
    } catch {}
    return null;
  }

  private isFieldAlreadyFilled(field: ScannedField): boolean {
    if (field.hasError) return false;
    const type = (field.inputType || '').toLowerCase();
    if (type === 'checkbox' || type === 'switch') {
      return field.currentValue === 'true';
    }
    const val = (field.currentValue || '').trim();
    if (!val || isPlaceholderOption(val)) return false;
    if (/^(?:yyyy-mm-dd|mm\/dd\/yyyy|dd\/mm\/yyyy|enter\s+.*)$/i.test(val)) return false;
    return true;
  }

  private learnUserEnteredAnswers(fields: readonly ScannedField[], persona: PersonaData): void {
    const bank = QuestionMemoryBank.getInstance();
    const scoped = getScopedQuestionMemory(persona);
    for (const field of fields) {
      const label = (field.label || '').trim();
      const val = (field.currentValue || '').trim();
      const type = (field.inputType || '').toLowerCase();
      if (!label || !val || isPlaceholderOption(val) || /password|file|search|hidden/i.test(type)) continue;
      if (field.hasError) continue;
      if (isRarePersonalFactQuestion(label, type) || !field.required) {
        bank.addOrUpdateEntry(label, val, 'user', 1.0);
        scoped.addOrUpdateEntry(label, val, 'user', 1.0);
        unansweredQuestionsStore.markResolved(label, val);
      }
    }
  }
}
