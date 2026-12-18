import type { PersonaData } from '../../types';
import type { ScannedField } from '../domScanner/fieldClassifier';
import {
  extractDegreeFromResume,
  extractMajorFromResume,
  extractSchoolFromResume,
} from '../domScanner/fieldClassifier';

export interface ParsedResumeExperience {
  jobTitle: string;
  company: string;
  startMonth: string;
  startYear: string;
  endMonth: string;
  endYear: string;
  isCurrent: boolean;
  description: string;
}

export interface ParsedResumeEducation {
  school: string;
  degree: string;
  major: string;
  startYear: string;
  endYear: string;
  gpa: string;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function normalizeMonth(token?: string): string {
  if (!token) return 'January';
  const clean = token.trim().toLowerCase();
  const num = Number(clean);
  if (Number.isInteger(num) && num >= 1 && num <= 12) return MONTH_NAMES[num - 1];
  const found = MONTH_NAMES.find((m) => m.toLowerCase().startsWith(clean.slice(0, 3)));
  return found || 'January';
}

/**
 * Extracts structured work experience entries from the candidate's persona & resume text.
 */
export function parseResumeExperiences(persona?: PersonaData): ParsedResumeExperience[] {
  if (!persona) return [];
  const raw = [persona.workExperience || '', persona.resumeChunks?.experience || '', persona.resumeText || '']
    .filter(Boolean)
    .join('\n');

  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const expResults: ParsedResumeExperience[] = [];
  const dateRangeRe = /([A-Za-z]{3,9}\s+\d{4}|\d{1,2}\/\d{4}|\d{4})\s*(?:-|–|to)\s*(Present|Current|Now|[A-Za-z]{3,9}\s+\d{4}|\d{1,2}\/\d{4}|\d{4})/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const dm = line.match(dateRangeRe);
    if (!dm) continue;
    // Skip obvious education graduation spans
    if (/b\.?tech|m\.?tech|bachelor|master|university|college|institute|cgpa|gpa|diploma/i.test(line)) continue;

    const startTokens = dm[1].trim().split(/[\s/]+/);
    const startMonth = startTokens.length > 1 ? normalizeMonth(startTokens[0]) : 'June';
    const startYear = startTokens[startTokens.length - 1].match(/\d{4}/)?.[0] || String(new Date().getFullYear() - Math.max(1, persona.experienceYears || 1));

    const isCurrent = /present|current|now/i.test(dm[2]);
    const endTokens = dm[2].trim().split(/[\s/]+/);
    const endMonth = isCurrent ? MONTH_NAMES[new Date().getMonth()] : (endTokens.length > 1 ? normalizeMonth(endTokens[0]) : 'May');
    const endYear = isCurrent ? String(new Date().getFullYear()) : (endTokens[endTokens.length - 1].match(/\d{4}/)?.[0] || String(new Date().getFullYear()));

    const beforeDate = line.slice(0, dm.index).replace(/[|,–-]+$/g, '').trim();
    const headerLine = beforeDate.length >= 3 ? beforeDate : (i > 0 ? lines[i - 1] : '');
    const parts = headerLine.split(/\s+(?:at|@|-|–|\|)\s+/i).map((p) => p.trim()).filter(Boolean);

    const jobTitle = parts[0] || persona.targetRoles?.[0] || 'Software Engineer';
    const company = parts[1] || 'Confidential';

    const bulletLines: string[] = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
      if (dateRangeRe.test(lines[j]) || /^(education|skills|projects|certifications)\b/i.test(lines[j])) break;
      bulletLines.push(lines[j].replace(/^[-•*]\s*/, ''));
    }

    expResults.push({
      jobTitle,
      company,
      startMonth,
      startYear,
      endMonth,
      endYear,
      isCurrent,
      description: bulletLines.join(' ').trim() || persona.experienceSummary || `Worked on ${(persona.techStack || []).slice(0, 4).join(', ')} solutions.`,
    });
  }

  if (expResults.length === 0 && (persona.experienceYears ?? 0) > 0) {
    const curYear = new Date().getFullYear();
    const startYear = String(curYear - Math.max(1, Math.round(persona.experienceYears || 1)));
    expResults.push({
      jobTitle: persona.targetRoles?.[0] || 'Software Engineer',
      company: 'Previous Employer',
      startMonth: 'January',
      startYear,
      endMonth: MONTH_NAMES[new Date().getMonth()],
      endYear: String(curYear),
      isCurrent: true,
      description: persona.experienceSummary || `Experienced in ${(persona.techStack || []).slice(0, 5).join(', ')}.`,
    });
  }

  return expResults;
}

/**
 * Extracts structured education details from candidate persona & resume text.
 */
export function parseResumeEducations(persona?: PersonaData): ParsedResumeEducation[] {
  if (!persona) return [];
  const eduText = [persona.education || '', persona.resumeChunks?.education || '', persona.resumeText || '']
    .filter(Boolean)
    .join('\n');

  const school = extractSchoolFromResume(persona) || '';
  const degree = extractDegreeFromResume(persona);
  const major = extractMajorFromResume(persona) || 'Computer Science';

  const gpaMatch = eduText.match(/(?:c?gpa|grade|percentage)\s*[:=-]?\s*(\d(?:\.\d{1,2})?|\d{2}(?:\.\d+)?%?)/i);
  const gpa = gpaMatch ? gpaMatch[1] : '';

  const yearSpan = eduText.match(/(?:education|university|college|institute|b\.?tech|m\.?tech|bachelor|master)[\s\S]{0,120}?(\b(?:19|20)\d{2}\b)\s*(?:-|–|to)\s*(\b(?:19|20)\d{2}\b|present)/i);
  const singleGradYear = eduText.match(/(?:graduat(?:ed|ion)|class of|batch|pass(?:ed)? out)\s*[:=-]?\s*(\b(?:19|20)\d{2}\b)/i);

  const curYear = new Date().getFullYear();
  const endYear = yearSpan
    ? (/present/i.test(yearSpan[2]) ? String(curYear) : yearSpan[2])
    : (singleGradYear ? singleGradYear[1] : String(curYear - Math.max(0, persona.experienceYears || 0)));
  const startYear = yearSpan ? yearSpan[1] : String(Number(endYear) - 4);

  if (!school && !eduText.trim()) return [];
  return [{ school, degree, major, startYear, endYear, gpa }];
}

/**
 * After uploading a resume, many external ATS portals prompt to Autofill or Overwrite fields from resume.
 * Finds and confirms that dialog ("Yes", "Overwrite", "Autofill", "Use Resume") safely.
 */
export async function confirmResumeAutofillOverwrite(view: {
  executeJavaScript: <T = unknown>(code: string) => Promise<T>;
}): Promise<boolean> {
  const script = `
    (() => {
      try {
        const isVisible = (el) => {
          if (!el) return false;
          const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
          if (r.width === 0 && r.height === 0) return false;
          const s = window.getComputedStyle ? window.getComputedStyle(el) : null;
          return !(s && (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0'));
        };

        const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"], .modal, .swal2-container, .ant-modal, .MuiDialog-root, [class*="modal"], [data-automation-id*="prompt"], [class*="resume-parse"], [class*="autofill"]')).filter(isVisible);
        for (const container of dialogs) {
          const text = (container.innerText || container.textContent || '').toLowerCase();
          if (!/resume|autofill|auto-fill|overwrite|replace|populate|parse|allow|permission|consent|extracted/i.test(text)) continue;
          const btns = Array.from(container.querySelectorAll('button, [role="button"], input[type="button"], a[role="button"]')).filter(isVisible);
          const confirmBtn = btns.find((b) => {
            const label = (b.textContent || b.value || b.getAttribute('aria-label') || '').trim();
            if (/cancel|no|close|dismiss|skip|discard|deny|block|decline/i.test(label)) return false;
            return /^(yes|ok|okay|allow|accept|agree|confirm|overwrite|replace|continue|apply|got it|use resume|autofill|auto-fill|populate|parse resume)$/i.test(label)
              || /overwrite|autofill|allow|use resume|yes,.*(?:fill|overwrite|update|allow)/i.test(label);
          });
          if (confirmBtn) {
            confirmBtn.click();
            return true;
          }
        }

        const standaloneButtons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
        const autofillBtn = standaloneButtons.find((b) => {
          const label = (b.textContent || b.getAttribute('aria-label') || '').trim();
          return /^(autofill|auto-fill|overwrite).*resume|parse resume|populate from resume|apply with resume$/i.test(label);
        });
        if (autofillBtn) {
          autofillBtn.click();
          return true;
        }
        return false;
      } catch {
        return false;
      }
    })()
  `;

  try {
    const res = await view.executeJavaScript<boolean>(script);
    return res === true;
  } catch {
    return false;
  }
}

/**
 * Expands collapsed "+ Add Experience" or "+ Add Education" sections on external ATS forms
 * ONLY when no inputs for that section are visible yet (preventing duplicates).
 */
export async function expandCollapsedRepeaterSections(
  view: { executeJavaScript: <T = unknown>(code: string) => Promise<T> },
  visibleFields: readonly ScannedField[],
  persona: PersonaData,
  expandedThisStep: { experience: boolean; education: boolean }
): Promise<{ clickedExperience: boolean; clickedEducation: boolean }> {
  const hasVisibleExperienceInputs = visibleFields.some((f) => {
    const desc = `${f.contextHint || ''} ${f.label || ''} ${f.name || ''} ${f.id || ''}`.toLowerCase();
    return /job\s*title|role\s*title|position\s*title|work\s*experience|employer|company\s*name|currently\s*work\s*here/i.test(desc);
  });
  const hasVisibleEducationInputs = visibleFields.some((f) => {
    const desc = `${f.contextHint || ''} ${f.label || ''} ${f.name || ''} ${f.id || ''}`.toLowerCase();
    return /school|university|college|institution|degree|field\s*of\s*study|major/i.test(desc);
  });

  const needExperience = !expandedThisStep.experience && !hasVisibleExperienceInputs && parseResumeExperiences(persona).length > 0;
  const needEducation = !expandedThisStep.education && !hasVisibleEducationInputs && parseResumeEducations(persona).length > 0;

  if (!needExperience && !needEducation) {
    return { clickedExperience: false, clickedEducation: false };
  }

  const script = `
    (() => {
      const isVisible = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
        return r.width > 0 && r.height > 0 && !el.disabled;
      };
      const buttons = Array.from(document.querySelectorAll('button, [role="button"], a[role="button"]')).filter(isVisible);
      let clickedExperience = false;
      let clickedEducation = false;

      if (${needExperience}) {
        const expBtn = buttons.find((b) => {
          const txt = (b.textContent || b.getAttribute('aria-label') || '').trim();
          return /^(?:\\+\\s*)?(?:add|enter|new)\\s*(?:another\\s+|more\\s+|work\\s+)?(?:experience|employment|position|job\\s*history)$/i.test(txt)
            || /data-automation-id=["']Add["']/.test(b.outerHTML || '') && /experience/i.test((b.closest('section, div[data-automation-id]')?.textContent || '').slice(0, 120));
        });
        if (expBtn) {
          expBtn.click();
          clickedExperience = true;
        }
      }

      if (${needEducation}) {
        const eduBtn = buttons.find((b) => {
          const txt = (b.textContent || b.getAttribute('aria-label') || '').trim();
          return /^(?:\\+\\s*)?(?:add|enter|new)\\s*(?:another\\s+|more\\s+)?(?:education|school|degree|qualification|academic)$/i.test(txt);
        });
        if (eduBtn) {
          eduBtn.click();
          clickedEducation = true;
        }
      }

      return { clickedExperience, clickedEducation };
    })()
  `;

  try {
    const res = await view.executeJavaScript<{ clickedExperience?: boolean; clickedEducation?: boolean }>(script);
    return {
      clickedExperience: res?.clickedExperience === true,
      clickedEducation: res?.clickedEducation === true,
    };
  } catch {
    return { clickedExperience: false, clickedEducation: false };
  }
}
