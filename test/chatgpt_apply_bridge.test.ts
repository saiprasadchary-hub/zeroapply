import assert from 'node:assert/strict';
import {
  buildChatGptBatchPrompt,
  isSensitivePersonalQuestion,
  parseChatGptBatchResponse,
  registerChatGptExecutor,
  resolveBatchViaChatGpt,
  type ChatGptQuestionItem,
} from '../src/agent/localLlm/chatgptApplyBridge';
import type { PersonaData } from '../src/types';

const samplePersona: PersonaData = {
  fullName: 'Sai Prasad Chary',
  email: 'saiprasad.chary@gmail.com',
  phone: '+91 83743 70572',
  location: 'Hyderabad, Telangana, India',
  linkedIn: 'https://linkedin.com/in/saiprasad-chary',
  gitHub: 'https://github.com/saiprasadchary-hub',
  portfolio: '',
  experienceYears: 4,
  minSalary: 18,
  workPreference: 'Remote',
  tone: 'Confident',
  techStack: ['Python', 'TypeScript', 'React', 'Node.js'],
  targetRoles: ['Python Developer', 'Full Stack Engineer'],
  applyMode: 'both',
  browserMode: 'own',
  applicationLimit: 10,
  verified: true,
  resumeChunks: {
    summary: 'Software engineer building automation agents and full-stack Python/TypeScript systems.',
    projects: 'Cosmic Apply: Autonomous job application agent with local LLM and Playwright/WebView automation.',
  },
};

let passed = 0;
function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve(fn()).then(() => {
    passed++;
  });
}

async function run() {
  await check('buildChatGptBatchPrompt embeds resume, GitHub, and 2-tier ASK_USER rules', () => {
    const questions: ChatGptQuestionItem[] = [
      { key: 'f1', label: 'Describe a Python project you built', widgetType: 'textarea', required: true },
      { key: 'f2', label: 'Date of Birth', widgetType: 'date', required: true },
      { key: 'f3', label: 'Are you comfortable working in Python?', widgetType: 'select', options: ['Yes', 'No'] },
    ];
    const prompt = buildChatGptBatchPrompt(samplePersona, questions, {
      jobTitle: 'Python Developer',
      companyName: 'Acme Labs',
    });
    assert.ok(prompt.includes('https://github.com/saiprasadchary-hub'));
    assert.ok(prompt.includes('ASK_USER'));
    assert.ok(prompt.includes('Q1: Describe a Python project you built'));
    assert.ok(prompt.includes('Choose ONE exact option from: Yes | No'));
    assert.ok(prompt.includes('Acme Labs'));
  });

  await check('parseChatGptBatchResponse parses fenced JSON, maps ASK_USER, and matches options', () => {
    const questions: ChatGptQuestionItem[] = [
      { key: 'f1', label: 'Describe a Python project you built' },
      { key: 'f2', label: 'Date of Birth' },
      { key: 'f3', label: 'Are you comfortable working in Python?', options: ['Yes', 'No'] },
    ];
    const raw = [
      '```json',
      '{',
      '  "Q1": "Built Cosmic Apply, an automated application agent using Python and TypeScript.",',
      '  "Q2": "ASK_USER",',
      '  "Q3": "yes"',
      '}',
      '```',
    ].join('\n');

    const map = parseChatGptBatchResponse(raw, questions);
    assert.equal(map.get('f1')?.askUser, false);
    assert.ok(map.get('f1')?.answer.includes('Cosmic Apply'));
    assert.equal(map.get('f2')?.askUser, true);
    assert.equal(map.get('f2')?.answer, '');
    assert.equal(map.get('f3')?.answer, 'Yes');
  });

  await check('isSensitivePersonalQuestion catches DOB, Passport, PAN, Aadhaar, SSN', () => {
    assert.equal(isSensitivePersonalQuestion('Date of Birth'), true);
    assert.equal(isSensitivePersonalQuestion('PAN Card Number'), true);
    assert.equal(isSensitivePersonalQuestion('Describe your Python backend experience'), false);
  });

  await check('resolveBatchViaChatGpt handles mock Temporary Chat executor cleanly', async () => {
    let loadedUrl = '';
    let submitted = false;
    registerChatGptExecutor({
      loadTemporaryChat: async (url) => {
        loadedUrl = url;
      },
      executeJavaScript: async <T>(code: string): Promise<T> => {
        if (code.includes('#prompt-textarea') && code.includes('needs_login')) {
          return { state: 'ready' } as T;
        }
        if (code.includes('existingAssistantCount')) {
          submitted = true;
          return { ok: true, prevAssistantCount: 0 } as T;
        }
        return {
          state: 'done',
          text: '{"Q1":"Built automated Python workflows and REST APIs.","Q2":"ASK_USER"}',
        } as T;
      },
    });

    try {
      const res = await resolveBatchViaChatGpt(samplePersona, [
        { key: 'q_proj', label: 'Tell us about a technical project' },
        { key: 'q_dob', label: 'Date of Birth' },
      ]);
      assert.equal(loadedUrl, 'https://chatgpt.com/?temporary-chat=true');
      assert.equal(submitted, true);
      assert.equal(res.status, 'success');
      assert.equal(res.answers.get('q_proj')?.answer, 'Built automated Python workflows and REST APIs.');
      assert.equal(res.answers.get('q_dob')?.askUser, true);
    } finally {
      registerChatGptExecutor(null);
    }
  });

  console.log(`ChatGPT Apply bridge tests passed (${passed}/${passed}).`);
}

void run();
