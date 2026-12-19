import type { PersonaData } from '../../types';
import { extractJsonObjectText } from './structuredAnswer';
import { notifyManualInterventionNeeded } from '../telemetry/nativeAlertNotifier';

export const CHATGPT_TEMP_CHAT_URL = 'https://chatgpt.com/?temporary-chat=true';

export interface ChatGptQuestionItem {
  key: string;
  label: string;
  widgetType?: string;
  options?: string[];
  required?: boolean;
  helperText?: string;
}

export interface ChatGptResolvedItem {
  answer: string;
  askUser: boolean;
}

export type ChatGptBatchStatus =
  | 'success'
  | 'needs_login'
  | 'captcha'
  | 'rate_limited'
  | 'unavailable'
  | 'error';

export interface ChatGptBatchResult {
  status: ChatGptBatchStatus;
  answers: Map<string, ChatGptResolvedItem>;
  message?: string;
}

export interface ChatGptWebViewExecutor {
  loadTemporaryChat: (url: string) => Promise<void>;
  executeJavaScript: <T = unknown>(code: string) => Promise<T>;
  revealForHumanIntervention?: (reason: 'login' | 'captcha', message: string) => Promise<void>;
}

let activeExecutor: ChatGptWebViewExecutor | null = null;
let inFlightBatchPromise: Promise<ChatGptBatchResult> | null = null;

export function registerChatGptExecutor(executor: ChatGptWebViewExecutor | null): void {
  activeExecutor = executor;
}

export function hasChatGptExecutor(): boolean {
  return activeExecutor !== null;
}

export function isSensitivePersonalQuestion(label: string): boolean {
  return /\b(?:date\s*of\s*birth|birth\s*date|dob|passport|pan\s*(?:card|number)|aadhaar|aadhar|ssn|social\s*security|national\s*id|tax\s*id|driver.?s?\s*licen[cs]e|emergency\s*contact|bank\s*account|routing\s*number|ifsc)\b/i.test(
    label || ''
  );
}

/**
 * Builds one clean batched prompt for ChatGPT Temporary Chat combining:
 * - Tier 1: Resume, projects, tech stack & GitHub-grounded copy-paste answers
 * - Tier 2: Strict "ASK_USER" for personal/sensitive facts not present in resume/profile
 * - JSON output keyed by Q1..Qn for deterministic form mapping
 */
export function buildChatGptBatchPrompt(
  persona: PersonaData,
  questions: readonly ChatGptQuestionItem[],
  jobContext?: { jobTitle?: string; companyName?: string }
): string {
  const resumeExcerpt = (persona.resumeText || '').replace(/\s+/g, ' ').trim().slice(0, 5500);
  const chunks = persona.resumeChunks || {};
  const profileLines = [
    `Name: ${persona.fullName || 'Candidate'}`,
    persona.targetRoles?.length ? `Target Roles: ${persona.targetRoles.join(', ')}` : '',
    persona.location ? `Location: ${persona.location}` : '',
    `Experience Years: ${persona.experienceYears ?? 0}`,
    persona.currentCompany ? `Current Company: ${persona.currentCompany}` : '',
    persona.techStack?.length ? `Skills & Stack: ${persona.techStack.join(', ')}` : '',
    persona.gitHub ? `GitHub Profile: ${persona.gitHub}` : '',
    persona.portfolio ? `Portfolio: ${persona.portfolio}` : '',
    persona.linkedIn ? `LinkedIn: ${persona.linkedIn}` : '',
    chunks.summary ? `Summary: ${chunks.summary}` : '',
    chunks.experience ? `Experience Details: ${chunks.experience}` : '',
    chunks.projects ? `Projects: ${chunks.projects}` : '',
    chunks.education ? `Education: ${chunks.education}` : '',
    resumeExcerpt ? `Full Resume Text: ${resumeExcerpt}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const questionLines = questions
    .map((q, idx) => {
      const qKey = `Q${idx + 1}`;
      const meta: string[] = [];
      if (q.widgetType) meta.push(`type: ${q.widgetType}`);
      if (q.required) meta.push('required');
      if (q.options && q.options.length > 0) {
        meta.push(`Choose ONE exact option from: ${q.options.slice(0, 25).join(' | ')}`);
      }
      if (q.helperText) meta.push(`hint: ${q.helperText}`);
      return `${qKey}: ${q.label}${meta.length > 0 ? ` [${meta.join('; ')}]` : ''}`;
    })
    .join('\n');

  const roleHeader = jobContext?.jobTitle || jobContext?.companyName
    ? `JOB TARGET:\nRole: ${jobContext.jobTitle || 'Unspecified'}\nCompany: ${jobContext.companyName || 'Unspecified'}\n\n`
    : '';

  return [
    'You are my Personal Job Application Assistant.',
    'Your primary purpose is to help me answer job application questions, interview questions, HR questions, and recruitment forms using my uploaded resume, projects, skills, and GitHub background.',
    '',
    'STRICT RULES:',
    '1. Always check my resume, experience, projects, and GitHub details below before answering.',
    '2. Never invent fake companies, degrees, dates, or certifications.',
    '3. Keep every answer SHORT, accurate, professional, natural (not robotic), and ready to copy-paste directly into the form field.',
    '4. For open-ended, HR, motivation, technical proficiency, or project questions: craft a helpful, truthful answer based on my resume projects, skills, and GitHub work — do NOT say "IDK" or "ASK_USER" when you can summarize my real projects/experience.',
    '5. ONLY if a question asks for sensitive private/exact personal data missing from my profile (such as Date of Birth, Government ID / PAN / Aadhaar / Passport / SSN, Visa/Work permit number, Exact Street Address if missing, or Exact GPA if missing), respond strictly with "ASK_USER" instead of guessing.',
    '6. If a question lists [Choose ONE exact option from: ...], return ONLY one exact matching option string.',
    '7. Output ONLY a valid JSON object using exact keys Q1, Q2, ... with string values. Do NOT add markdown prose, explanations, or intro/outro text outside the JSON.',
    '',
    `${roleHeader}CANDIDATE RESUME & PROFILE:`,
    profileLines,
    '',
    'QUESTIONS TO ANSWER (return JSON only):',
    questionLines,
  ].join('\n');
}

function normalizeResolvedValue(raw: unknown, options?: string[]): ChatGptResolvedItem {
  const val = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? String(raw) : '';
  if (!val) return { answer: '', askUser: false };
  const upper = val.toUpperCase();
  if (
    upper === 'ASK_USER' ||
    upper === 'IDK' ||
    upper === 'UNKNOWN' ||
    /^ASK[\s_-]*USER\b/i.test(val)
  ) {
    return { answer: '', askUser: true };
  }
  if (options && options.length > 0) {
    const valLower = val.toLowerCase();
    const exact = options.find((o) => o.trim().toLowerCase() === valLower);
    if (exact) return { answer: exact, askUser: false };
    const partial = options.find(
      (o) => o.trim().toLowerCase().includes(valLower) || valLower.includes(o.trim().toLowerCase())
    );
    if (partial) return { answer: partial, askUser: false };
  }
  return { answer: val, askUser: false };
}

/**
 * Parses ChatGPT JSON response keyed by Q1..Qn cleanly into a Map keyed by question.key.
 */
export function parseChatGptBatchResponse(
  rawResponse: string,
  questions: readonly ChatGptQuestionItem[]
): Map<string, ChatGptResolvedItem> {
  const out = new Map<string, ChatGptResolvedItem>();
  if (!rawResponse || questions.length === 0) return out;

  const cleaned = rawResponse
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  const jsonText = extractJsonObjectText(cleaned) || cleaned;

  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return out;

    const lowerMap = new Map<string, unknown>();
    for (const [k, v] of Object.entries(parsed)) {
      lowerMap.set(k.trim().toLowerCase(), v);
    }

    questions.forEach((q, idx) => {
      const qKey = `q${idx + 1}`;
      const numKey = String(idx + 1);
      const candidate =
        lowerMap.get(qKey) ??
        lowerMap.get(numKey) ??
        lowerMap.get(q.label.trim().toLowerCase());
      if (candidate !== undefined) {
        const normalized = normalizeResolvedValue(candidate, q.options);
        if (normalized.askUser || normalized.answer) {
          out.set(q.key, normalized);
        }
      }
    });
  } catch {
    // Fallback line-by-line parser (`Q1: answer`) if JSON got slightly truncated
    const lines = cleaned.split(/\r?\n/);
    for (const line of lines) {
      const m = /^["']?Q(\d+)["']?\s*[:=\-]\s*(.+)$/i.exec(line.trim());
      if (!m) continue;
      const idx = Number(m[1]) - 1;
      const q = questions[idx];
      if (!q) continue;
      const value = m[2].replace(/^["']|["'],?$/g, '').trim();
      const normalized = normalizeResolvedValue(value, q.options);
      if (normalized.askUser || normalized.answer) {
        out.set(q.key, normalized);
      }
    }
  }
  return out;
}

const INSPECT_CHATGPT_STATE_SCRIPT = `
  (() => {
    try {
      const href = String(window.location.href || '').toLowerCase();
      const bodyText = String(document.body?.innerText || '').toLowerCase();
      const hasCaptcha =
        Boolean(document.querySelector('iframe[src*="challenges.cloudflare.com"], #challenge-form, .cf-turnstile')) ||
        bodyText.includes('verify you are human') ||
        bodyText.includes('checking if the site connection is secure');
      if (hasCaptcha) return { state: 'captcha', href };

      const textarea =
        document.querySelector('#prompt-textarea') ||
        document.querySelector('textarea[name="prompt-textarea"]') ||
        document.querySelector('div[contenteditable="true"].ProseMirror');

      const loginBtn = Array.from(document.querySelectorAll('button, a')).find((el) => {
        const txt = String(el.textContent || '').trim().toLowerCase();
        return txt === 'log in' || txt === 'sign in' || txt === 'continue with google';
      });
      const isAuthHost = href.includes('auth.openai.com') || href.includes('auth0.openai.com') || href.includes('/auth/login');
      if ((isAuthHost || loginBtn) && !textarea) {
        return { state: 'needs_login', href };
      }

      if (textarea) return { state: 'ready', href };
      return { state: 'loading', href };
    } catch (e) {
      return { state: 'loading', error: String(e) };
    }
  })()
`;

function buildSubmitPromptScript(prompt: string): string {
  return `
    (() => {
      try {
        const text = ${JSON.stringify(prompt)};
        const box =
          document.querySelector('#prompt-textarea') ||
          document.querySelector('textarea[name="prompt-textarea"]') ||
          document.querySelector('div[contenteditable="true"].ProseMirror');
        if (!box) return { ok: false, reason: 'missing_box' };

        box.focus();
        if (box.tagName === 'TEXTAREA') {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
          if (setter) setter.call(box, text);
          else box.value = text;
          box.dispatchEvent(new Event('input', { bubbles: true }));
          box.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          // ProseMirror / contenteditable input
          const sel = window.getSelection();
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(box);
            sel.removeAllRanges();
            sel.addRange(range);
          }
          const pasted = document.execCommand('insertText', false, text);
          if (!pasted) {
            box.textContent = text;
            box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
          }
        }

        const existingAssistantCount = document.querySelectorAll('[data-message-author-role="assistant"]').length;
        setTimeout(() => {
          const sendBtn =
            document.querySelector('[data-testid="send-button"]') ||
            document.querySelector('button[aria-label*="Send prompt"]') ||
            document.querySelector('button[aria-label*="Send"]');
          if (sendBtn && !sendBtn.disabled) {
            sendBtn.click();
          } else {
            box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
          }
        }, 250);

        return { ok: true, prevAssistantCount: existingAssistantCount };
      } catch (e) {
        return { ok: false, reason: String(e) };
      }
    })()
  `;
}

function buildPollAssistantScript(prevAssistantCount: number): string {
  return `
    (() => {
      try {
        const bodyLower = String(document.body?.innerText || '').toLowerCase();
        if (bodyLower.includes('too many requests') || bodyLower.includes("you've reached our limit") || bodyLower.includes('something went wrong while generating')) {
          return { state: 'rate_limited' };
        }
        const stopBtn = document.querySelector('[data-testid="stop-button"], button[aria-label*="Stop streaming"]');
        const msgs = Array.from(document.querySelectorAll('[data-message-author-role="assistant"]'));
        if (msgs.length <= ${prevAssistantCount}) {
          return { state: stopBtn ? 'streaming' : 'waiting', text: '' };
        }
        const latest = msgs[msgs.length - 1];
        const text = String(latest?.innerText || latest?.textContent || '').trim();
        return { state: stopBtn ? 'streaming' : 'done', text };
      } catch {
        return { state: 'waiting', text: '' };
      }
    })()
  `;
}

async function runBatchInternal(
  persona: PersonaData,
  questions: readonly ChatGptQuestionItem[],
  jobContext?: { jobTitle?: string; companyName?: string }
): Promise<ChatGptBatchResult> {
  if (!activeExecutor) {
    return { status: 'unavailable', answers: new Map() };
  }
  if (questions.length === 0) {
    return { status: 'success', answers: new Map() };
  }

  try {
    await activeExecutor.loadTemporaryChat(CHATGPT_TEMP_CHAT_URL);

    // Wait up to 16s for Temporary Chat composer / login / captcha screen
    let pageState: 'ready' | 'needs_login' | 'captcha' | 'loading' = 'loading';
    const readyDeadline = Date.now() + 16_000;
    while (Date.now() < readyDeadline) {
      await new Promise((r) => setTimeout(r, 700));
      const res = await activeExecutor
        .executeJavaScript<{ state?: 'ready' | 'needs_login' | 'captcha' | 'loading' }>(
          INSPECT_CHATGPT_STATE_SCRIPT
        )
        .catch(() => ({ state: 'loading' as const }));
      if (res?.state && res.state !== 'loading') {
        pageState = res.state;
        break;
      }
    }

    if (pageState === 'captcha') {
      const msg = 'ChatGPT asked for human verification. Complete the check in Browser, then resume Auto-Apply.';
      await activeExecutor.revealForHumanIntervention?.('captcha', msg);
      await notifyManualInterventionNeeded({ kind: 'captcha', title: 'ChatGPT Verification Needed', body: msg });
      return { status: 'captcha', answers: new Map(), message: msg };
    }

    if (pageState === 'needs_login' || pageState === 'loading') {
      const msg = 'Sign in to ChatGPT once inside Cosmic Apply Browser (Continue with Google), then Auto-Apply will use it automatically.';
      await activeExecutor.revealForHumanIntervention?.('login', msg);
      await notifyManualInterventionNeeded({ kind: 'rare_question', title: 'Sign in to ChatGPT Once', body: msg });
      return { status: 'needs_login', answers: new Map(), message: msg };
    }

    const prompt = buildChatGptBatchPrompt(persona, questions, jobContext);
    const submitRes = await activeExecutor.executeJavaScript<{ ok?: boolean; prevAssistantCount?: number }>(
      buildSubmitPromptScript(prompt)
    );
    if (!submitRes?.ok) {
      return { status: 'error', answers: new Map(), message: 'Could not type prompt into ChatGPT Temporary Chat.' };
    }

    const prevCount = submitRes.prevAssistantCount ?? 0;
    const responseDeadline = Date.now() + 42_000;
    let lastText = '';
    let stableTicks = 0;

    while (Date.now() < responseDeadline) {
      await new Promise((r) => setTimeout(r, 750));
      const poll = await activeExecutor
        .executeJavaScript<{ state?: string; text?: string }>(buildPollAssistantScript(prevCount))
        .catch(() => ({ state: 'waiting', text: '' }));

      if (poll?.state === 'rate_limited') {
        return { status: 'rate_limited', answers: new Map(), message: 'ChatGPT rate limit reached; falling back to Local AI.' };
      }

      const txt = (poll?.text || '').trim();
      if (txt && txt === lastText) {
        stableTicks++;
      } else {
        lastText = txt;
        stableTicks = 0;
      }

      if (poll?.state === 'done' && txt && (stableTicks >= 1 || extractJsonObjectText(txt))) {
        const parsedMap = parseChatGptBatchResponse(txt, questions);
        return {
          status: parsedMap.size > 0 ? 'success' : 'error',
          answers: parsedMap,
        };
      }
    }

    if (lastText) {
      const parsedMap = parseChatGptBatchResponse(lastText, questions);
      if (parsedMap.size > 0) {
        return { status: 'success', answers: parsedMap };
      }
    }
    return { status: 'error', answers: new Map(), message: 'ChatGPT timed out before finishing response.' };
  } catch (err) {
    return {
      status: 'error',
      answers: new Map(),
      message: err instanceof Error ? err.message : 'ChatGPT batch failed',
    };
  }
}

export async function resolveBatchViaChatGpt(
  persona: PersonaData,
  questions: readonly ChatGptQuestionItem[],
  jobContext?: { jobTitle?: string; companyName?: string }
): Promise<ChatGptBatchResult> {
  if (inFlightBatchPromise) {
    await inFlightBatchPromise.catch(() => {});
  }
  const run = runBatchInternal(persona, questions, jobContext);
  inFlightBatchPromise = run;
  try {
    return await run;
  } finally {
    if (inFlightBatchPromise === run) {
      inFlightBatchPromise = null;
    }
  }
}
