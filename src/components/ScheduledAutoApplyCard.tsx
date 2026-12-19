import React, { useEffect, useMemo, useState } from 'react';
import {
  AlarmClock,
  BatteryCharging,
  Bell,
  CheckCircle2,
  Clock,
  Globe,
  Briefcase,
  AlertTriangle,
} from 'lucide-react';
import type { PersonaData } from '../types';
import type { PlatformId } from '../agent/ui/AgentControlBar';
import {
  AUTO_APPLY_TIME_PRESETS,
  SCHEDULE_PLATFORMS,
  computeNextRunTimestamp,
  fetchNativeScheduleStatus,
  formatScheduleNextSummary,
  formatTime12h,
  loadAutoApplySchedule,
  requestBackgroundPermissionNative,
  requestExactAlarmPermissionNative,
  requestNotificationPermissionNative,
  syncAutoApplyScheduleWithNative,
  type AutoApplyScheduleConfig,
  type NativeScheduleStatus,
  type ScheduleRepeatMode,
} from '../settings/autoApplySchedule';

interface ScheduledAutoApplyCardProps {
  persona: PersonaData;
  onSaveToast?: (msg: string) => void;
  variant?: 'mobile' | 'desktop';
}

const DAY_CHIPS: Array<{ day: number; short: string; label: string }> = [
  { day: 0, short: 'S', label: 'Sunday' },
  { day: 1, short: 'M', label: 'Monday' },
  { day: 2, short: 'T', label: 'Tuesday' },
  { day: 3, short: 'W', label: 'Wednesday' },
  { day: 4, short: 'T', label: 'Thursday' },
  { day: 5, short: 'F', label: 'Friday' },
  { day: 6, short: 'S', label: 'Saturday' },
];

const REPEAT_OPTIONS: Array<{ id: ScheduleRepeatMode; label: string }> = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekdays', label: 'Weekdays' },
  { id: 'once', label: 'Once' },
  { id: 'custom', label: 'Custom' },
];

export const ScheduledAutoApplyCard: React.FC<ScheduledAutoApplyCardProps> = ({
  persona,
  onSaveToast,
  variant = 'mobile',
}) => {
  const [schedule, setSchedule] = useState<AutoApplyScheduleConfig>(() => loadAutoApplySchedule());
  const [nativeStatus, setNativeStatus] = useState<NativeScheduleStatus>({ nativeAvailable: false });
  const [clockTick, setClockTick] = useState(() => Date.now());

  const fallbackRole = persona.targetRoles?.[0] || 'Software Engineer';
  const effectiveRole = (schedule.role || fallbackRole).trim();

  useEffect(() => {
    void fetchNativeScheduleStatus().then(setNativeStatus);

    const onUpdated = () => {
      setSchedule(loadAutoApplySchedule());
      void fetchNativeScheduleStatus().then(setNativeStatus);
    };
    const onResume = () => {
      setClockTick(Date.now());
      void fetchNativeScheduleStatus().then(setNativeStatus);
    };
    const timer = window.setInterval(() => setClockTick(Date.now()), 30_000);

    window.addEventListener('zeroapply_schedule_updated', onUpdated);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('zeroapply_schedule_updated', onUpdated);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, []);

  const nextRunMs = useMemo(() => {
    if (nativeStatus.nativeAvailable && schedule.enabled && nativeStatus.nextTriggerAt && nativeStatus.nextTriggerAt > clockTick) {
      return nativeStatus.nextTriggerAt;
    }
    return computeNextRunTimestamp(schedule, clockTick);
  }, [schedule, nativeStatus, clockTick]);

  const nextSummary = useMemo(
    () => formatScheduleNextSummary(nextRunMs, clockTick),
    [nextRunMs, clockTick]
  );

  const { display: timeDisplay, period } = formatTime12h(schedule.time);

  const commitSchedule = async (next: AutoApplyScheduleConfig, toastText?: string) => {
    setSchedule(next);
    const status = await syncAutoApplyScheduleWithNative(next, fallbackRole);
    setNativeStatus(status);
    if (toastText) {
      onSaveToast?.(toastText);
    }
  };

  const handleToggleEnabled = () => {
    const enabling = !schedule.enabled;
    const next: AutoApplyScheduleConfig = { ...schedule, enabled: enabling };
    const { display, period: ampm } = formatTime12h(next.time);
    void commitSchedule(
      next,
      enabling
        ? `Auto-Apply alarm set for ${display} ${ampm}`
        : 'Scheduled Auto-Apply turned off'
    );
  };

  const handleToggleDay = (dayIdx: number) => {
    const exists = schedule.days.includes(dayIdx);
    const nextDays = exists
      ? schedule.days.filter((d) => d !== dayIdx)
      : [...schedule.days, dayIdx].sort((a, b) => a - b);
    if (nextDays.length === 0) {
      onSaveToast?.('Pick at least one day');
      return;
    }
    void commitSchedule({ ...schedule, repeatMode: 'custom', days: nextDays });
  };

  const isMobile = variant === 'mobile';
  const cardClass = isMobile
    ? 'liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3.5'
    : 'rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs space-y-4';

  const inputClass = isMobile
    ? 'liquid-glass-input rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-900 dark:text-white'
    : 'rounded-xl border border-zinc-200 bg-zinc-50/80 px-3 py-2 text-xs font-semibold text-zinc-900 focus:outline-none focus:border-zinc-900';

  return (
    <section data-glass={isMobile ? true : undefined} className={cardClass}>
      {/* Header + Master Switch */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              schedule.enabled
                ? 'bg-[#0F172A] text-white dark:bg-white dark:text-slate-950 shadow-sm'
                : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300'
            }`}
          >
            <AlarmClock size={17} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-[#09090B] dark:text-white">
                Scheduled Auto-Apply
              </h2>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  schedule.enabled
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400'
                }`}
              >
                {schedule.enabled ? 'Active' : 'Off'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
              Starts Auto-Apply automatically at your chosen time like an alarm
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={schedule.enabled}
          aria-label="Enable Scheduled Auto-Apply"
          onClick={handleToggleEnabled}
          className={`relative w-12 h-6.5 rounded-full transition-colors duration-150 shrink-0 cursor-pointer ${
            schedule.enabled ? 'bg-[#0F172A] dark:bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
          }`}
        >
          <span
            className={`absolute top-0.5 w-5.5 h-5.5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
              schedule.enabled ? 'left-[24px]' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      {/* Live Next-Run Summary Banner */}
      {schedule.enabled && (
        <div className="rounded-xl bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-700/40 px-3 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200 truncate">
              Next: {nextSummary}
            </span>
          </div>
          <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0 truncate max-w-[130px]">
            {SCHEDULE_PLATFORMS.find((p) => p.id === schedule.platform)?.label || 'LinkedIn'} • {effectiveRole}
          </span>
        </div>
      )}

      {/* Time Picker Hero + Quick Presets */}
      <div className="rounded-2xl bg-white/75 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/10 p-3.5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-black tracking-tight tabular-nums text-slate-900 dark:text-white">
              {timeDisplay}
            </span>
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {period}
            </span>
          </div>

          <label className="flex items-center gap-1.5 cursor-pointer">
            <Clock size={13} className="text-slate-500 dark:text-slate-400" />
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Change
            </span>
            <input
              type="time"
              aria-label="Scheduled Auto-Apply time"
              value={schedule.time}
              onChange={(e) => {
                const nextTime = e.target.value || '09:00';
                const next: AutoApplyScheduleConfig = {
                  ...schedule,
                  time: nextTime,
                  enabled: true,
                };
                const { display, period: ampm } = formatTime12h(nextTime);
                void commitSchedule(next, `Alarm updated to ${display} ${ampm}`);
              }}
              className={`${inputClass} py-1.5 px-2 tabular-nums`}
            />
          </label>
        </div>

        {/* 1-tap Preset Pills */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {AUTO_APPLY_TIME_PRESETS.map((preset) => {
            const active = schedule.time === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                onClick={() => {
                  void commitSchedule(
                    { ...schedule, time: preset.value, enabled: true },
                    `Alarm set for ${preset.label}`
                  );
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer active:scale-95 ${
                  active
                    ? 'bg-[#0F172A] text-white dark:bg-white dark:text-slate-950 shadow-2xs'
                    : 'bg-slate-100/90 text-slate-700 hover:bg-slate-200/80 dark:bg-white/10 dark:text-slate-200'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Repeat Frequency Pills */}
      <div className="flex flex-col gap-2">
        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          Repeat Schedule
        </span>
        <div className="grid grid-cols-4 gap-1.5">
          {REPEAT_OPTIONS.map((opt) => {
            const active = schedule.repeatMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  void commitSchedule({ ...schedule, repeatMode: opt.id });
                }}
                className={`py-2 rounded-xl text-[11px] font-bold border transition-all cursor-pointer active:scale-95 ${
                  active
                    ? 'bg-[#0F172A] text-white border-[#0F172A] dark:bg-white dark:text-slate-950 dark:border-white'
                    : 'bg-white/75 text-slate-700 border-slate-200/90 dark:bg-white/5 dark:text-slate-300 dark:border-white/10'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {schedule.repeatMode === 'custom' && (
          <div className="flex items-center justify-between gap-1 pt-1">
            {DAY_CHIPS.map((d) => {
              const selected = schedule.days.includes(d.day);
              return (
                <button
                  key={d.day}
                  type="button"
                  aria-label={d.label}
                  aria-pressed={selected}
                  onClick={() => handleToggleDay(d.day)}
                  className={`w-8 h-8 rounded-full text-[11px] font-extrabold transition-all cursor-pointer active:scale-90 ${
                    selected
                      ? 'bg-[#0F172A] text-white dark:bg-white dark:text-slate-950 shadow-2xs'
                      : 'bg-slate-100 text-slate-500 border border-slate-200 dark:bg-white/10 dark:text-slate-400 dark:border-white/10'
                  }`}
                >
                  {d.short}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Platform & Job Role */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
            <Globe size={12} />
            <span>Platform</span>
          </span>
          <select
            aria-label="Scheduled platform"
            value={schedule.platform}
            onChange={(e) => {
              void commitSchedule({ ...schedule, platform: e.target.value as PlatformId });
            }}
            className={inputClass}
          >
            {SCHEDULE_PLATFORMS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
            <Briefcase size={12} />
            <span>Job Role</span>
          </span>
          <input
            type="text"
            aria-label="Scheduled job role"
            placeholder={fallbackRole}
            value={schedule.role}
            onChange={(e) => {
              void commitSchedule({ ...schedule, role: e.target.value });
            }}
            className={inputClass}
          />
        </label>
      </div>

      {/* Android Native Readiness Checklist */}
      {nativeStatus.nativeAvailable && schedule.enabled && (
        <div className="rounded-xl bg-slate-100/80 dark:bg-white/5 border border-slate-200/80 dark:border-white/10 p-2.5 flex flex-col gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Alarm Reliability
          </span>
          <div className="flex flex-wrap gap-1.5">
            {nativeStatus.canExactAlarm ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[10.5px] font-bold">
                <CheckCircle2 size={12} /> Exact Alarm Ready
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void requestExactAlarmPermissionNative()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10.5px] font-bold cursor-pointer"
              >
                <AlertTriangle size={12} /> Allow Exact Alarm
              </button>
            )}

            {nativeStatus.batteryUnrestricted ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[10.5px] font-bold">
                <BatteryCharging size={12} /> Battery Unrestricted
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void requestBackgroundPermissionNative()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10.5px] font-bold cursor-pointer"
              >
                <BatteryCharging size={12} /> Allow Background Run
              </button>
            )}

            {nativeStatus.notificationsGranted ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[10.5px] font-bold">
                <Bell size={12} /> Alerts On
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void requestNotificationPermissionNative()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10.5px] font-bold cursor-pointer"
              >
                <Bell size={12} /> Enable Alerts
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
