import { formatFieldAnswer, type AnswerField } from './fieldAnswer';
import { isPlaceholderOption } from '../formFiller/optionMatching';

export function answerSchema(fieldId: string, options?: string[]): Record<string, unknown> {
  const validOptions = (options || []).map((o) => o.trim()).filter((o) => o && !isPlaceholderOption(o));
  const optionEnum = validOptions.length > 0 && validOptions.length <= 40 ? ['', ...validOptions] : undefined;
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      fieldId: { type: 'string', enum: [fieldId] },
      status: { type: 'string', enum: ['answered', 'missing'] },
      answer: optionEnum ? { type: 'string', enum: optionEnum } : { type: 'string' },
      selectedOption: optionEnum ? { type: 'string', enum: optionEnum } : { type: 'string', enum: [''] },
      evidence: { type: 'array', items: { type: 'string' } },
    },
    required: ['fieldId', 'status', 'answer', 'selectedOption', 'evidence'],
  };
}

function escapeGbnfJsonLiteral(rawValue: string): string {
  const safe = rawValue.replace(/[\x00-\x1F\x7F]/g, ' ').trim();
  const jsonText = JSON.stringify(safe);
  return `"${jsonText.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Compiles an answerSchema JSON schema into a bounded llama.cpp GBNF grammar string. */
export function buildAnswerGbnfGrammar(schema?: Record<string, unknown>): string {
  if (!schema || typeof schema !== 'object') return '';
  const props = schema.properties as Record<string, { enum?: unknown }> | undefined;
  if (!props || typeof props !== 'object') return '';

  const enumRule = (values: unknown, fallbackRule: string): string => {
    if (!Array.isArray(values) || values.length === 0) return fallbackRule;
    const items = values.filter((v): v is string => typeof v === 'string');
    if (items.length === 0 || items.length > 42) return fallbackRule;
    return `(${items.map((v) => `${escapeGbnfJsonLiteral(v)} ws`).join(' | ')})`;
  };

  const fieldIdRule = enumRule(props.fieldId?.enum, 'string');
  const statusRule = enumRule(props.status?.enum, '("\\"answered\\"" ws | "\\"missing\\"" ws)');
  const answerRule = enumRule(props.answer?.enum, 'string');
  const selectedOptionRule = enumRule(props.selectedOption?.enum, 'string');

  return [
    `root ::= "{" ws "\\"fieldId\\"" ws ":" ws ${fieldIdRule} "," ws "\\"status\\"" ws ":" ws ${statusRule} "," ws "\\"answer\\"" ws ":" ws ${answerRule} "," ws "\\"selectedOption\\"" ws ":" ws ${selectedOptionRule} "," ws "\\"evidence\\"" ws ":" ws evidenceRule "}"`,
    'ws ::= [ \\t\\n\\r]{0,4}',
    'string ::= "\\"" ( [^"\\\\\\x7F\\x00-\\x1F] | "\\\\" (["\\\\/bfnrt] | "u" [0-9a-fA-F]{4}) ){0,600} "\\"" ws',
    'evidenceRule ::= "[" ws ( string ("," ws string){0,4} )? "]" ws',
  ].join('\n');
}

/** Extracts a JSON object body from raw or markdown-fenced LLM output. */
export function extractJsonObjectText(raw: string): string {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const unfenced = withoutThink.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (unfenced.startsWith('{') && unfenced.endsWith('}')) return unfenced;
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  return start >= 0 && end > start ? unfenced.slice(start, end + 1) : '';
}

/** Schema compliance establishes shape; evidence and field validation remain separate. */
export function validateStructuredAnswer(raw: string, fieldId: string, field: AnswerField, applicantEvidence: string): { answer: string; evidence: string[]; error?: string } {
  const fail = (error: string): { answer: string; evidence: string[]; error: string } => ({ answer: '', evidence: [], error });
  const jsonText = extractJsonObjectText(raw);
  if (!jsonText) return fail('Local AI returned invalid JSON.');
  let parsed: unknown;
  try { parsed = JSON.parse(jsonText); } catch { return fail('Local AI returned invalid JSON.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('Invalid answer envelope.');
  const value = parsed as Record<string, unknown>;
  if (value.fieldId !== fieldId || !['answered', 'missing'].includes(String(value.status)) || typeof value.answer !== 'string' || typeof value.selectedOption !== 'string' || !Array.isArray(value.evidence)) return fail('Answer envelope does not match this question.');
  if (value.status === 'missing') return fail('Applicant information is missing.');
  const normalize = (text: string): string => text.replace(/[^\p{L}\p{N}.+%@-]+/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const normalizedEvidencePool = normalize(applicantEvidence);
  const evidence = value.evidence.filter((quote): quote is string => typeof quote === 'string' && quote.trim().length >= 3);
  if (!evidence.length || evidence.length !== value.evidence.length || !evidence.every(quote => normalizedEvidencePool.includes(normalize(quote)))) return fail('Answer has no verifiable applicant evidence.');
  const options = field.options || [];
  let candidateAnswer = value.answer.trim();
  if (options.length) {
    const selected = value.selectedOption.trim();
    if (!selected && candidateAnswer) return fail('Answer is not an exact available option.');
    const matchedOpt = options.find((opt) => opt === selected) || options.find((opt) => normalize(opt) === normalize(selected));
    if (!matchedOpt || (candidateAnswer && normalize(candidateAnswer) !== normalize(matchedOpt))) {
      return fail('Answer is not an exact available option.');
    }
    candidateAnswer = matchedOpt;
  } else if (value.selectedOption) {
    return fail('Unexpected selected option for an open field.');
  }
  const answer = formatFieldAnswer(candidateAnswer, field);
  return answer ? { answer, evidence } : fail('Answer does not match the field format.');
}
