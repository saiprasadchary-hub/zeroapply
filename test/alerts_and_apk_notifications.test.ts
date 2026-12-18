import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { QuestionMemoryBank } from '../src/agent/memory/questionMemoryBank';
import { unansweredQuestionsStore } from '../src/agent/tracker/unansweredQuestionsStore';

test('Saved Q&A edits and deletes cleanly while To Answer vanishes on resolve', () => {
  const bank = QuestionMemoryBank.getInstance();
  bank.clear();

  bank.addOrUpdateEntry('Date of Birth', '1999-05-14', 'user', 1.0);
  assert.equal(bank.lookup('Date of Birth').answer, '1999-05-14');

  // Edit existing saved Q&A
  bank.addOrUpdateEntry('Date of Birth', '1998-04-10', 'user', 1.0);
  assert.equal(bank.lookup('Date of Birth').answer, '1998-04-10');

  // Delete single entry
  assert.equal(bank.deleteEntry('Date of Birth'), true);
  assert.equal(bank.lookup('Date of Birth').hit, false);

  // Answering a pending question resolves & removes it from To Answer
  const item = unansweredQuestionsStore.recordUnanswered({
    question: 'Passport Number',
    companyName: 'Acme',
    jobTitle: 'Backend Engineer',
  });
  assert.ok(item);
  assert.ok(unansweredQuestionsStore.getPending().some((p) => p.id === item.id));
  unansweredQuestionsStore.markResolved(item.id, 'P1234567');
  assert.equal(unansweredQuestionsStore.getPending().some((p) => p.id === item.id), false);
});

test('Alerts UI, no-copy long press, and Android instant/background notification hooks exist', () => {
  const alertsTsx = fs.readFileSync('src/mobile/MobileNotificationsView.tsx', 'utf8');
  const css = fs.readFileSync('src/mobile/mobileGlass.css', 'utf8');
  const mainAct = fs.readFileSync('android/app/src/main/java/com/zeroapply/app/MainActivity.java', 'utf8');
  const helper = fs.readFileSync('android/app/src/main/java/com/zeroapply/app/DownloadNotificationHelper.java', 'utf8');
  const manifest = fs.readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  const jobSvc = fs.readFileSync('android/app/src/main/java/com/zeroapply/app/UpdateCheckJobService.java', 'utf8');

  // Alerts UI: Pull-to-refresh, Applied dropdown with Q&A pairs, Saved Q&A editing
  assert.match(alertsTsx, /onTouchStart=\{handleTouchStart\}/);
  assert.match(alertsTsx, /expandedAppliedId/);
  assert.match(alertsTsx, /matchAppliedQaPairs/);
  assert.match(alertsTsx, /editingKey/);
  assert.match(alertsTsx, /handleUpdateSavedQa/);

  // Long-press floating copy bar suppressed outside inputs/textareas
  assert.match(css, /-webkit-user-select:\s*none/);
  assert.match(css, /-webkit-touch-callout:\s*none/);
  assert.match(mainAct, /EDIT_TEXT_TYPE/);

  // Instant heads-up notifications + permission queue flush + background job
  assert.match(helper, /DEFAULT_ALL/);
  assert.match(helper, /flushPendingAlerts/);
  assert.match(mainAct, /UpdateCheckJobService\.schedule/);
  assert.match(manifest, /UpdateCheckJobService/);
  assert.match(manifest, /RECEIVE_BOOT_COMPLETED/);
  assert.match(jobSvc, /zero-apply\.web\.app\/android-version\.json/);
});
