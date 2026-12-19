import { resolveQuestion } from './questionResolver';
import { resolveScreeningFact } from './screeningFacts';
import { formatFieldAnswer, matchNoticeRangeOption, resolveFieldScreeningFact } from './fieldAnswer';
import { isChatGptApplyModeEnabled } from '../../settings/settingsManager';
import {
  hasChatGptExecutor,
  isSensitivePersonalQuestion,
  resolveBatchViaChatGpt,
  type ChatGptQuestionItem,
} from './chatgptApplyBridge';
import { unansweredQuestionsStore } from '../tracker/unansweredQuestionsStore';
import { notifyManualInterventionNeeded } from '../telemetry/nativeAlertNotifier';
/** Compatibility API. Single and batch questions use the shared grounded resolver. */

import type { PersonaData } from '../../types';


export interface FormQuestionTarget {
  id?: string;
  selector?: string;
  label: string;
  name?: string;
  placeholder?: string;
  widgetType?: string;
  inputType?: string;
  contextHint?: string;
  options?: string[];
  required?: boolean;
  hasError?: boolean;
  errorMessage?: string;
  validationError?: string;
  helperText?: string;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  compoundRole?: string;
  jobContext?: {
    jobTitle?: string;
    companyName?: string;
    description?: string;
  };
}

export interface CognitiveAnswerResult {
  answer: string;
  confidence: number;
  source: 'armor' | 'persona' | 'memory' | 'llm' | 'fallback';
  thoughtProcess?: string;
  isKnockoutGuarded?: boolean;
}

/**
 * TIER 0: Disqualification Armor 2.0
 * Legacy compatibility entry point; personal facts are resolved from saved evidence.
 */
export function evaluateDisqualificationArmor(_question: string, _options?: string[]): {
  isKnockout: boolean; guaranteedAnswer?: string; reason?: string;
} {
  return { isKnockout: false, reason: 'Personal screening answers require saved user evidence.' };
}

export function resolveBestOption(desiredVal: string, options?: string[]): string {
  if (!options || options.length === 0) return desiredVal;

  const target = desiredVal.toLowerCase().trim();

  // 1. Exact Match
  const exact = options.find((o) => o.toLowerCase().trim() === target);
  if (exact) return exact;

  // 2. Affirmative / Negative normalization
  if (/^(yes|y|true|1)$/i.test(target)) {
    const yesOpt = options.find((o) =>
      /^(yes|y|true|i agree|affirmative|authorized|eligible)$/i.test(o.trim())
    );
    if (yesOpt) return yesOpt;
  }
  if (/^(no|n|false|0)$/i.test(target)) {
    const noOpt = options.find((o) =>
      /^(no|n|false|i decline|negative|none)$/i.test(o.trim())
    );
    if (noOpt) return noOpt;
  }

  // 3. Numeric Range Matching (e.g. desired "3" matches "3-5 years" or "1 to 4 years")
  const numMatch = target.match(/^(\d+(?:\.\d+)?)/);
  if (numMatch) {
    const targetNum = parseFloat(numMatch[1]);
    for (const opt of options) {
      const rangeMatch = opt.match(/(\d+)\s*(?:-|to)\s*(\d+)/i);
      if (rangeMatch) {
        const min = parseInt(rangeMatch[1], 10);
        const max = parseInt(rangeMatch[2], 10);
        if (targetNum >= min && targetNum <= max) return opt;
      }
      const plusMatch = opt.match(/(\d+)\s*\+/);
      if (plusMatch && targetNum >= parseInt(plusMatch[1], 10)) {
        return opt;
      }
    }
  }

  // 4. Substring Match
  const partial = options.find(
    (o) => o.toLowerCase().includes(target) || target.includes(o.toLowerCase())
  );
  if (partial) return partial;

  // 5. Token Overlap Match (Jaccard similarity)
  const targetWords = target.split(/\s+/).filter((w) => w.length > 2);
  let bestOpt = options[0];
  let maxScore = -1;

  for (const opt of options) {
    const optLower = opt.toLowerCase();
    let score = 0;
    for (const w of targetWords) {
      if (optLower.includes(w)) score++;
    }
    if (score > maxScore) {
      maxScore = score;
      bestOpt = opt;
    }
  }

  return maxScore > 0 ? bestOpt : '';
}

/**
 * High-precision compensation & salary converter supporting LPA, USD, Monthly, and Hourly.
 */
export function resolveCompensationAnswer(label: string, persona: PersonaData, options?: string[]): string {
  const fact = resolveScreeningFact(label, persona);
  return fact ? resolveBestOption(fact, options) : '';
}

/**
 * Notice period & availability resolver.
 */
export function resolveNoticePeriodAnswer(label: string, persona: PersonaData, options?: string[]): string {
  const guarded = resolveFieldScreeningFact({ label, options }, persona);
  if (guarded !== undefined) return guarded;
  const days = persona.employmentStatus === 'fresher' ? 0 : persona.noticePeriodDays;
  if (days === undefined || !Number.isFinite(days) || days < 0) return '';
  if (options?.length) {
    const exactDays = options.find(option => new RegExp(`^${days}\\s*days?$`, 'i').test(option.trim()));
    if (exactDays) return exactDays;
    if (days === 0) {
      const immediate = options.find(option => /^(immediate|immediately|available now)$/i.test(option.trim()));
      if (immediate) return immediate;
    }
    const range = matchNoticeRangeOption(days, options);
    if (range) return range;
    return '';
  }
  return /days?|notice/i.test(label) ? String(days) : days === 0 ? 'Immediate' : `${days} days`;
}

/**
 * Skill-specific experience calculator.
 */
export function resolveSkillExperienceAnswer(label: string, persona: PersonaData, options?: string[]): string {
  const fact = resolveScreeningFact(label, persona);
  return fact ? resolveBestOption(fact, options) : '';
}

/**
 * Multi-select checkbox group solver ("Select all that apply").
 */
export function resolveMultiSelectCheckboxAnswers(label: string, options: string[], persona: PersonaData): string[] {
  if (!options || options.length === 0) return [];
  const stack = (persona.techStack || []).map((s) => s.toLowerCase());
  const roles = (persona.targetRoles || []).map((r) => r.toLowerCase());
  const matched: string[] = [];

  for (const opt of options) {
    const optLower = opt.toLowerCase().trim();
    if (stack.some((s) => optLower.includes(s) || s.includes(optLower))) {
      matched.push(opt);
    } else if (roles.some((r) => optLower.includes(r) || r.includes(optLower))) {
      matched.push(opt);
    } else if (/remote|hybrid|full[\s-]time|yes/i.test(optLower)) {
      matched.push(opt);
    }
  }

  return matched;
}

/**
 * Master Single-Question Cognitive Resolver
 */
export async function resolveQuestionCognitively(
  target: FormQuestionTarget,
  persona: PersonaData
): Promise<CognitiveAnswerResult> {
  const resolved = await resolveQuestion({ ...target, inputType: target.inputType || target.widgetType }, persona);
  const answer = formatFieldAnswer(resolved.answer, { ...target, inputType: target.inputType || target.widgetType });
  return { ...resolved, answer, confidence: answer ? resolved.confidence : 0 };
}

export async function resolveFormStepBatch(
  targets: FormQuestionTarget[],
  persona: PersonaData,
  jobContext?: { jobTitle?: string; companyName?: string }
): Promise<Map<string, CognitiveAnswerResult>> {
  const results = new Map<string, CognitiveAnswerResult>();
  if (targets.length === 0) return results;

  const useChatGptBatch = isChatGptApplyModeEnabled() && hasChatGptExecutor();
  if (!useChatGptBatch) {
    for (const target of targets) {
      const key = target.id || target.selector || target.label;
      results.set(key, await resolveQuestionCognitively({ ...target, jobContext: { ...jobContext, ...target.jobContext } }, persona));
    }
    return results;
  }

  // Pass 1: Resolve all deterministic persona/memory/rule fields in 0ms first
  const unresolvedTargets: FormQuestionTarget[] = [];
  for (const target of targets) {
    const key = target.id || target.selector || target.label;
    const enrichedTarget = {
      ...target,
      inputType: target.inputType || target.widgetType,
      jobContext: { ...jobContext, ...target.jobContext },
    };
    const fast = await resolveQuestion(enrichedTarget, persona, { skipLlmAndFallback: true });
    const formattedFast = formatFieldAnswer(fast.answer, enrichedTarget);
    if (formattedFast && fast.confidence > 0) {
      results.set(key, { ...fast, answer: formattedFast });
    } else if ((target.inputType || target.widgetType) !== 'file') {
      unresolvedTargets.push(target);
    }
  }

  // Pass 2: Send all remaining open/unknown questions in ONE Temporary Chat batch prompt
  if (unresolvedTargets.length > 0) {
    const batchItems: ChatGptQuestionItem[] = unresolvedTargets.map((t) => ({
      key: t.id || t.selector || t.label,
      label: t.label || t.name || t.placeholder || 'Question',
      widgetType: t.inputType || t.widgetType,
      options: t.options,
      required: t.required,
      helperText: t.helperText,
    }));

    const batchRes = await resolveBatchViaChatGpt(persona, batchItems, jobContext);
    for (const target of unresolvedTargets) {
      const key = target.id || target.selector || target.label;
      const item = batchRes.answers.get(key);
      if (item?.askUser) {
        const questionText = (target.label || target.name || 'Question').trim();
        unansweredQuestionsStore.recordUnanswered({
          question: questionText,
          jobTitle: jobContext?.jobTitle || target.jobContext?.jobTitle,
          companyName: jobContext?.companyName || target.jobContext?.companyName,
          inputType: target.inputType || target.widgetType,
          options: target.options,
          reason: 'Personal or missing exact information requested by ChatGPT Apply Mode',
        });
        void notifyManualInterventionNeeded({
          kind: 'rare_question',
          title: `Need your answer: ${questionText}`,
          body: 'Personal/private info missing from your resume — answer once in Alerts -> To Answer.',
          jobTitle: jobContext?.jobTitle,
          companyName: jobContext?.companyName,
        });
        results.set(key, {
          answer: '',
          confidence: 0,
          source: 'fallback',
          resumeContext: 'ChatGPT requested user input (personal/missing info)',
        });
        continue;
      }

      if (item?.answer && !isSensitivePersonalQuestion(target.label)) {
        const formatted = formatFieldAnswer(item.answer, {
          ...target,
          inputType: target.inputType || target.widgetType,
        });
        if (formatted) {
          results.set(key, {
            answer: formatted,
            confidence: 0.96,
            source: 'llm',
            resumeContext: 'Answered from Resume & Projects via ChatGPT Temporary Chat',
          });
          continue;
        }
      }
    }
  }

  // Pass 3: Any fields still unresolved (e.g. ChatGPT login/captcha needed or missed key) fall back cleanly to Local AI
  for (const target of unresolvedTargets) {
    const key = target.id || target.selector || target.label;
    if (results.has(key)) continue;
    results.set(
      key,
      await resolveQuestionCognitively({ ...target, jobContext: { ...jobContext, ...target.jobContext } }, persona)
    );
  }

  return results;
}
