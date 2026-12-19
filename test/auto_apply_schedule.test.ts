import assert from 'node:assert/strict';
import {
  computeNextRunTimestamp,
  daysArrayToMask,
  formatTime12h,
  getMinuteKey,
  isScheduleDueInCurrentMinute,
  parseScheduleTime,
  type AutoApplyScheduleConfig,
} from '../src/settings/autoApplySchedule';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
}

check('parseScheduleTime & formatTime12h handle AM/PM and midnight/noon cleanly', () => {
  assert.deepEqual(parseScheduleTime('09:05'), { hour: 9, minute: 5 });
  assert.deepEqual(parseScheduleTime('00:00'), { hour: 0, minute: 0 });
  assert.deepEqual(formatTime12h('00:05'), { display: '12:05', period: 'AM' });
  assert.deepEqual(formatTime12h('12:30'), { display: '12:30', period: 'PM' });
  assert.deepEqual(formatTime12h('18:45'), { display: '6:45', period: 'PM' });
});

check('daysArrayToMask converts JS day indices into 7-bit mask', () => {
  assert.equal(daysArrayToMask([1, 2, 3, 4, 5]), 0b0111110);
  assert.equal(daysArrayToMask([0, 6]), 0b1000001);
});

check('computeNextRunTimestamp returns null when disabled and rolls forward when time passed', () => {
  const disabled: AutoApplyScheduleConfig = {
    enabled: false,
    time: '09:00',
    repeatMode: 'daily',
    days: [1, 2, 3, 4, 5],
    platform: 'linkedin',
    role: 'Python Developer',
  };
  assert.equal(computeNextRunTimestamp(disabled, Date.now()), null);

  // Friday 2026-12-18 10:00 local -> 09:00 daily rolls to Saturday 2026-12-19 09:00
  const fri10am = new Date(2026, 11, 18, 10, 0, 0, 0).getTime();
  const nextDaily = computeNextRunTimestamp({ ...disabled, enabled: true }, fri10am);
  assert.ok(nextDaily);
  const nextDate = new Date(nextDaily);
  assert.equal(nextDate.getDate(), 19);
  assert.equal(nextDate.getHours(), 9);
  assert.equal(nextDate.getMinutes(), 0);
});

check('computeNextRunTimestamp skips weekends for weekdays mode', () => {
  const fri10am = new Date(2026, 11, 18, 10, 0, 0, 0).getTime();
  const nextWeekday = computeNextRunTimestamp(
    {
      enabled: true,
      time: '09:00',
      repeatMode: 'weekdays',
      days: [1, 2, 3, 4, 5],
      platform: 'linkedin',
      role: '',
    },
    fri10am
  );
  assert.ok(nextWeekday);
  const d = new Date(nextWeekday);
  // Monday Dec 21, 2026
  assert.equal(d.getDay(), 1);
  assert.equal(d.getDate(), 21);
});

check('isScheduleDueInCurrentMinute matches exact minute and blocks duplicate triggers', () => {
  const mon9am = new Date(2026, 11, 21, 9, 0, 15, 0).getTime();
  const sun9am = new Date(2026, 11, 20, 9, 0, 15, 0).getTime();
  const cfg: AutoApplyScheduleConfig = {
    enabled: true,
    time: '09:00',
    repeatMode: 'weekdays',
    days: [1, 2, 3, 4, 5],
    platform: 'linkedin',
    role: 'Python Developer',
  };

  assert.equal(isScheduleDueInCurrentMinute(cfg, mon9am), true);
  assert.equal(isScheduleDueInCurrentMinute(cfg, sun9am), false);
  assert.equal(
    isScheduleDueInCurrentMinute({ ...cfg, lastTriggeredMinuteKey: getMinuteKey(mon9am) }, mon9am),
    false
  );
});

console.log(`Auto-apply schedule tests passed (${passed}/${passed}).`);
