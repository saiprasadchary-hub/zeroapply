import assert from 'node:assert/strict';

const mockStorage = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  length: 0,
  key: () => null,
  getItem: (key: string) => mockStorage.get(key) || null,
  setItem: (key: string, value: string) => { mockStorage.set(key, value); },
  removeItem: (key: string) => { mockStorage.delete(key); },
  clear: () => { mockStorage.clear(); },
};

import { AutoApplyEngine } from '../src/agent/autoApply/autoApplyEngine';
import { stealthEngine } from '../src/agent/stealth/stealthEngine';
import { orchestrator } from '../src/agent/workflow/orchestrator';
import { dailyQuotaManager } from '../src/agent/stealth/dailyQuotaManager';
import type { PersonaData } from '../src/types';

const origDelay = stealthEngine.getHumanInterApplicationDelay.bind(stealthEngine);
const origRun = orchestrator.runApplication.bind(orchestrator);
const origCanApply = dailyQuotaManager.canApply.bind(dailyQuotaManager);

stealthEngine.getHumanInterApplicationDelay = () => 1;
dailyQuotaManager.canApply = () => true;

const attemptCounts = new Map<string, number>();
const submittedJobs: string[] = [];

orchestrator.runApplication = async (_wv, _p, opts) => {
  const title = opts?.jobTitle || 'unknown';
  attemptCounts.set(title, (attemptCounts.get(title) || 0) + 1);
  if (title === 'Job Posting #1') {
    return { outcome: 'skipped', stepsExecuted: 1, fieldsFilled: 2, recoveryCount: 0, error: 'Missing required answer' };
  }
  submittedJobs.push(title);
  return { outcome: 'submitted', stepsExecuted: 2, fieldsFilled: 4, recoveryCount: 0 };
};

let currentCardIndex = 0;
const mockWebview = {
  executeJavaScript: async <T>(script: string): Promise<T> => {
    if (script.includes('attention required') || script.includes('you have been blocked')) {
      return false as T;
    }
    if (script.includes("readyState === 'complete'")) {
      return { isComplete: true, hasLoaders: false, hasRequired: true, elementCount: 150 } as T;
    }
    if (script.includes('jobs-search-results__list-item') && script.includes('.map(')) {
      return Array.from({ length: 6 }, (_, i) => ({
        index: i,
        title: `Job Posting #${i + 1}`,
        company: `Acme Corp ${i + 1}`,
        isApplied: false,
      })) as T;
    }
    if (script.includes('cards[') && script.includes('.click()')) {
      const m = script.match(/cards\[(\d+)\]/);
      if (m) currentCardIndex = Number(m[1]);
      return true as T;
    }
    if (script.includes('jobs-apply-button') && script.includes('easy_apply_triggered')) {
      return { status: 'easy_apply_triggered' } as T;
    }
    if (script.includes('successUrlKeywords') || script.includes('SUBMITTED') || script.includes('SUBMISSION_EVIDENCE') || script.includes('application-submitted')) {
      return false as T;
    }
    return true as T;
  },
};

const persona = {
  fullName: 'Alex Vance',
  email: 'alex.vance@example.com',
  phone: '5559876543',
  location: 'Austin, TX',
  experienceYears: 3,
  minSalary: 12,
  techStack: ['TypeScript'],
  targetRoles: ['Software Engineer'],
  applicationLimit: 3,
} as unknown as PersonaData;

try {
  const engine = new AutoApplyEngine();
  await engine.startBatchApply(mockWebview, persona, 'LinkedIn', true, undefined, undefined, { stepDelayMs: 0 });
  assert.equal(attemptCounts.get('Job Posting #1'), 3, 'Failed job must be retried 3 times');
  assert.deepEqual(submittedJobs, ['Job Posting #2', 'Job Posting #3', 'Job Posting #4'], 'AutoApply must skip failed job and submit next 3 jobs');
  assert.equal(currentCardIndex >= 3, true);
  console.log('AutoApply 3-retry-then-skip batch test passed');
} finally {
  stealthEngine.getHumanInterApplicationDelay = origDelay;
  orchestrator.runApplication = origRun;
  dailyQuotaManager.canApply = origCanApply;
}
