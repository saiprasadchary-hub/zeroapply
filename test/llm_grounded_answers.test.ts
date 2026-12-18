import assert from 'node:assert/strict';
import { buildQuestionPrompt } from '../src/agent/localLlm/promptBuilder';
import { matchBestOption, parseAnswer } from '../src/agent/localLlm/answerParser';
import { validateStructuredAnswer } from '../src/agent/localLlm/structuredAnswer';
import { resolveQuestion } from '../src/agent/localLlm/questionResolver';
import type { PersonaData } from '../src/types';

const persona = { fullName: 'Alex', employmentStatus: 'currently_working', currentCompany: 'Example', minSalary: 12, experienceYears: 0, techStack: [], targetRoles: [], education: 'B.Tech CSE (CGPA 8.92)' } as unknown as PersonaData;
const prompt = buildQuestionPrompt({ question: 'Expected monthly salary?', persona, helperText: 'INR per month', contextHint: 'Compensation', options: ['Option auswählen', 'Ja', 'Nein'], jobContext: { jobSummary: 'Remote development' } });
assert.ok(prompt.userPrompt.includes('currently_working'));
assert.ok(prompt.userPrompt.includes('Example'));
assert.ok(prompt.userPrompt.includes('INR per month'));
assert.ok(prompt.userPrompt.includes('Remote development'));
assert.ok(!prompt.userPrompt.includes('Option auswählen'));
assert.ok(!prompt.userPrompt.includes('Hyderabad'));
assert.ok(prompt.systemPrompt.includes('UNKNOWN'));

// Static profile+job prefix remains identical across fields for KV-cache reuse
const promptFieldB = buildQuestionPrompt({ question: 'Preferred city?', persona, helperText: 'Work city', contextHint: 'Location', jobContext: { jobSummary: 'Remote development' } });
const prefixA = prompt.userPrompt.split('FIELD HELP:')[0];
const prefixB = promptFieldB.userPrompt.split('FIELD HELP:')[0];
assert.equal(prefixA, prefixB, 'Static profile and job prefix must remain identical across fields');

// Markdown-fenced JSON from on-device Qwen is parsed cleanly when evidence is grounded
const fencedValid = '```json\n{"fieldId":"lang","status":"answered","answer":"Python","selectedOption":"Python","evidence":["Skills: Python, React"]}\n```';
assert.equal(validateStructuredAnswer(fencedValid, 'lang', { label: 'Language', inputType: 'radio', options: ['Python', 'Java'] }, 'Skills: Python, React').answer, 'Python');
assert.equal(validateStructuredAnswer('not json', 'lang', { label: 'Language', inputType: 'radio', options: ['Python', 'Java'] }, 'Skills: Python').answer, '');

const cgpaRes = await resolveQuestion({ id: 'cgpa', selector: '#cgpa', tagName: 'input', inputType: 'text', label: 'Current CGPA', placeholder: '', name: 'cgpa', required: true, currentValue: '' }, persona);
assert.equal(cgpaRes.answer, '8.92');

assert.equal(matchBestOption('Yes', ['Option auswählen', 'Ja', 'Nein'])?.option, 'Ja');
assert.equal(matchBestOption('No', ['Ja']), null);
assert.equal(matchBestOption('unrelated answer', ['Ja', 'Nein']), null);
assert.equal(matchBestOption('', ['Yes', 'No']), null);
assert.equal(matchBestOption('4', ['1-3 years', '3-5 years'])?.option, '3-5 years');
assert.deepEqual(parseAnswer('UNKNOWN', { inputType: 'number', validationError: 'Enter a valid number' }), { answer: '', confidence: 0 });
assert.deepEqual(parseAnswer('unrelated answer', { options: ['Yes', 'No'] }), { answer: '', confidence: 0 });
console.log('Grounded LLM prompt and answer regression checks passed');
