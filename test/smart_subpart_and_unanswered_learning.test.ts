import assert from 'node:assert/strict';
import type { PersonaData } from '../src/types';
import { extractAnswerSubpart, findSmartSavedMemoryAnswer } from '../src/agent/memory/smartAnswerExtractor';
import { QuestionMemoryBank } from '../src/agent/memory/questionMemoryBank';
import { unansweredQuestionsStore } from '../src/agent/tracker/unansweredQuestionsStore';
import { resolveQuestion } from '../src/agent/localLlm/questionResolver';
import { buildQuestionPrompt } from '../src/agent/localLlm/promptBuilder';

async function runTests(): Promise<void> {
  // 1. Direct subpart extraction from saved full name & address
  assert.equal(extractAnswerSubpart('Last Name', 'Kammari sai prasad chary', 'Full Name'), 'chary');
  assert.equal(extractAnswerSubpart('First Name', 'Kammari sai prasad chary', 'Full Name'), 'Kammari');
  assert.equal(extractAnswerSubpart('Middle Name', 'Kammari sai prasad chary', 'Full Name'), 'sai prasad');
  assert.equal(extractAnswerSubpart('City', 'Hyderabad, Telangana, India', 'Full Address'), 'Hyderabad');
  assert.equal(extractAnswerSubpart('State', 'Hyderabad, Telangana, India', 'Full Address'), 'Telangana');
  assert.equal(extractAnswerSubpart('Postal Code', 'Madhapur, Hyderabad 500081', 'Full Address'), '500081');
  assert.equal(extractAnswerSubpart('Phone number', '+91 83743 70572', 'Phone'), '8374370572');

  // 2. Prompt builder includes full-info -> subpart instruction and saved verified answers
  const basePersona: PersonaData = {
    fullName: 'Kammari sai prasad chary',
    location: 'Hyderabad, Telangana, India',
    email: 'sai@example.com',
    phone: '+91 8374370572',
    experienceYears: 0,
    minSalary: 6,
    workPreference: 'Remote',
    tone: 'Confident',
    techStack: ['Python', 'React'],
    targetRoles: ['Software Engineer'],
    verifiedScreeningAnswers: {
      'Permanent Address': 'Plot 42, Madhapur, Hyderabad, Telangana, India',
    },
  };

  const built = buildQuestionPrompt({ question: 'Last Name', persona: basePersona });
  assert.ok(built.systemPrompt.includes('Kammari sai prasad chary'));
  assert.ok(built.userPrompt.includes('Plot 42, Madhapur, Hyderabad, Telangana, India'));

  // 3. Unanswered question store -> Teach Answer -> Global Memory Bank -> Cross-Company auto-answer + subpart slicing
  unansweredQuestionsStore.clearAll();
  QuestionMemoryBank.getInstance().clear();

  const recorded = unansweredQuestionsStore.recordUnanswered({
    question: 'What is your legal full name for payroll?',
    jobTitle: 'Backend Developer',
    companyName: 'Company A',
    platform: 'LinkedIn',
    reason: 'Required field missing',
  });
  assert.ok(recorded);
  assert.equal(unansweredQuestionsStore.getPendingCount(), 1);

  QuestionMemoryBank.getInstance().addOrUpdateEntry(
    'Full Name',
    'Kammari sai prasad chary',
    'user',
    1.0
  );
  QuestionMemoryBank.getInstance().addOrUpdateEntry(
    'What is your legal full name for payroll?',
    'Kammari sai prasad chary',
    'user',
    1.0
  );
  unansweredQuestionsStore.markResolved(recorded!.id, 'Kammari sai prasad chary');
  assert.equal(unansweredQuestionsStore.getPendingCount(), 0);

  const smartLookup = findSmartSavedMemoryAnswer('Last Name', basePersona, QuestionMemoryBank.getInstance().getAllEntries().map(({ key, entry }) => ({
    key,
    rawQuestion: entry.rawQuestion,
    answer: entry.answer,
  })));
  assert.equal(smartLookup?.answer, 'chary');

  // Cross-company resolveQuestion check (Company B asks only Last Name & Payroll Question)
  const resolvedPayroll = await resolveQuestion(
    { label: 'What is your legal full name for payroll?', inputType: 'text', required: true },
    basePersona,
    { companyName: 'Company B', jobTitle: 'Full Stack Engineer', url: 'https://linkedin.com/jobs/view/999' }
  );
  assert.equal(resolvedPayroll.answer, 'Kammari sai prasad chary');

  const resolvedLast = await resolveQuestion(
    { label: 'Last Name', inputType: 'text', required: true },
    basePersona,
    { companyName: 'Company C', jobTitle: 'AI Engineer', url: 'https://linkedin.com/jobs/view/1001' }
  );
  assert.equal(resolvedLast.answer, 'chary');

  console.log('Smart subpart extraction & unanswered question cross-job learning tests passed');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
