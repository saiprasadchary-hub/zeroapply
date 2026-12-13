import type { PersonaData } from '../../types';

/**
 * Extracts only the exact requested piece from a saved full-information answer.
 * Example: stored full name "Kammari sai prasad chary" -> asks "Last Name" -> "chary",
 * asks "First Name" -> "Kammari", asks "Middle Name" -> "sai prasad".
 */
export function extractAnswerSubpart(
  targetQuestion: string,
  storedAnswer: string,
  storedSourceQuestion = ''
): string | null {
  const cleanStored = (storedAnswer || '').trim();
  const targetLower = (targetQuestion || '').toLowerCase().trim();
  const sourceLower = (storedSourceQuestion || '').toLowerCase().trim();
  if (!cleanStored || !targetLower) return null;

  // Avoid altering an already-exact same-granularity answer (e.g. saved "Last Name" -> "Kammari").
  const isSourceSpecificName = /\b(?:first|last|middle|sur|family|given)\s*name\b/i.test(sourceLower);

  // 1. Name subpart extraction (from Full Name)
  if (!isSourceSpecificName) {
    const nameWords = cleanStored.split(/\s+/).filter(Boolean);
    if (/\b(?:last\s*name|surname|family\s*name)\b/i.test(targetLower)) {
      if (nameWords.length >= 2) return nameWords[nameWords.length - 1];
      return cleanStored;
    }
    if (/\b(?:first\s*name|given\s*name)\b/i.test(targetLower)) {
      if (nameWords.length >= 1) return nameWords[0];
    }
    if (/\bmiddle\s*name\b/i.test(targetLower)) {
      return nameWords.length >= 3 ? nameWords.slice(1, -1).join(' ') : '';
    }
  }

  // 2. Phone subpart (10-digit local number when full +91 / international stored)
  if (/(?:mobile|phone|cell|contact)(?:\s*number)?\b/i.test(targetLower) && !/country\s*code/i.test(targetLower)) {
    const digits = cleanStored.replace(/\D/g, '');
    if (digits.length > 10) return digits.slice(-10);
  }

  // 3. Location / Address subparts (City, State, Country, Postal/PIN)
  const addressParts = cleanStored.split(',').map((p) => p.trim()).filter(Boolean);
  if (/(?:postal|zip|pin)\s*code|\b(?:zip|pin)\b/i.test(targetLower)) {
    const zipMatch = cleanStored.match(/\b(\d{5,6})\b/);
    if (zipMatch?.[1]) return zipMatch[1];
  }
  if (/\bcity\b|town/i.test(targetLower) && !/\b(?:address|location)\b/i.test(targetLower)) {
    if (addressParts.length >= 2) {
      // e.g. "Plot 12, Madhapur, Hyderabad, Telangana, India" or "Hyderabad, Telangana, India"
      const cityCandidate = addressParts.length >= 3 ? addressParts[addressParts.length - 3] : addressParts[0];
      const strippedZip = cityCandidate.replace(/\b\d{5,6}\b/g, '').trim();
      if (strippedZip) return strippedZip;
    }
  }
  if (/\b(?:state|province|region)\b/i.test(targetLower) && !/\b(?:address|location)\b/i.test(targetLower)) {
    if (addressParts.length >= 2) {
      const stateCandidate = addressParts.length >= 3 ? addressParts[addressParts.length - 2] : addressParts[1];
      const strippedZip = stateCandidate.replace(/\b\d{5,6}\b/g, '').trim();
      if (strippedZip) return strippedZip;
    }
  }
  if (/\bcountry\b/i.test(targetLower) && !/code/i.test(targetLower)) {
    if (addressParts.length >= 1) {
      const countryCandidate = addressParts[addressParts.length - 1].replace(/\b\d{5,6}\b/g, '').trim();
      if (countryCandidate) return countryCandidate;
    }
  }

  // 4. Numeric extraction when a descriptive answer is stored ("4 years" -> "4")
  if (/\b(?:how many|number of|years of|months of|notice period.*days)\b/i.test(targetLower)) {
    const numMatch = cleanStored.match(/\b(\d+(?:\.\d+)?)\b/);
    if (numMatch?.[1] && cleanStored !== numMatch[1] && cleanStored.length <= 40) {
      return numMatch[1];
    }
  }

  return null;
}

/**
 * Finds a matching saved answer (either exact/fuzzy key OR broader full-info entry like Full Name / Address)
 * and automatically slices the requested subpart if applicable.
 */
export function findSmartSavedMemoryAnswer(
  targetQuestion: string,
  persona: PersonaData,
  globalEntries: Array<{ key: string; rawQuestion?: string; answer: string }>
): { answer: string; sourceQuestion: string } | null {
  const targetLower = (targetQuestion || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!targetLower) return null;

  const candidateRecords: Array<{ q: string; a: string }> = [];
  for (const [q, a] of Object.entries(persona.verifiedScreeningAnswers || {})) {
    if (a && String(a).trim()) candidateRecords.push({ q, a: String(a).trim() });
  }
  for (const e of globalEntries) {
    if (e.answer && e.answer.trim()) {
      candidateRecords.push({ q: e.rawQuestion || e.key, a: e.answer.trim() });
    }
  }
  if (persona.fullName?.trim()) {
    candidateRecords.push({ q: 'Full Name', a: persona.fullName.trim() });
  }
  if (persona.location?.trim()) {
    candidateRecords.push({ q: 'Full Address', a: persona.location.trim() });
  }

  // 1. Sub-part match from saved Full Name
  if (/\b(?:first\s*name|given\s*name|last\s*name|surname|family\s*name|middle\s*name)\b/i.test(targetLower)) {
    // First prefer explicit saved answer for that exact part (excluding broader "full name")
    const exactPart = candidateRecords.find((r) => {
      const rq = r.q.toLowerCase();
      if (/\bfull\s*name\b/i.test(rq)) return false;
      if (/\b(?:last\s*name|surname|family\s*name)\b/i.test(targetLower)) return /\b(?:last\s*name|surname|family\s*name)\b/i.test(rq);
      if (/\b(?:first\s*name|given\s*name)\b/i.test(targetLower)) return /\b(?:first\s*name|given\s*name)\b/i.test(rq);
      return /\bmiddle\s*name\b/i.test(rq);
    });
    if (exactPart) return { answer: exactPart.a, sourceQuestion: exactPart.q };

    const fullNameRec = candidateRecords.find((r) => /^(?:your\s+)?(?:full\s+)?name$/i.test(r.q.trim()) || /\bfull\s*name\b/i.test(r.q));
    if (fullNameRec) {
      const sub = extractAnswerSubpart(targetQuestion, fullNameRec.a, fullNameRec.q);
      if (sub !== null && sub !== '') return { answer: sub, sourceQuestion: fullNameRec.q };
    }
  }

  // 2. Sub-part match from saved Full Address / Location
  if (/\b(?:city|state|province|country|postal|zip|pin)\b/i.test(targetLower) && !/code.*country|country.*code/i.test(targetLower)) {
    const addressRec = candidateRecords.find((r) => /\b(?:address|full\s*location|permanent\s*address|current\s*location)\b/i.test(r.q));
    if (addressRec) {
      const sub = extractAnswerSubpart(targetQuestion, addressRec.a, addressRec.q);
      if (sub) return { answer: sub, sourceQuestion: addressRec.q };
    }
  }

  // 3. Exact or high-confidence match in saved user answers
  const exact = candidateRecords.find((r) => r.q.toLowerCase().replace(/\s+/g, ' ').trim() === targetLower);
  if (exact) {
    const sub = extractAnswerSubpart(targetQuestion, exact.a, exact.q);
    return { answer: sub || exact.a, sourceQuestion: exact.q };
  }

  return null;
}
