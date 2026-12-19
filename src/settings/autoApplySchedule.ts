import type { PlatformId } from '../agent/ui/AgentControlBar';

export type ScheduleRepeatMode = 'daily' | 'weekdays' | 'once' | 'custom';

export interface AutoApplyScheduleConfig {
  enabled: boolean;
  /** 24-hour "HH:mm" format */
  time: string;
  repeatMode: ScheduleRepeatMode;
  /** Day indices matching JS Date.getDay() (0 = Sunday .. 6 = Saturday) */
  days: number[];
  platform: PlatformId;
  /** Optional custom role; empty falls back to persona.targetRoles[0] */
  role: string;
  lastTriggeredMinuteKey?: string;
}

export interface NativeScheduleStatus {
  nativeAvailable: boolean;
  scheduled?: boolean;
  nextTriggerAt?: number;
  canExactAlarm?: boolean;
  batteryUnrestricted?: boolean;
  notificationsGranted?: boolean;
}

interface BackgroundKeepAliveSchedulePlugin {
  setAutoApplySchedule?: (opts: {
    enabled: boolean;
    hour: number;
    minute: number;
    repeatMode: ScheduleRepeatMode;
    daysMask: number;
    platform: string;
    role: string;
  }) => Promise<{
    scheduled?: boolean;
    nextTriggerAt?: number;
    canExactAlarm?: boolean;
    batteryUnrestricted?: boolean;
    notificationsGranted?: boolean;
  }>;
  getAutoApplyScheduleStatus?: () => Promise<{
    enabled?: boolean;
    nextTriggerAt?: number;
    canExactAlarm?: boolean;
    batteryUnrestricted?: boolean;
    notificationsGranted?: boolean;
  }>;
  requestExactAlarmPermission?: () => Promise<void>;
  requestBackgroundPermission?: () => Promise<void>;
  requestNotificationPermission?: () => Promise<{ granted?: boolean }>;
}

export const AUTO_APPLY_SCHEDULE_KEY = 'zeroapply_auto_apply_schedule_v1';

export const AUTO_APPLY_TIME_PRESETS: Array<{ label: string; value: string }> = [
  { label: '7:00 AM', value: '07:00' },
  { label: '9:00 AM', value: '09:00' },
  { label: '12:30 PM', value: '12:30' },
  { label: '6:00 PM', value: '18:00' },
  { label: '9:00 PM', value: '21:00' },
];

export const SCHEDULE_PLATFORMS: Array<{ id: PlatformId; label: string }> = [
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'naukri', label: 'Naukri' },
  { id: 'unstop', label: 'Unstop' },
  { id: 'indeed', label: 'Indeed' },
  { id: 'glassdoor', label: 'Glassdoor' },
  { id: 'auto', label: 'Auto Detect' },
];

export const DEFAULT_AUTO_APPLY_SCHEDULE: AutoApplyScheduleConfig = {
  enabled: false,
  time: '09:00',
  repeatMode: 'daily',
  days: [1, 2, 3, 4, 5],
  platform: 'linkedin',
  role: '',
};

function getKeepAliveBridge(): BackgroundKeepAliveSchedulePlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as {
    Capacitor?: { Plugins?: { BackgroundKeepAlive?: BackgroundKeepAliveSchedulePlugin } };
  }).Capacitor;
  return cap?.Plugins?.BackgroundKeepAlive ?? null;
}

export function isAndroidNativeScheduleAvailable(): boolean {
  const bridge = getKeepAliveBridge();
  return Boolean(bridge && typeof bridge.setAutoApplySchedule === 'function');
}

export function parseScheduleTime(timeStr: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec((timeStr || '').trim());
  if (!match) return { hour: 9, minute: 0 };
  const hour = Math.max(0, Math.min(23, Number(match[1]) || 0));
  const minute = Math.max(0, Math.min(59, Number(match[2]) || 0));
  return { hour, minute };
}

export function formatTime12h(timeStr: string): { display: string; period: 'AM' | 'PM' } {
  const { hour, minute } = parseScheduleTime(timeStr);
  const period: 'AM' | 'PM' = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return {
    display: `${hour12}:${String(minute).padStart(2, '0')}`,
    period,
  };
}

export function daysArrayToMask(days: number[]): number {
  let mask = 0;
  for (const d of days) {
    if (d >= 0 && d <= 6) {
      mask |= 1 << d;
    }
  }
  return mask || 0b1111111;
}

export function loadAutoApplySchedule(): AutoApplyScheduleConfig {
  try {
    const raw = localStorage.getItem(AUTO_APPLY_SCHEDULE_KEY);
    if (!raw) return { ...DEFAULT_AUTO_APPLY_SCHEDULE };
    const parsed = JSON.parse(raw) as Partial<AutoApplyScheduleConfig>;
    const repeatMode: ScheduleRepeatMode =
      parsed.repeatMode === 'daily' ||
      parsed.repeatMode === 'weekdays' ||
      parsed.repeatMode === 'once' ||
      parsed.repeatMode === 'custom'
        ? parsed.repeatMode
        : 'daily';
    const days =
      Array.isArray(parsed.days) && parsed.days.length > 0
        ? parsed.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        : [...DEFAULT_AUTO_APPLY_SCHEDULE.days];
    return {
      enabled: Boolean(parsed.enabled),
      time: typeof parsed.time === 'string' && /^\d{1,2}:\d{2}$/.test(parsed.time) ? parsed.time : '09:00',
      repeatMode,
      days: days.length > 0 ? days : [1, 2, 3, 4, 5],
      platform: parsed.platform || 'linkedin',
      role: typeof parsed.role === 'string' ? parsed.role : '',
      lastTriggeredMinuteKey: typeof parsed.lastTriggeredMinuteKey === 'string' ? parsed.lastTriggeredMinuteKey : undefined,
    };
  } catch {
    return { ...DEFAULT_AUTO_APPLY_SCHEDULE };
  }
}

export function saveAutoApplySchedule(config: AutoApplyScheduleConfig): AutoApplyScheduleConfig {
  try {
    localStorage.setItem(AUTO_APPLY_SCHEDULE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zeroapply_schedule_updated', { detail: config }));
  }
  return config;
}

export function computeNextRunTimestamp(config: AutoApplyScheduleConfig, nowMs = Date.now()): number | null {
  if (!config.enabled) return null;
  const { hour, minute } = parseScheduleTime(config.time);
  const candidate = new Date(nowMs);
  candidate.setSeconds(0, 0);
  candidate.setHours(hour, minute, 0, 0);

  if (candidate.getTime() <= nowMs + 2_000) {
    candidate.setDate(candidate.getDate() + 1);
  }

  if (config.repeatMode === 'daily' || config.repeatMode === 'once') {
    return candidate.getTime();
  }

  const allowedDays =
    config.repeatMode === 'weekdays'
      ? new Set([1, 2, 3, 4, 5])
      : new Set(config.days.length > 0 ? config.days : [0, 1, 2, 3, 4, 5, 6]);

  for (let i = 0; i < 8; i++) {
    if (allowedDays.has(candidate.getDay())) {
      return candidate.getTime();
    }
    candidate.setDate(candidate.getDate() + 1);
  }
  return candidate.getTime();
}

export function formatScheduleNextSummary(nextMs: number | null, nowMs = Date.now()): string {
  if (!nextMs || nextMs <= nowMs) return 'Off';
  const target = new Date(nextMs);
  const now = new Date(nowMs);
  const diffMins = Math.max(1, Math.round((nextMs - nowMs) / 60_000));

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const dayDiff = Math.round((targetStart - todayStart) / 86_400_000);

  const timeText = target.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dayText =
    dayDiff === 0
      ? 'Today'
      : dayDiff === 1
      ? 'Tomorrow'
      : target.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

  const hours = Math.floor(diffMins / 60);
  const mins = diffMins % 60;
  const countdown =
    hours >= 24
      ? `in ${Math.floor(hours / 24)}d ${hours % 24}h`
      : hours > 0
      ? mins > 0
        ? `in ${hours}h ${mins}m`
        : `in ${hours}h`
      : `in ${mins}m`;

  return `${dayText} at ${timeText} (${countdown})`;
}

export function getMinuteKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}-${d.getHours()}:${d.getMinutes()}`;
}

/**
 * Checks whether a saved schedule matches the current local wall-clock minute
 * (used as foreground timer fallback alongside Android's AlarmManager).
 */
export function isScheduleDueInCurrentMinute(
  config: AutoApplyScheduleConfig,
  nowMs = Date.now()
): boolean {
  if (!config.enabled) return false;
  const now = new Date(nowMs);
  const { hour, minute } = parseScheduleTime(config.time);
  if (now.getHours() !== hour || now.getMinutes() !== minute) return false;

  if (config.repeatMode === 'weekdays') {
    const day = now.getDay();
    if (day === 0 || day === 6) return false;
  } else if (config.repeatMode === 'custom') {
    const allowed = config.days.length > 0 ? config.days : [0, 1, 2, 3, 4, 5, 6];
    if (!allowed.includes(now.getDay())) return false;
  }

  return config.lastTriggeredMinuteKey !== getMinuteKey(nowMs);
}

export async function syncAutoApplyScheduleWithNative(
  config: AutoApplyScheduleConfig,
  fallbackRole = ''
): Promise<NativeScheduleStatus> {
  saveAutoApplySchedule(config);
  const bridge = getKeepAliveBridge();
  if (!bridge || typeof bridge.setAutoApplySchedule !== 'function') {
    return { nativeAvailable: false };
  }
  const { hour, minute } = parseScheduleTime(config.time);
  const effectiveRole = (config.role || fallbackRole || '').trim();
  try {
    const res = await bridge.setAutoApplySchedule({
      enabled: config.enabled,
      hour,
      minute,
      repeatMode: config.repeatMode,
      daysMask: daysArrayToMask(config.days),
      platform: config.platform || 'linkedin',
      role: effectiveRole,
    });
    return {
      nativeAvailable: true,
      ...res,
    };
  } catch {
    return { nativeAvailable: true, scheduled: false };
  }
}

export async function fetchNativeScheduleStatus(): Promise<NativeScheduleStatus> {
  const bridge = getKeepAliveBridge();
  if (!bridge || typeof bridge.getAutoApplyScheduleStatus !== 'function') {
    return { nativeAvailable: false };
  }
  try {
    const res = await bridge.getAutoApplyScheduleStatus();
    return { nativeAvailable: true, ...res };
  } catch {
    return { nativeAvailable: true };
  }
}

export async function requestExactAlarmPermissionNative(): Promise<void> {
  await getKeepAliveBridge()?.requestExactAlarmPermission?.().catch(() => {});
}

export async function requestBackgroundPermissionNative(): Promise<void> {
  await getKeepAliveBridge()?.requestBackgroundPermission?.().catch(() => {});
}

export async function requestNotificationPermissionNative(): Promise<void> {
  await getKeepAliveBridge()?.requestNotificationPermission?.().catch(() => {});
}
