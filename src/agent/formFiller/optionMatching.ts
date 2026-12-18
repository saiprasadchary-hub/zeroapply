/** Self-contained factory so injected helpers survive production bundler renaming. */
export function createOptionMatchers(): {
  normalizeOption: (value: string) => string;
  isPlaceholderOption: (value: string) => boolean;
  optionPolarity: (value: string) => 'yes' | 'no' | null;
  optionMatchScore: (target: string, candidate: string) => number;
} {
  function normalizeOption(value: string): string {
    return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function isPlaceholderOption(value: string): boolean {
    const text = normalizeOption(value).replace(/^[\s–—-]+|[\s–—-]+$/g, '').replace(/[.…:]+$/g, '').trim();
    if (!text) return true;
    if (/^(select|choose|pick|please select)\b/i.test(text)) {
      if (/^(select|choose|pick|please select)\s*(?:an?|your|the)?\s*(?:option|email|email address|country|country code|phone|number|state|city|role|job|title|answer|value|degree|resume|document|one)?$/i.test(text)) {
        return true;
      }
    }
    return /^(select(?: an? option)?|please select|choose(?: an? option)?|pick|option auswählen|auswählen|bitte auswählen|bitte wählen|eine option|seleccionar|seleccione|elige una opción|sélectionner|choisir|choisissez|veuillez sélectionner|selecionar|escolher|selezionare|scegliere|selecteer|kies|कृपया चुनें|चुनें|विकल्प चुनें)$/i.test(text);
  }

  function optionPolarity(value: string): 'yes' | 'no' | null {
    const text = normalizeOption(value);
    if (/^yes\s*[,.:–—-]/i.test(text)) return 'yes';
    if (/^no\s*[,.:–—-]/i.test(text)) return 'no';
    if (['yes', 'true', 'ja', 'sí', 'si', 'oui', 'sim', 'да', 'हाँ', 'evet'].includes(text)) return 'yes';
    if (['no', 'false', 'nein', 'non', 'não', 'нет', 'नहीं', 'hayır'].includes(text)) return 'no';
    return null;
  }

  function extractDialCode(text: string): string {
    const paren = text.match(/\(\s*\+?(\d{1,3})\s*\)/);
    if (paren) return paren[1];
    const plusPrefix = text.match(/(?:^|[\s,(])\+([1-9]\d{0,2})(?=$|[\s),])/);
    if (plusPrefix) return plusPrefix[1];
    const plusSuffix = text.match(/(?:^|\s)([1-9]\d{0,2})\+(?=$|\s)/);
    if (plusSuffix) return plusSuffix[1];
    const intl = text.match(/^00([1-9]\d{0,2})$/);
    return intl ? intl[1] : '';
  }

  function optionMatchScore(target: string, candidate: string): number {
    const wanted = normalizeOption(target);
    const option = normalizeOption(candidate);
    if (!wanted || isPlaceholderOption(option)) return 0;
    if (wanted === option) return 100;
    if (wanted.includes('@') && option.includes('@') && (wanted === option || option.includes(wanted) || wanted.includes(option))) {
      return 100;
    }
    const polarity = optionPolarity(wanted);
    const candidatePolarity = optionPolarity(option);
    if (polarity || candidatePolarity) return polarity && polarity === candidatePolarity ? 100 : 0;
    const wantedDial = extractDialCode(wanted);
    const optionDial = extractDialCode(option);
    if (wantedDial && optionDial) {
      if (wantedDial !== optionDial) return 0;
      const wantedWord = wanted.replace(/[^a-z]+/g, ' ').trim();
      const optionWord = option.replace(/[^a-z]+/g, ' ').trim();
      return wantedWord && optionWord && (wantedWord.includes(optionWord) || optionWord.includes(wantedWord)) ? 100 : 95;
    }
    // A bare count may match the same count with an explicit time unit.
    const count = option.match(/^([+-]?\d+(?:[.]\d+)?)\s+(?:years?|months?|days?)$/);
    if (/^[+-]?\d+(?:[.]\d+)?$/.test(wanted) && count) {
      return Number(wanted) === Number(count[1]) ? 90 : 0;
    }
    // Numeric values must not match a different number by substring (1 versus 10).
    if (/^[+-]?\d+(?:[.,]\d+)?$/.test(wanted) || /^[+-]?\d+(?:[.,]\d+)?$/.test(option)) return 0;
    return wanted.length >= 3 && option.length >= 3 && (option.includes(wanted) || wanted.includes(option)) ? 50 : 0;
  }

  return { normalizeOption, isPlaceholderOption, optionPolarity, optionMatchScore };
}

export const { normalizeOption, isPlaceholderOption, optionPolarity, optionMatchScore } = createOptionMatchers();

export function matchSelectOption(target: string, options: readonly string[]): string | null {
  let best: string | null = null;
  let score = 0;
  for (const option of options) {
    const candidate = optionMatchScore(target, option);
    if (candidate > score) { best = option; score = candidate; }
  }
  return best;
}
