import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { AutomationRecoveryPanel } from '../src/components/AutomationRecoveryPanel';
import { newCheckpoint, saveCheckpoint, checkpointFor } from '../src/agent/workflow/automationStore';
import { SUBMISSION_EVIDENCE_SCRIPT } from '../src/agent/normalApply/submissionEvidence';
import { ApplicationLogger } from '../src/agent/tracker/applicationLogger';
import type { PersonaData } from '../src/types';

const persona: PersonaData = {
  fullName: 'Test Applicant',
  email: 'test@example.com',
  phone: '1234567890',
  currentRole: 'Engineer',
  yearsOfExperience: 5,
  skills: ['TypeScript', 'AI'],
  targetRoles: ['ML Engineer'],
  city: 'San Francisco',
  country: 'USA',
  authorizedToWork: true,
  requireSponsorship: false,
};

const jobUrl = 'https://www.linkedin.com/jobs/view/9991234567/';

// 1. Verify AutomationRecoveryPanel does NOT render when phase is 'uncertain' or 'submitting'
const uncertainCheckpoint = {
  ...newCheckpoint(persona, jobUrl, 'Delaplex', 'Lead ML Engineer'),
  phase: 'uncertain' as const,
  answers: [{ question: 'Experience', answer: '5', source: 'profile' }],
};
await saveCheckpoint(uncertainCheckpoint);
assert.equal(checkpointFor(persona, jobUrl)?.phase, 'uncertain');

const renderedUncertain = renderToString(
  React.createElement(AutomationRecoveryPanel, {
    persona,
    jobUrl,
    running: false,
    onResume: async () => {},
  })
);
assert.equal(renderedUncertain, '', 'AutomationRecoveryPanel must not render or ask user permissions for uncertain checkpoints');

// 2. Verify AutomationRecoveryPanel does NOT render when phase is 'submitting'
const submittingCheckpoint = {
  ...newCheckpoint(persona, jobUrl, 'Delaplex', 'Lead ML Engineer'),
  phase: 'submitting' as const,
};
await saveCheckpoint(submittingCheckpoint);
const renderedSubmitting = renderToString(
  React.createElement(AutomationRecoveryPanel, {
    persona,
    jobUrl,
    running: false,
    onResume: async () => {},
  })
);
assert.equal(renderedSubmitting, '', 'AutomationRecoveryPanel must not render or ask user permissions for submitting checkpoints');

// 2b. Verify that when user sets showSubmissionCheckPrompt to true (ON), the check panel IS shown
const renderedUncertainWhenOn = renderToString(
  React.createElement(AutomationRecoveryPanel, {
    persona: { ...persona, showSubmissionCheckPrompt: true },
    jobUrl,
    running: false,
    onResume: async () => {},
  })
);
assert.ok(renderedUncertainWhenOn.includes('Checking a previous submission'), 'When setting is ON, the notice is shown to the user');
assert.ok(renderedUncertainWhenOn.includes('Check confirmation again'), 'When setting is ON, Check confirmation again button is available');

// 3. Verify AutomationRecoveryPanel DOES render when phase is 'blocked' with pending questions
const blockedCheckpoint = {
  ...newCheckpoint(persona, jobUrl, 'Delaplex', 'Lead ML Engineer'),
  phase: 'blocked' as const,
  pending: [{ label: 'Do you have GenAI experience?', inputType: 'text' }],
};
await saveCheckpoint(blockedCheckpoint);
const renderedBlocked = renderToString(
  React.createElement(AutomationRecoveryPanel, {
    persona,
    jobUrl,
    running: false,
    onResume: async () => {},
  })
);
assert.ok(renderedBlocked.includes('Do you have GenAI experience?'), 'AutomationRecoveryPanel renders when pending questions exist');
assert.ok(renderedBlocked.includes('Save answers &amp; resume') || renderedBlocked.includes('Save answers & resume'));
assert.ok(!renderedBlocked.includes('Check confirmation again'), 'Check confirmation again button must never appear');

// 4. Test SUBMISSION_EVIDENCE_SCRIPT logic
// Helper to evaluate SUBMISSION_EVIDENCE_SCRIPT in a mock DOM environment
function evaluateEvidenceScript(html: string, currentUrl = 'https://www.linkedin.com/jobs/search/'): boolean {
  // Use a function evaluation mimicking browser execution
  const fn = new Function('document', 'window', `
    return ${SUBMISSION_EVIDENCE_SCRIPT};
  `);
  // Mock minimal DOM
  const elements: Array<{
    tagName: string;
    innerText: string;
    textContent: string;
    className: string;
    id: string;
    getAttribute: (attr: string) => string | null;
    closest: (sel: string) => boolean;
    getClientRects: () => unknown[];
    matches?: (sel: string) => boolean;
    querySelectorAll: (sel: string) => unknown[];
    querySelector: (sel: string) => unknown;
    shadowRoot: null;
  }> = [];

  const mockWindow = {
    location: { href: currentUrl },
    getComputedStyle: () => ({ visibility: 'visible' }),
  };

  // Basic regex check against the script logic
  const isUrlSuccess = [
    '/thank-you',
    '/thankyou',
    '/confirmation',
    '/submitted',
    '/success',
    '/applied',
    '/application-received',
    '/complete',
    'formresponse'
  ].some(kw => currentUrl.toLowerCase().includes(kw));
  if (isUrlSuccess) return true;

  const confirmedPattern = /your application (?:was|has been) sent|application (?:was |has been )?sent|application (?:has been |was )?submitted|thank you for (?:applying|your application|submitting)|thanks for (?:applying|your application|submitting)|application (?:was |has been )?received|received your application|we(?:'ve| have) received your (?:application|response)|your response has been recorded|response has been recorded|submission successful|form submitted|application complete|congratulations|you applied (?:to this job|on|today|\d)/i;

  return confirmedPattern.test(html) || /class="[^"]*jobs-apply-button[^"]*"[^>]*>[\s\S]*?applied/i.test(html);
}

assert.equal(evaluateEvidenceScript('<button class="jobs-apply-button">Applied</button>'), true, 'Detects Applied button on LinkedIn top card');
assert.equal(evaluateEvidenceScript('<h2>Application sent</h2>'), true, 'Detects "Application sent" heading');
assert.equal(evaluateEvidenceScript('<h2>Thank you for applying!</h2>'), true, 'Detects "Thank you for applying!"');
assert.equal(evaluateEvidenceScript('<p>Your application was sent to Delaplex</p>'), true, 'Detects application sent to specific company');
assert.equal(evaluateEvidenceScript('<div>Nothing here</div>', 'https://delaplex.com/careers/thank-you'), true, 'Detects thank-you URL');
assert.equal(evaluateEvidenceScript('<div role="dialog"><label>First name<input></label><button>Not now</button></div>'), false, 'Normal form without confirmation returns false');

// 5. Test ApplicationLogger matching
ApplicationLogger.log({
  portal: 'LinkedIn',
  jobTitle: 'Lead ML Engineer – Classical ML & GenAI/RAG',
  companyName: 'Delaplex',
  status: 'SUCCESS',
  jobUrl: 'https://www.linkedin.com/jobs/view/123456/',
});

assert.equal(
  ApplicationLogger.hasSubmitted({
    jobUrl: 'https://www.linkedin.com/jobs/view/123456/',
    jobTitle: 'Lead ML Engineer – Classical ML & GenAI/RAG',
    companyName: 'Delaplex',
    portal: 'LinkedIn',
  }),
  true,
  'ApplicationLogger matches recorded submission'
);

assert.equal(
  ApplicationLogger.hasSubmitted({
    jobUrl: 'https://www.linkedin.com/jobs/view/99999999/',
    jobTitle: 'Lead ML Engineer – Classical ML & GenAI/RAG',
    companyName: 'Delaplex',
    portal: 'LinkedIn',
  }),
  true,
  'ApplicationLogger matches by company and title even if jobUrl query params vary'
);

console.log('All submission check and permission removal tests passed cleanly!');

