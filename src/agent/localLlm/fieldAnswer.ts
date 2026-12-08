import type { PersonaData } from '../../types';
import { isPlaceholderOption, optionPolarity } from '../formFiller/optionMatching';
import { matchBestOption } from './answerParser';
import { resolveScreeningFact, type ScreeningContext } from './screeningFacts';
import { learnedAnswer } from '../workflow/automationStore';

export interface AnswerField {
  label: string;
  inputType?: string;
  options?: string[];
  jobUrl?: string;
}

const isNoticeStatus = (label: string): boolean => /serving.*notice|notice.*serving|relieved|already.*resign|last working day/i.test(label);
const isNoticeTiming = (label: string): boolean =>
  !isNoticeStatus(label) &&
  /notice.*period|(?:join|start).*days|days.*(?:join|start)|when.*(?:join|start)|how soon.*(?:start|join)|earliest.*(?:start|join)|availability.*(?:to\s+)?(?:join|start)|time.*(?:required\s+)?to\s+(?:join|start)|join.*(?:within|in)\s*(?:(?:\d+\s*(?:to|-)\s*)?\d+|few)\s*days?/i.test(label);

/** Resolve numeric notice/joining availability days to range interval options (e.g. '0-7', '7-15', '15-30', '60+'). */
export function matchNoticeRangeOption(days: number, options: string[]): string | undefined {
  if (!options?.length || !Number.isFinite(days) || days < 0) return undefined;

  // 1. Direct exact or immediate match
  if (days === 0) {
    const immediate = options.find((opt) => /^(?:0\s*(?:days?)?|immediate(?:ly)?|available now|asap)$/i.test(opt.trim()));
    if (immediate) return immediate;
  } else {
    const exact = options.find((opt) => new RegExp(`^${days}\\s*days?$`, 'i').test(opt.trim()));
    if (exact) return exact;
  }

  // 2. Range interval matching
  for (const opt of options) {
    const trimmed = opt.trim();
    const isWeeks = /\bweeks?\b/i.test(trimmed);
    const isMonths = /\bmonths?\b/i.test(trimmed);
    const unitMultiplier = isWeeks ? 7 : isMonths ? 30 : 1;

    // Range: '0-7', '15 to 30 days', '1 - 2 weeks'
    const rangeMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/i);
    if (rangeMatch) {
      const low = parseFloat(rangeMatch[1]) * unitMultiplier;
      const high = parseFloat(rangeMatch[2]) * unitMultiplier;
      if (days >= low && days <= high) {
        return opt;
      }
    }

    // Plus boundary: '60+', '60 or more', 'more than 60'
    const plusMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:\+|or more|plus|above|greater)/i);
    if (plusMatch) {
      const min = parseFloat(plusMatch[1]) * unitMultiplier;
      if (days >= min) {
        return opt;
      }
    }

    // Upper boundary: '< 7', 'within 7 days', 'less than 7', 'up to 15'
    const underMatch = trimmed.match(/(?:less than|<|within|under|up to)\s*(\d+(?:\.\d+)?)/i);
    if (underMatch) {
      const max = parseFloat(underMatch[1]) * unitMultiplier;
      if (days <= max) {
        return opt;
      }
    }
  }

  // Immediate joiner (0 days) falls into the earliest available range bucket
  if (days === 0 && options.length > 0) {
    const firstOpt = options[0];
    const firstRange = firstOpt.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/i);
    if (firstRange) {
      const high = parseFloat(firstRange[2]);
      if (high > 0) return firstOpt;
    }
  }

  return undefined;
}

/** Convert an established answer to the control's format, never to an unrelated choice. */
export function formatFieldAnswer(value: string, field: AnswerField): string {
  const answer = value.trim();
  if (!answer) return '';
  const type = (field.inputType || '').toLowerCase();
  if (isNoticeStatus(field.label) && /^(?:immediate(?:ly)?|available now|asap|\d+(?:\.\d+)?(?:\s*days?)?)$/i.test(answer)) return '';
  if (type === 'checkbox' || type === 'switch') {
    const polarity = optionPolarity(answer);
    return polarity === null ? '' : String(polarity === 'yes');
  }
  // Searchable dropdowns load suggestions after typing. This is a query, not a
  // committed answer: the combobox filler must select and verify a live option.
  if (type === 'combobox' && !field.options?.length) return answer;
  const choice = /^(radio|radiogroup|select|select-one|dropdown|combobox|listbox)$/.test(type);
  if (choice || field.options?.length) {
    const options = (field.options || []).filter(option => !isPlaceholderOption(option));
    if (!options.length) {
      if (/^radio/i.test(type)) {
        const polarity = optionPolarity(answer);
        if (polarity === 'yes') return 'Yes';
        if (polarity === 'no') return 'No';
      }
      return '';
    }
    if (isNoticeStatus(field.label) && /^(not applicable|n\/?a|fresher)$/i.test(answer)) {
      const notApplicable = options.find(option => /^(?:not applicable|n\/?a|fresher|not employed|currently not employed|unemployed)(?:\s*[-–:(].*)?$/i.test(option.trim()));
      if (notApplicable) return notApplicable;
      if (/^(are|have|do|is|were)\b/i.test(field.label.trim())) return options.find(option => /^no$/i.test(option.trim())) || '';
      return '';
    }
    if (isNoticeTiming(field.label)) {
      const isImmediateVal = /^(?:0(?:\s*days?)?|immediate(?:ly)?|available now|asap)$/i.test(answer);
      const days = isImmediateVal
        ? 0
        : /^\d+(?:\.\d+)?(?:\s*days?)?$/i.test(answer)
          ? parseFloat(answer)
          : NaN;
      if (!isNaN(days)) {
        const rangeOpt = matchNoticeRangeOption(days, options);
        if (rangeOpt) return rangeOpt;
        if (isImmediateVal) return '';
      }
      return matchBestOption(answer, options)?.option || '';
    }
    return matchBestOption(answer, options)?.option || '';
  }

  // Notice timing / join days in text or number inputs:
  // Text and number inputs MUST receive a numeric day count, NEVER 'Yes' or 'No' which causes 'Invalid input'!
  if (isNoticeTiming(field.label)) {
    const range = field.label.match(/(?:within\s+)?(\d+)\s*(?:to|-)\s*(\d+)\s*days?/i);
    if (range) {
      const minDays = Number(range[1]);
      const maxDays = Number(range[2]);
      const num = Number(answer.replace(/,/g, ''));
      // If answer is affirmative ('Yes', 'Immediate') or numeric below minDays (e.g. 0),
      // provide the minimum required days in that window (e.g. 15 for "15 to 30days")
      if (/^(?:yes|true|immediate(?:ly)?|available now|asap)$/i.test(answer) || (!isNaN(num) && num < minDays)) {
        return String(minDays);
      }
      if (/^(?:no|false)$/i.test(answer)) {
        return String(maxDays + 15);
      }
      if (!isNaN(num) && num >= minDays && num <= maxDays) {
        return String(num);
      }
    } else {
      if (/^(?:yes|true)$/i.test(answer)) {
        const singleWithin = field.label.match(/within\s+(\d+)\s*days?/i);
        return singleWithin ? String(Math.min(15, Number(singleWithin[1]))) : '0';
      }
      if (/^(?:immediate(?:ly)?|available now|asap)$/i.test(answer)) {
        if (/\bdays?\b/i.test(field.label) || type === 'number' || type === 'numeric') {
          return '0';
        }
        return answer;
      }
      if (answer === '0' && !/\bdays?\b/i.test(field.label) && type !== 'number' && type !== 'numeric') {
        return 'Immediately';
      }
    }
  }

  if (type === 'number' || type === 'numeric') {
    if (isNoticeTiming(field.label) && /^(immediate(?:ly)?|available now|asap)$/i.test(answer)) return '0';
    return /^[+-]?\d+(?:\.\d+)?$/.test(answer.replace(/,/g, '')) ? answer.replace(/,/g, '') : '';
  }
  return answer;
}

export function resolveFieldScreeningFact(field: AnswerField, persona: PersonaData, context: ScreeningContext = {}): string | undefined {
  const fact = resolveScreeningFact(field.label, persona, context);
  if (isNoticeStatus(field.label) && persona.employmentStatus !== 'fresher' && persona.noticeStatus && field.options?.length && !field.options.includes(fact || '')) {
    const statusOptions = {
      serving: /^(?:yes[,.:\s-]*)?(?:i(?:'m| am)\s+)?(?:currently\s+)?serving\s+(?:my\s+)?notice(?:\s+period)?[.!]?$/i,
      relieved: /^(?:no[,.:\s-]*)?(?:i(?:'ve| have)\s+)?(?:already\s+)?(?:been\s+)?relieved(?:\s+from\s+.*)?[.!]?$/i,
      not_serving: /^(?:no[,.:\s-]*)?(?:i(?:'m| am)\s+)?not\s+(?:currently\s+)?serving\s+(?:my\s+)?notice(?:\s+period)?[.!]?$/i,
    };
    const matching = field.options.filter(option => statusOptions[persona.noticeStatus!].test(option.trim()));
    if (matching.length === 1) return matching[0];
  }
  if (fact) return formatFieldAnswer(fact, field);
  const confirmed = learnedAnswer({ ...field, inputType: field.inputType || 'text' }, persona, field.jobUrl);
  return confirmed ? formatFieldAnswer(confirmed, field) : fact;
}
