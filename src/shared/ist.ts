/**
 * IST (Asia/Kolkata, UTC+05:30) timezone helpers.
 * All attendance, permission windows (08:15–15:25), 11:59 PM EOD reconciliation,
 * and leave revocation deadlines must be evaluated in Asia/Kolkata.
 */

export const IST_TIMEZONE = 'Asia/Kolkata';

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function getIstDateStr(date: Date = new Date()): string {
  const parts = dateFormatter.formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function getIstTimeHHmm(date: Date = new Date()): string {
  const parts = timeFormatter.formatToParts(date);
  const rawH = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const h = rawH === '24' ? '00' : rawH;
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${h}:${m}`;
}

export function getIstDateTimeLabel(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return String(date);
  return `${dateTimeFormatter.format(d)} IST`;
}

export function getIstIsoString(date: Date = new Date()): string {
  const dateStr = getIstDateStr(date);
  const parts = dateTimeFormatter.formatToParts(date);
  const rawH = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const h = rawH === '24' ? '00' : rawH;
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const s = parts.find((p) => p.type === 'second')?.value ?? '00';
  return `${dateStr}T${h}:${m}:${s}+05:30`;
}

export function parseHHmmToMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm.trim())) return null;
  const [hStr, mStr] = hhmm.trim().split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function minutesToHHmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getIstMinutesOfDay(date: Date = new Date()): number {
  return parseHHmmToMinutes(getIstTimeHHmm(date)) ?? 0;
}

/**
 * Adds/subtracts calendar days to a YYYY-MM-DD date string safely (UTC calendar math, no TZ drift).
 */
export function addCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Revocation deadline rule:
 * Principal may revoke an approved leave up to 1 calendar day BEFORE the leave start date (IST).
 * On the leave date itself or after the leave date, revocation is disabled.
 */
export function isBeforeRevocationDeadlineIst(
  leaveStartDate: string,
  now: Date = new Date(),
): boolean {
  if (!leaveStartDate || !/^\d{4}-\d{2}-\d{2}$/.test(leaveStartDate)) return false;
  const todayIst = getIstDateStr(now);
  return todayIst < leaveStartDate;
}

export function getRevocationDeadlineDateIst(leaveStartDate: string): string {
  if (!leaveStartDate || !/^\d{4}-\d{2}-\d{2}$/.test(leaveStartDate)) return '';
  return addCalendarDays(leaveStartDate, -1);
}

export function formatMinutesAsHoursMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}
