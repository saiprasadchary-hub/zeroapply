import assert from 'node:assert/strict';
import { buildQuestionPrompt } from '../src/agent/localLlm/promptBuilder';
import { matchBestOption, parseAnswer } from '../src/agent/localLlm/answerParser';
import { answerSchema, buildAnswerGbnfGrammar, validateStructuredAnswer } from '../src/agent/localLlm/structuredAnswer';
import { resolveQuestion } from '../src/agent/localLlm/questionResolver';
import { buildResumeChunks, findRelevantResumeContext } from '../src/agent/memory/resumeContextRetriever';
import { learnedAnswer, recordLearnedFormAnswers } from '../src/agent/workflow/automationStore';
import type { PersonaData } from '../src/types';

const persona = {
  fullName: 'Alex',
  employmentStatus: 'currently_working',
  currentCompany: 'Example',
  minSalary: 12,
  experienceYears: 0,
  techStack: [],
  targetRoles: [],
  education: 'B.Tech CSE (CGPA 8.92)',
  resumeChunks: {
    projects: 'Built a FastAPI + PostgreSQL backend service for 400 students\nCreated a React UI dashboard',
    skills: 'Python, Node.js, PostgreSQL, Docker',
  },
} as unknown as PersonaData;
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

// GBNF grammar locks Android Qwen outputs to valid JSON and exact non-placeholder choices
const choiceSchema = answerSchema('relocate', ['-- Select --', 'Yes, willing', 'No']);
const gbnf = buildAnswerGbnfGrammar(choiceSchema);
assert.ok(gbnf.includes('root ::= "{"'));
assert.ok(gbnf.includes('Yes, willing'));
assert.ok(!gbnf.includes('-- Select --'));

// Synonym-expanded resume retrieval connects internship/backend queries to FastAPI/PostgreSQL projects
const chunks = buildResumeChunks(persona);
const backendExcerpt = findRelevantResumeContext('Describe your backend internship architecture', chunks, 1);
assert.ok(backendExcerpt.includes('FastAPI'), 'Synonym expansion should match backend/internship with FastAPI project');

// Auto-learning stores manual edits scoped to applicant and ignores secrets/invalid options
const learnedCount = await recordLearnedFormAnswers(persona, 'https://www.linkedin.com/jobs/view/99901/', [
  { label: 'Preferred shift', inputType: 'radio', options: ['Day', 'Night'], answer: 'Day' },
  { label: 'Preferred shift invalid', inputType: 'radio', options: ['Day', 'Night'], answer: 'Weekend' },
  { label: 'Account password', inputType: 'password', answer: 'secret123' },
]);
assert.equal(learnedCount, 1);
assert.equal(learnedAnswer({ label: 'Preferred shift', inputType: 'radio', options: ['Day', 'Night'] }, persona, 'https://www.linkedin.com/jobs/view/99901/'), 'Day');
assert.equal(learnedAnswer({ label: 'Preferred shift', inputType: 'radio', options: ['Day', 'Night'] }, { ...persona, fullName: 'Someone Else' }, 'https://www.linkedin.com/jobs/view/99901/'), undefined);

// Markdown-fenced JSON from on-device Qwen is parsed cleanly when evidence is grounded
const fencedValid = '```json\n{"fieldId":"lang","status":"answered","answer":"Python","selectedOption":"Python","evidence":["Skills: Python, React"]}\n```';
assert.equal(validateStructuredAnswer(fencedValid, 'lang', { label: 'Language', inputType: 'radio', options: ['Python', 'Java'] }, 'Skills: Python, React').answer, 'Python');
assert.equal(validateStructuredAnswer('not json', 'lang', { label: 'Language', inputType: 'radio', options: ['Python', 'Java'] }, 'Skills: Python').answer, '');

const cgpaRes = await resolveQuestion({ id: 'cgpa', selector: '#cgpa', tagName: 'input', inputType: 'text', label: 'Current CGPA', placeholder: '', name: 'cgpa', required: true, currentValue: '' }, persona);
assert.equal(cgpaRes.answer, '8.92');

const whyCompanyRes = await resolveQuestion(
  {
    id: 'why_co',
    selector: '#why_co',
    tagName: 'textarea',
    inputType: 'textarea',
    label: 'Why do you want to join Stripe?',
    required: true,
    jobContext: { companyName: 'Stripe', jobTitle: 'Backend Intern', skillsRequired: ['Python', 'PostgreSQL'] },
  },
  { ...persona, techStack: ['Python', 'React', 'PostgreSQL'] }
);
assert.ok(whyCompanyRes.answer.includes('Stripe'), 'Company-specific motivation must reference company name');
assert.ok(whyCompanyRes.answer.includes('Python'), 'Motivation must prioritize overlapping required skills');

const majorSelectRes = await resolveQuestion(
  { id: 'branch', selector: '#branch', tagName: 'select', inputType: 'select', label: 'Branch / Specialization', options: ['Mechanical', 'Computer Science', 'Civil'], required: true },
  { ...persona, education: 'B.Tech in Computer Science (2021 - 2025)' }
);
assert.equal(majorSelectRes.answer, 'Computer Science');

const clampedRes = await resolveQuestion(
  { id: 'short_why', selector: '#short_why', tagName: 'input', inputType: 'text', label: 'Why are you interested in this role?', maxLength: 65, required: true },
  { ...persona, techStack: ['TypeScript', 'React', 'Node.js'] }
);
assert.ok(clampedRes.answer.length > 0 && clampedRes.answer.length <= 65, 'Resolved answer must honor field.maxLength');

assert.equal(matchBestOption('Yes', ['Option auswählen', 'Ja', 'Nein'])?.option, 'Ja');
assert.equal(matchBestOption('No', ['Ja']), null);
assert.equal(matchBestOption('unrelated answer', ['Ja', 'Nein']), null);
assert.equal(matchBestOption('', ['Yes', 'No']), null);
assert.equal(matchBestOption('4', ['1-3 years', '3-5 years'])?.option, '3-5 years');
assert.deepEqual(parseAnswer('UNKNOWN', { inputType: 'number', validationError: 'Enter a valid number' }), { answer: '', confidence: 0 });
assert.deepEqual(parseAnswer('unrelated answer', { options: ['Yes', 'No'] }), { answer: '', confidence: 0 });
console.log('Grounded LLM prompt and answer regression checks passed');
