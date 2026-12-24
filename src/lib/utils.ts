import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import dayjs from 'dayjs';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDateShort(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const d = dayjs(dateStr);
  return d.isValid() ? d.format('DD MMM YYYY') : dateStr;
}

export function formatMonthLabel(monthKey: string): string {
  const d = dayjs(`${monthKey}-01`);
  return d.isValid() ? d.format('MMMM YYYY') : monthKey;
}

export function getPayCycleKeyForDate(dateStr: string): string {
  const d = dayjs(dateStr);
  if (!d.isValid()) return dateStr.slice(0, 7);
  return d.date() >= 26 ? d.add(1, 'month').format('YYYY-MM') : d.format('YYYY-MM');
}

export function getPayCycleRange(monthKey: string): { startDate: string; endDate: string } {
  const anchor = dayjs(`${monthKey}-01`);
  const prevMonth = anchor.subtract(1, 'month');
  return {
    startDate: `${prevMonth.format('YYYY-MM')}-26`,
    endDate: `${anchor.format('YYYY-MM')}-25`,
  };
}

export function formatPayCycleRange(monthKey: string): string {
  const { startDate, endDate } = getPayCycleRange(monthKey);
  return `${formatDateShort(startDate)} – ${formatDateShort(endDate)}`;
}

export function formatDayName(dateStr: string): string {
  const d = dayjs(dateStr);
  return d.isValid() ? d.format('dddd') : '';
}

export function formatTimeDisplay(timeStr: string | null | undefined): string {
  if (!timeStr) return '—';
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return timeStr;
  const h24 = Number(match[1]);
  const m = match[2];
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${m} ${period}`;
}

export function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/**
 * Semantic day classification text colors (unboxed, clean typography; paired with explicit label).
 */
export function getClassificationColorClass(classification: string): string {
  switch (classification) {
    case 'Present':
    case 'Present with Grace':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'EL':
      return 'text-blue-700 dark:text-blue-400';
    case 'CL':
      return 'text-amber-700 dark:text-amber-400';
    case 'Full-Day Leave':
      return 'text-blue-700 dark:text-blue-400';
    case 'LOP':
      return 'text-rose-700 dark:text-rose-400';
    case 'Half-Day Present':
    case 'Half-Day Absent':
    case 'Late Arrival':
      return 'text-orange-700 dark:text-orange-400';
    case 'OD':
      return 'text-violet-700 dark:text-violet-400';
    case 'Comp-Off':
    case 'Comp-Off Worked':
      return 'text-teal-700 dark:text-teal-400';
    case 'Holiday':
    case 'Weekly Off':
      return 'text-slate-500 dark:text-slate-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}

/**
 * Subtle calendar cell tint matching the prompt's 8-color calendar specification:
 * Green: Present | Blue: EL | Yellow: CL | Red: LOP | Orange: Half-Day | Purple: OD | Grey: Holiday / Weekly Off | Teal: Comp-Off
 */
export function getCalendarDayTone(tone: string): string {
  switch (tone) {
    case 'present':
      return 'bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border-emerald-200/80 dark:border-emerald-800/60';
    case 'el':
      return 'bg-blue-50/90 dark:bg-blue-950/45 text-blue-900 dark:text-blue-200 border-blue-200/80 dark:border-blue-800/60';
    case 'cl':
      return 'bg-amber-50/90 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border-amber-200/80 dark:border-amber-800/60';
    case 'lop':
      return 'bg-rose-50/90 dark:bg-rose-950/45 text-rose-900 dark:text-rose-200 border-rose-200/80 dark:border-rose-800/60';
    case 'halfday':
      return 'bg-orange-50/90 dark:bg-orange-950/45 text-orange-900 dark:text-orange-200 border-orange-200/80 dark:border-orange-800/60';
    case 'od':
      return 'bg-violet-50/90 dark:bg-violet-950/45 text-violet-900 dark:text-violet-200 border-violet-200/80 dark:border-violet-800/60';
    case 'holiday':
      return 'bg-slate-100/90 dark:bg-slate-800/55 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/70';
    case 'compoff':
      return 'bg-teal-50/90 dark:bg-teal-950/45 text-teal-900 dark:text-teal-200 border-teal-200/80 dark:border-teal-800/60';
    default:
      return 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200/70 dark:border-slate-800';
  }
}

export function getCycleDisplay(start: string, end: string): string {
  return `${formatDateShort(start)} – ${formatDateShort(end)}`;
}

export function getCountdownToTime(targetHHmm: string, now: Date): {
  isOpen: boolean;
  label: string;
} {
  const [h, m] = targetHHmm.split(':').map(Number);
  const target = new Date(now);
  target.setHours(h, m, 0, 0);
  const diffMs = target.getTime() - now.getTime();
  if (diffMs <= 0) {
    return { isOpen: true, label: 'Evening window open' };
  }
  const totalSec = Math.floor(diffMs / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return {
    isOpen: false,
    label: `${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s remaining`,
  };
}

export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const EARTH_RADIUS_METERS = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(EARTH_RADIUS_METERS * c);
}

export function formatDistanceMeters(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return '—';
  if (meters >= 1000) return `${(meters / 1000).toFixed(meters >= 10000 ? 1 : 2)}km`;
  return `${Math.round(meters)}m`;
}

