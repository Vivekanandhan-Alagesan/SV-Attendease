import dayjs from 'dayjs';
import { isLeaveApprovedStatus } from '../shared/workflow.ts';
import type {
  CampusGeofenceConfigDTO,
  HolidayDTO,
  PolicySettingsDTO,
  PunchLocationInput,
} from '../shared/types.ts';

export interface GeofenceEvaluationResult {
  allowed: boolean;
  code?: 'LOCATION_REQUIRED' | 'LOCATION_LOW_ACCURACY' | 'OUTSIDE_CAMPUS';
  message?: string;
  distanceM: number | null;
  locationStatus: 'Verified' | 'Recorded' | null;
}

const EARTH_RADIUS_METERS = 6371000;

/**
 * Compute great-circle distance in meters between two WGS84 coordinates (Haversine formula).
 */
export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(EARTH_RADIUS_METERS * c);
}

/**
 * Server-side authoritative geofence evaluation for a morning/evening punch.
 * Clients cannot supply distance or verification status; only raw lat/lng/accuracy.
 */
export function evaluateGeofence(
  location: PunchLocationInput | null | undefined,
  config: CampusGeofenceConfigDTO,
): GeofenceEvaluationResult {
  const hasCampusCoords =
    config.campusLatitude !== null &&
    config.campusLongitude !== null &&
    Number.isFinite(config.campusLatitude) &&
    Number.isFinite(config.campusLongitude);

  if (!config.geofenceEnabled || !hasCampusCoords) {
    if (location && hasCampusCoords) {
      const distanceM = calculateDistanceMeters(
        location.latitude,
        location.longitude,
        config.campusLatitude!,
        config.campusLongitude!,
      );
      return { allowed: true, distanceM, locationStatus: 'Recorded' };
    }
    return {
      allowed: true,
      distanceM: null,
      locationStatus: location ? 'Recorded' : null,
    };
  }

  if (!location) {
    return {
      allowed: false,
      code: 'LOCATION_REQUIRED',
      message: `Live GPS location is required to punch at ${config.campusName}. Please enable location access and try again.`,
      distanceM: null,
      locationStatus: null,
    };
  }

  const maxAccuracy = config.geofenceMaxAccuracyMeters > 0 ? config.geofenceMaxAccuracyMeters : 150;
  if (location.accuracy > maxAccuracy) {
    return {
      allowed: false,
      code: 'LOCATION_LOW_ACCURACY',
      message: `GPS signal accuracy is ±${Math.round(location.accuracy)}m (must be within ±${maxAccuracy}m). Move to an open area and retry GPS.`,
      distanceM: null,
      locationStatus: null,
    };
  }

  const distanceM = calculateDistanceMeters(
    location.latitude,
    location.longitude,
    config.campusLatitude!,
    config.campusLongitude!,
  );
  const allowedRadius = config.geofenceRadiusMeters > 0 ? config.geofenceRadiusMeters : 200;

  if (distanceM > allowedRadius) {
    return {
      allowed: false,
      code: 'OUTSIDE_CAMPUS',
      message: `Outside campus boundary: you are ${distanceM >= 1000 ? `${(distanceM / 1000).toFixed(2)}km` : `${distanceM}m`} from ${config.campusName} (allowed radius: ${allowedRadius}m).`,
      distanceM,
      locationStatus: null,
    };
  }

  return {
    allowed: true,
    distanceM,
    locationStatus: 'Verified',
  };
}

export interface CycleWindow {
  leaveType: 'EL' | 'CL';
  cycleKey: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  entitlement: number;
}

export interface DayHolidayCheck {
  isHoliday: boolean;
  isWeeklyOff: boolean;
  isExplicitOverride: boolean;
  name: string;
  reason: string;
  category: string;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export const PAY_CYCLE_START_DAY = 26;
export const PAY_CYCLE_END_DAY = 25;

/**
 * Resolve the pay cycle key ('YYYY-MM') for a given 'YYYY-MM-DD' date.
 * Pay cycle runs from the 26th of the previous month to the 25th of the named month.
 * e.g. 2026-11-26 -> '2026-12', 2026-12-25 -> '2026-12', 2026-12-26 -> '2027-01'.
 */
export function getPayCycleKeyForDate(dateStr: string): string {
  const d = dayjs(dateStr);
  if (!d.isValid()) return dateStr.slice(0, 7);
  return d.date() >= PAY_CYCLE_START_DAY
    ? d.add(1, 'month').format('YYYY-MM')
    : d.format('YYYY-MM');
}

/**
 * Return the inclusive startDate and endDate for a pay cycle key ('YYYY-MM').
 * e.g. '2026-12' -> { startDate: '2026-11-26', endDate: '2026-12-25' }.
 */
export function getPayCycleRange(monthKey: string): { startDate: string; endDate: string } {
  const anchor = dayjs(`${monthKey}-01`);
  const prevMonth = anchor.subtract(1, 'month');
  return {
    startDate: `${prevMonth.format('YYYY-MM')}-${pad2(PAY_CYCLE_START_DAY)}`,
    endDate: `${anchor.format('YYYY-MM')}-${pad2(PAY_CYCLE_END_DAY)}`,
  };
}

/**
 * List every YYYY-MM-DD date (inclusive) inside the pay cycle for monthKey.
 */
export function getPayCycleDates(monthKey: string): string[] {
  const { startDate, endDate } = getPayCycleRange(monthKey);
  const dates: string[] = [];
  let cursor = dayjs(startDate);
  const end = dayjs(endDate);
  let safety = 0;
  while ((cursor.isBefore(end) || cursor.isSame(end, 'day')) && safety < 40) {
    dates.push(cursor.format('YYYY-MM-DD'));
    cursor = cursor.add(1, 'day');
    safety++;
  }
  return dates;
}

/**
 * Convert HH:mm string to minutes since midnight.
 */
export function timeToMinutes(timeStr: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) {
    throw new Error(`Invalid time format: ${timeStr}. Expected HH:mm.`);
  }
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) {
    throw new Error(`Invalid time value: ${timeStr}.`);
  }
  return h * 60 + m;
}

export function formatTime12h(timeStr: string | null | undefined): string {
  if (!timeStr) return '—';
  const mins = timeToMinutes(timeStr);
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad2(m)} ${period}`;
}

export function isValidDateStr(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const parsed = dayjs(dateStr);
  return parsed.isValid() && parsed.format('YYYY-MM-DD') === dateStr;
}

/**
 * Return the occurrence index of a weekday within its calendar month (1st, 2nd, 3rd, 4th, 5th).
 */
export function getWeekdayOccurrenceInMonth(dateStr: string): number {
  const d = dayjs(dateStr);
  return Math.floor((d.date() - 1) / 7) + 1;
}

/**
 * Check if a date is a default weekly off based on PolicySettings.
 * Default: Every Sunday + 1st & 3rd Saturday are holidays.
 * 2nd, 4th, 5th Saturdays are working days.
 */
export function getWeeklyOffInfo(dateStr: string, settings: PolicySettingsDTO): { isOff: boolean; label: string } {
  const d = dayjs(dateStr);
  const dow = d.day(); // 0 = Sun, 6 = Sat
  if (dow === 0 && settings.weeklyOffSundays) {
    return { isOff: true, label: 'Sunday Weekly Off' };
  }
  if (dow === 6) {
    const occ = getWeekdayOccurrenceInMonth(dateStr);
    if (occ === 1 && settings.weeklyOffFirstSaturday) return { isOff: true, label: 'First Saturday Off' };
    if (occ === 2 && settings.weeklyOffSecondSaturday) return { isOff: true, label: 'Second Saturday Off' };
    if (occ === 3 && settings.weeklyOffThirdSaturday) return { isOff: true, label: 'Third Saturday Off' };
    if (occ === 4 && settings.weeklyOffFourthSaturday) return { isOff: true, label: 'Fourth Saturday Off' };
    if (occ === 5 && settings.weeklyOffFifthSaturday) return { isOff: true, label: 'Fifth Saturday Off' };
  }
  return { isOff: false, label: '' };
}

/**
 * Resolve holiday status for a date considering explicit HolidayCalendar overrides first.
 */
export function checkDayHoliday(
  dateStr: string,
  settings: PolicySettingsDTO,
  holidayMap: Map<string, HolidayDTO>,
): DayHolidayCheck {
  const explicit = holidayMap.get(dateStr);
  if (explicit) {
    if (explicit.isWorkingOverride) {
      return {
        isHoliday: false,
        isWeeklyOff: false,
        isExplicitOverride: true,
        name: explicit.name || 'Declared Working Day',
        reason: explicit.reason || 'Working day override',
        category: explicit.category,
      };
    }
    return {
      isHoliday: true,
      isWeeklyOff: explicit.category === 'Weekly Off',
      isExplicitOverride: false,
      name: explicit.name,
      reason: explicit.reason,
      category: explicit.category,
    };
  }

  const weekly = getWeeklyOffInfo(dateStr, settings);
  if (weekly.isOff) {
    return {
      isHoliday: true,
      isWeeklyOff: true,
      isExplicitOverride: false,
      name: weekly.label,
      reason: 'Default weekly holiday rule',
      category: 'Weekly Off',
    };
  }

  return {
    isHoliday: false,
    isWeeklyOff: false,
    isExplicitOverride: false,
    name: '',
    reason: '',
    category: '',
  };
}

/**
 * Resolve the EL or CL cycle window for a given YYYY-MM-DD date.
 * Handles both calendar-year cycles (e.g. Jan 1 - Dec 31) and split-year cycles (e.g. Jul 1 - Jun 30).
 */
export function getCycleWindowForDate(
  leaveType: 'EL' | 'CL',
  dateStr: string,
  settings: PolicySettingsDTO,
): CycleWindow {
  const d = dayjs(dateStr);
  const year = d.year();
  const sm = leaveType === 'EL' ? settings.elCycleStartMonth : settings.clCycleStartMonth;
  const sd = leaveType === 'EL' ? settings.elCycleStartDay : settings.clCycleStartDay;
  const em = leaveType === 'EL' ? settings.elCycleEndMonth : settings.clCycleEndMonth;
  const ed = leaveType === 'EL' ? settings.elCycleEndDay : settings.clCycleEndDay;
  const entitlement = leaveType === 'EL' ? settings.elAnnualEntitlement : settings.clAnnualEntitlement;

  const sameYearCycle = sm < em || (sm === em && sd <= ed);

  if (sameYearCycle) {
    const startDate = `${year}-${pad2(sm)}-${pad2(sd)}`;
    const endDate = `${year}-${pad2(em)}-${pad2(ed)}`;
    return {
      leaveType,
      cycleKey: `${leaveType}-${year}`,
      startDate,
      endDate,
      entitlement,
    };
  }

  // Split-year cycle (e.g. Jul 1 2026 - Jun 30 2027)
  const thisYearStart = `${year}-${pad2(sm)}-${pad2(sd)}`;
  const startYear = dateStr >= thisYearStart ? year : year - 1;
  const endYear = startYear + 1;
  return {
    leaveType,
    cycleKey: `${leaveType}-${startYear}-${endYear}`,
    startDate: `${startYear}-${pad2(sm)}-${pad2(sd)}`,
    endDate: `${endYear}-${pad2(em)}-${pad2(ed)}`,
    entitlement,
  };
}

/**
 * List all working dates (inclusive) between startDate and endDate.
 */
export function getWorkingDatesInRange(
  startDate: string,
  endDate: string,
  settings: PolicySettingsDTO,
  holidayMap: Map<string, HolidayDTO>,
): string[] {
  const dates: string[] = [];
  let cursor = dayjs(startDate);
  const end = dayjs(endDate);
  let safety = 0;
  while ((cursor.isBefore(end) || cursor.isSame(end, 'day')) && safety < 400) {
    const ds = cursor.format('YYYY-MM-DD');
    if (!checkDayHoliday(ds, settings, holidayMap).isHoliday) {
      dates.push(ds);
    }
    cursor = cursor.add(1, 'day');
    safety++;
  }
  return dates;
}

/**
 * Step forward (+1) or backward (-1) to find the adjacent scheduled working day,
 * skipping weekends and officially declared holidays (they must NOT break consecutive leave checks!).
 */
export function findAdjacentWorkingDay(
  dateStr: string,
  direction: -1 | 1,
  settings: PolicySettingsDTO,
  holidayMap: Map<string, HolidayDTO>,
): string {
  let cursor = dayjs(dateStr).add(direction, 'day');
  for (let i = 0; i < 60; i++) {
    const ds = cursor.format('YYYY-MM-DD');
    if (!checkDayHoliday(ds, settings, holidayMap).isHoliday) {
      return ds;
    }
    cursor = cursor.add(direction, 'day');
  }
  return cursor.format('YYYY-MM-DD');
}

export interface LeaveLike {
  id?: number;
  leaveType: 'EL' | 'CL' | 'COMP_OFF';
  durationType: 'FULL' | 'HALF';
  startDate: string;
  endDate: string;
  status: string;
}

/**
 * Enforce Consecutive Leave Restriction:
 * EL and CL cannot be taken consecutively across adjacent scheduled working days
 * in either chronological or reverse chronological order.
 * Weekends and holidays do NOT break the sequence.
 */
export function validateConsecutiveLeaveRule(
  candidate: {
    id?: number;
    leaveType: 'EL' | 'CL' | 'COMP_OFF';
    durationType: 'FULL' | 'HALF';
    startDate: string;
    endDate: string;
  },
  existingLeaves: LeaveLike[],
  settings: PolicySettingsDTO,
  holidayMap: Map<string, HolidayDTO>,
): { valid: boolean; message?: string } {
  if (candidate.leaveType === 'EL' && candidate.durationType === 'HALF') {
    return {
      valid: false,
      message: 'Earned Leave (EL) can only be used for full-day leave. Half-day leave must use Casual Leave (CL).',
    };
  }

  if (candidate.leaveType === 'COMP_OFF') {
    return { valid: true };
  }

  const candidateWorkingDates = getWorkingDatesInRange(
    candidate.startDate,
    candidate.endDate,
    settings,
    holidayMap,
  );
  if (candidateWorkingDates.length === 0) {
    return {
      valid: false,
      message: 'The selected date range contains no scheduled working days (only holidays or weekly offs).',
    };
  }

  // Build map: workingDate -> set of leave types ('EL' | 'CL') already approved on that date
  const occupiedByDate = new Map<string, Set<'EL' | 'CL'>>();
  for (const lv of existingLeaves) {
    if (!isLeaveApprovedStatus(lv.status)) continue;
    if (candidate.id !== undefined && lv.id === candidate.id) continue;
    if (lv.leaveType !== 'EL' && lv.leaveType !== 'CL') continue;

    const lvDates = getWorkingDatesInRange(lv.startDate, lv.endDate, settings, holidayMap);
    for (const d of lvDates) {
      const set = occupiedByDate.get(d) ?? new Set<'EL' | 'CL'>();
      set.add(lv.leaveType);
      occupiedByDate.set(d, set);
    }
  }

  const oppositeType: 'EL' | 'CL' = candidate.leaveType === 'EL' ? 'CL' : 'EL';

  for (const wd of candidateWorkingDates) {
    // Reject overlap with opposite leave type or duplicate same-day EL/CL full-day
    const sameDayTypes = occupiedByDate.get(wd);
    if (sameDayTypes && sameDayTypes.has(oppositeType)) {
      return {
        valid: false,
        message: `Consecutive leave rule violation: ${candidate.leaveType} cannot be combined with ${oppositeType} on ${wd}.`,
      };
    }

    const prevWd = findAdjacentWorkingDay(wd, -1, settings, holidayMap);
    const nextWd = findAdjacentWorkingDay(wd, 1, settings, holidayMap);

    if (occupiedByDate.get(prevWd)?.has(oppositeType)) {
      return {
        valid: false,
        message: `Consecutive leave rule violation: ${oppositeType} is already scheduled on the previous working day (${prevWd}). ${candidate.leaveType} and ${oppositeType} cannot be taken consecutively across adjacent working days (weekends/holidays do not reset this sequence).`,
      };
    }
    if (occupiedByDate.get(nextWd)?.has(oppositeType)) {
      return {
        valid: false,
        message: `Consecutive leave rule violation: ${oppositeType} is already scheduled on the next working day (${nextWd}). ${candidate.leaveType} and ${oppositeType} cannot be taken consecutively across adjacent working days (weekends/holidays do not reset this sequence).`,
      };
    }
  }

  return { valid: true };
}

/**
 * Evaluate morning arrival punch time against configurable standard & grace thresholds.
 */
export function evaluateMorningPunch(
  arrivalTime: string,
  settings: PolicySettingsDTO,
): {
  status: 'Normal' | 'Grace1' | 'Grace2' | 'Late';
  minutesLate: number;
} {
  const actual = timeToMinutes(arrivalTime);
  const std = timeToMinutes(settings.morningStandardTime);
  const g1 = timeToMinutes(settings.grace1EndTime);
  const g2 = timeToMinutes(settings.grace2EndTime);

  const minutesLate = Math.max(0, actual - std);
  if (actual <= std) return { status: 'Normal', minutesLate: 0 };
  if (actual <= g1) return { status: 'Grace1', minutesLate };
  if (actual <= g2) return { status: 'Grace2', minutesLate };
  return { status: 'Late', minutesLate };
}

/**
 * Evaluate evening checkout punch time against configurable threshold (default 15:30).
 */
export function evaluateEveningPunch(
  departureTime: string,
  settings: PolicySettingsDTO,
): {
  status: 'Normal' | 'Early Exit';
  minutesEarly: number;
} {
  const actual = timeToMinutes(departureTime);
  const std = timeToMinutes(settings.eveningStandardTime);
  if (actual >= std) {
    return { status: 'Normal', minutesEarly: 0 };
  }
  return { status: 'Early Exit', minutesEarly: std - actual };
}

export interface SimulationResult {
  cycles: Array<{
    leaveType: 'EL' | 'CL';
    cycleKey: string;
    startDate: string;
    endDate: string;
    entitlement: number;
    usedDays: number;
    halfDayDeductions: number;
    availableDays: number;
    expiredDays: number;
    isClosed: boolean;
  }>;
  monthlySummaries: Array<{
    monthKey: string;
    permittedLimit: number;
    elUsed: number;
    clFullUsed: number;
    clHalfDeductions: number;
    totalEligibleUsed: number;
    lopDays: number;
    grace1Count: number;
    grace2Count: number;
    lateCount: number;
    presentDays: number;
    odDays: number;
    holidayDays: number;
  }>;
  lateArrivalRecords: Array<{
    date: string;
    monthKey: string;
    arrivalTime: string;
    category: 'Grace1' | 'Grace2' | 'Late';
    sequenceNumber: number;
    minutesLate: number;
    penaltyTriggered: boolean;
    penaltyAppliedTo: 'CL' | 'LOP' | null;
  }>;
  halfDayDeductions: Array<{
    date: string;
    sourceType: 'HALF_DAY_LEAVE' | 'GRACE1_EXHAUSTED' | 'GRACE2_EXHAUSTED' | 'LATE_ARRIVAL' | 'EARLY_EXIT';
    sourceKey: string;
    amount: number;
    deductedFrom: 'CL' | 'LOP';
    clAmount: number;
    lopAmount: number;
    reason: string;
  }>;
  leaveTransactions: Array<{
    date: string;
    cycleKey: string;
    leaveType: 'EL' | 'CL' | 'LOP' | 'COMP_OFF';
    transactionKind: 'ALLOCATION' | 'DEBIT' | 'LOP' | 'EXPIRY';
    amount: number;
    sourceType: string;
    sourceKey: string;
    description: string;
  }>;
  leaveAllocationsById: Map<number, { totalDays: number; chargedDays: number; lopDays: number }>;
  attendanceUpdatesByDate: Map<
    string,
    {
      morningStatus: string | null;
      eveningStatus: string | null;
      classification: string;
      workedOnHoliday: boolean;
    }
  >;
  holidayCompOffDates: Array<{ date: string; reason: string; expiryDate: string }>;
}

interface SimAttendance {
  date: string;
  morningTime: string | null;
  eveningTime: string | null;
  notes: string;
}

interface SimLeave {
  id: number;
  leaveType: 'EL' | 'CL' | 'COMP_OFF';
  durationType: 'FULL' | 'HALF';
  halfDaySession: string | null;
  startDate: string;
  endDate: string;
  reason: string;
  status: string;
}

interface SimOD {
  id: number;
  date: string;
  endDate: string;
  status: string;
  organization: string;
}

/**
 * Core deterministic policy recalculation engine.
 * Processes all attendance, leave, OD, and holiday records in strict chronological order
 * to eliminate duplicates and ensure editing historical rows recalculates every dependent balance.
 */
export function calculateUserLedger(params: {
  settings: PolicySettingsDTO;
  holidays: HolidayDTO[];
  attendance: SimAttendance[];
  leaves: SimLeave[];
  ods: SimOD[];
  referenceDate: string; // YYYY-MM-DD (typically today)
}): SimulationResult {
  const { settings, holidays, attendance, leaves, ods, referenceDate } = params;

  const holidayMap = new Map<string, HolidayDTO>();
  for (const h of holidays) holidayMap.set(h.date, h);

  const attendanceMap = new Map<string, SimAttendance>();
  for (const a of attendance) attendanceMap.set(a.date, a);

  // Build approved OD date set
  const approvedOdDates = new Set<string>();
  for (const od of ods) {
    if (od.status !== 'Approved') continue;
    let c = dayjs(od.date);
    const end = dayjs(od.endDate || od.date);
    let safety = 0;
    while ((c.isBefore(end) || c.isSame(end, 'day')) && safety < 180) {
      approvedOdDates.add(c.format('YYYY-MM-DD'));
      c = c.add(1, 'day');
      safety++;
    }
  }

  // Track cycles dynamically
  const cycleMap = new Map<
    string,
    {
      leaveType: 'EL' | 'CL';
      cycleKey: string;
      startDate: string;
      endDate: string;
      entitlement: number;
      usedDays: number;
      halfDayDeductions: number;
      availableDays: number;
      expiredDays: number;
      isClosed: boolean;
    }
  >();

  const ensureCycle = (leaveType: 'EL' | 'CL', dateStr: string) => {
    const win = getCycleWindowForDate(leaveType, dateStr, settings);
    let c = cycleMap.get(win.cycleKey);
    if (!c) {
      c = {
        ...win,
        usedDays: 0,
        halfDayDeductions: 0,
        availableDays: win.entitlement,
        expiredDays: 0,
        isClosed: referenceDate > win.endDate,
      };
      cycleMap.set(win.cycleKey, c);
      leaveTransactions.push({
        date: win.startDate,
        cycleKey: win.cycleKey,
        leaveType,
        transactionKind: 'ALLOCATION',
        amount: win.entitlement,
        sourceType: 'CYCLE_RESET',
        sourceKey: `ALLOC:${win.cycleKey}`,
        description: `${leaveType} annual allocation (${win.entitlement} days) for cycle ${win.startDate} to ${win.endDate}`,
      });
    }
    return c;
  };

  // Track monthly summaries
  const monthMap = new Map<
    string,
    {
      monthKey: string;
      permittedLimit: number;
      elUsed: number;
      clFullUsed: number;
      clHalfDeductions: number;
      totalEligibleUsed: number;
      lopDays: number;
      grace1Count: number;
      grace2Count: number;
      lateCount: number;
      presentDays: number;
      odDays: number;
      holidayDays: number;
    }
  >();

  const ensureMonth = (monthKey: string) => {
    let m = monthMap.get(monthKey);
    if (!m) {
      m = {
        monthKey,
        permittedLimit: settings.monthlyLeaveLimit,
        elUsed: 0,
        clFullUsed: 0,
        clHalfDeductions: 0,
        totalEligibleUsed: 0,
        lopDays: 0,
        grace1Count: 0,
        grace2Count: 0,
        lateCount: 0,
        presentDays: 0,
        odDays: 0,
        holidayDays: 0,
      };
      monthMap.set(monthKey, m);
    }
    return m;
  };

  const lateArrivalRecords: SimulationResult['lateArrivalRecords'] = [];
  const halfDayDeductions: SimulationResult['halfDayDeductions'] = [];
  const leaveTransactions: SimulationResult['leaveTransactions'] = [];
  const leaveAllocationsById = new Map<number, { totalDays: number; chargedDays: number; lopDays: number }>();
  const attendanceUpdatesByDate = new Map<
    string,
    {
      morningStatus: string | null;
      eveningStatus: string | null;
      classification: string;
      workedOnHoliday: boolean;
    }
  >();
  const holidayCompOffDates: Array<{ date: string; reason: string; expiryDate: string }> = [];

  // Always seed current active EL & CL cycles and current pay cycle (26th prev month – 25th this month)
  ensureCycle('EL', referenceDate);
  ensureCycle('CL', referenceDate);
  const currentMonthKey = getPayCycleKeyForDate(referenceDate);
  ensureMonth(currentMonthKey);

  // Also ensure any past cycle touching attendance/leaves is initialized
  const allRelevantDates = new Set<string>();
  for (const a of attendance) allRelevantDates.add(a.date);
  for (const lv of leaves) {
    if (!isLeaveApprovedStatus(lv.status)) continue;
    for (const d of getWorkingDatesInRange(lv.startDate, lv.endDate, settings, holidayMap)) {
      allRelevantDates.add(d);
    }
  }
  for (const odDate of approvedOdDates) allRelevantDates.add(odDate);

  // Index approved leaves by working date
  const leaveByDate = new Map<string, SimLeave[]>();
  const activeLeaves = leaves
    .filter((l) => isLeaveApprovedStatus(l.status))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id);

  for (const lv of activeLeaves) {
    const wds = getWorkingDatesInRange(lv.startDate, lv.endDate, settings, holidayMap);
    for (const wd of wds) {
      const list = leaveByDate.get(wd) ?? [];
      list.push(lv);
      leaveByDate.set(wd, list);
    }
    leaveAllocationsById.set(lv.id, { totalDays: 0, chargedDays: 0, lopDays: 0 });
  }

  // Track grace sequences per month
  const grace1SeqByMonth = new Map<string, number>();
  const grace2SeqByMonth = new Map<string, number>();
  const halfDaySourceKeys = new Set<string>();

  const applyHalfDayDeduction = (args: {
    date: string;
    sourceType: 'HALF_DAY_LEAVE' | 'GRACE1_EXHAUSTED' | 'GRACE2_EXHAUSTED' | 'LATE_ARRIVAL' | 'EARLY_EXIT';
    sourceKey: string;
    reason: string;
    respectMonthlyLimit: boolean;
  }): 'CL' | 'LOP' => {
    if (halfDaySourceKeys.has(args.sourceKey)) {
      return 'CL'; // duplicate guard
    }
    halfDaySourceKeys.add(args.sourceKey);

    const monthKey = getPayCycleKeyForDate(args.date);
    const m = ensureMonth(monthKey);
    const clCycle = ensureCycle('CL', args.date);

    // Strictly CL ONLY — NEVER deduct EL for half-day deductions!
    const withinMonthLimit = !args.respectMonthlyLimit || m.totalEligibleUsed + 0.5 <= settings.monthlyLeaveLimit;
    const hasClBalance = clCycle.availableDays >= 0.5;

    if (withinMonthLimit && hasClBalance) {
      clCycle.usedDays = Number((clCycle.usedDays + 0.5).toFixed(2));
      clCycle.halfDayDeductions = Number((clCycle.halfDayDeductions + 0.5).toFixed(2));
      clCycle.availableDays = Number((clCycle.entitlement - clCycle.usedDays).toFixed(2));

      m.clHalfDeductions = Number((m.clHalfDeductions + 0.5).toFixed(2));
      m.totalEligibleUsed = Number((m.totalEligibleUsed + 0.5).toFixed(2));

      halfDayDeductions.push({
        date: args.date,
        sourceType: args.sourceType,
        sourceKey: args.sourceKey,
        amount: 0.5,
        deductedFrom: 'CL',
        clAmount: 0.5,
        lopAmount: 0,
        reason: args.reason,
      });

      leaveTransactions.push({
        date: args.date,
        cycleKey: clCycle.cycleKey,
        leaveType: 'CL',
        transactionKind: 'DEBIT',
        amount: -0.5,
        sourceType: args.sourceType,
        sourceKey: `TX:${args.sourceKey}`,
        description: args.reason,
      });
      return 'CL';
    }

    // CL insufficient or monthly limit exceeded -> LOP (do not touch EL!)
    m.lopDays = Number((m.lopDays + 0.5).toFixed(2));
    halfDayDeductions.push({
      date: args.date,
      sourceType: args.sourceType,
      sourceKey: args.sourceKey,
      amount: 0.5,
      deductedFrom: 'LOP',
      clAmount: 0,
      lopAmount: 0.5,
      reason: `${args.reason} (classified as LOP: ${!hasClBalance ? 'insufficient CL balance' : 'monthly limit exceeded'})`,
    });

    leaveTransactions.push({
      date: args.date,
      cycleKey: clCycle.cycleKey,
      leaveType: 'LOP',
      transactionKind: 'LOP',
      amount: 0.5,
      sourceType: args.sourceType,
      sourceKey: `TX:${args.sourceKey}`,
      description: `${args.reason} → 0.5 LOP (${!hasClBalance ? 'CL exhausted' : 'monthly limit reached'})`,
    });
    return 'LOP';
  };

  // Sort ALL relevant dates chronologically and process day-by-day
  const sortedDates = Array.from(allRelevantDates).sort();

  for (const dateStr of sortedDates) {
    const monthKey = getPayCycleKeyForDate(dateStr);
    const m = ensureMonth(monthKey);
    const holidayInfo = checkDayHoliday(dateStr, settings, holidayMap);
    const att = attendanceMap.get(dateStr);
    const dayLeaves = leaveByDate.get(dateStr) ?? [];
    const isApprovedOd = approvedOdDates.has(dateStr);

    // 1. Handle Approved OD — treated as Present, no leave deduction
    if (isApprovedOd) {
      m.odDays += 1;
      m.presentDays += 1;
      if (att) {
        attendanceUpdatesByDate.set(dateStr, {
          morningStatus: att.morningTime ? evaluateMorningPunch(att.morningTime, settings).status : 'Not Marked',
          eveningStatus: att.eveningTime ? evaluateEveningPunch(att.eveningTime, settings).status : 'Not Marked',
          classification: 'OD',
          workedOnHoliday: false,
        });
      }
      continue;
    }

    // 2. Handle Holiday / Weekly Off
    if (holidayInfo.isHoliday) {
      const worked = Boolean(att && (att.morningTime || att.eveningTime));
      if (worked && att) {
        const expDate = dayjs(dateStr).add(settings.compOffExpiryDays, 'day').format('YYYY-MM-DD');
        holidayCompOffDates.push({
          date: dateStr,
          reason: att.notes || `Worked on ${holidayInfo.name}`,
          expiryDate: expDate,
        });
        attendanceUpdatesByDate.set(dateStr, {
          morningStatus: att.morningTime ? evaluateMorningPunch(att.morningTime, settings).status : 'Not Marked',
          eveningStatus: att.eveningTime ? evaluateEveningPunch(att.eveningTime, settings).status : 'Not Marked',
          classification: 'Comp-Off Worked',
          workedOnHoliday: true,
        });
      } else if (att) {
        attendanceUpdatesByDate.set(dateStr, {
          morningStatus: null,
          eveningStatus: null,
          classification: holidayInfo.isWeeklyOff ? 'Weekly Off' : 'Holiday',
          workedOnHoliday: false,
        });
      }
      continue;
    }

    // 3. Process Approved Leave Applications on this working day
    let fullLeaveLopOnly = false;
    let hasFullLeave = false;
    let hasCompOffLeave = false;
    let hasHalfDayClLeave = false;

    for (const lv of dayLeaves) {
      const alloc = leaveAllocationsById.get(lv.id)!;

      if (lv.leaveType === 'COMP_OFF') {
        hasCompOffLeave = true;
        const unit = lv.durationType === 'HALF' ? 0.5 : 1;
        alloc.totalDays = Number((alloc.totalDays + unit).toFixed(2));
        alloc.chargedDays = Number((alloc.chargedDays + unit).toFixed(2));
        continue;
      }

      if (lv.durationType === 'HALF' && lv.leaveType === 'CL') {
        hasHalfDayClLeave = true;
        alloc.totalDays = Number((alloc.totalDays + 0.5).toFixed(2));
        const deductedFrom = applyHalfDayDeduction({
          date: dateStr,
          sourceType: 'HALF_DAY_LEAVE',
          sourceKey: `HALF_LEAVE:${lv.id}:${dateStr}`,
          reason: `Half-day CL leave (${lv.halfDaySession || 'Half Day'}): ${lv.reason}`,
          respectMonthlyLimit: true,
        });
        if (deductedFrom === 'CL') {
          alloc.chargedDays = Number((alloc.chargedDays + 0.5).toFixed(2));
        } else {
          alloc.lopDays = Number((alloc.lopDays + 0.5).toFixed(2));
        }
        continue;
      }

      // Full-day EL or CL leave
      hasFullLeave = true;
      alloc.totalDays = Number((alloc.totalDays + 1).toFixed(2));
      const cycle = ensureCycle(lv.leaveType, dateStr);
      const remainingMonthRoom = Math.max(0, Number((settings.monthlyLeaveLimit - m.totalEligibleUsed).toFixed(2)));
      const eligible = Math.max(0, Math.min(1, remainingMonthRoom, cycle.availableDays));
      const lop = Number((1 - eligible).toFixed(2));

      if (eligible > 0) {
        cycle.usedDays = Number((cycle.usedDays + eligible).toFixed(2));
        cycle.availableDays = Number((cycle.entitlement - cycle.usedDays).toFixed(2));
        m.totalEligibleUsed = Number((m.totalEligibleUsed + eligible).toFixed(2));
        if (lv.leaveType === 'EL') m.elUsed = Number((m.elUsed + eligible).toFixed(2));
        if (lv.leaveType === 'CL') m.clFullUsed = Number((m.clFullUsed + eligible).toFixed(2));
        alloc.chargedDays = Number((alloc.chargedDays + eligible).toFixed(2));

        leaveTransactions.push({
          date: dateStr,
          cycleKey: cycle.cycleKey,
          leaveType: lv.leaveType,
          transactionKind: 'DEBIT',
          amount: -eligible,
          sourceType: 'LEAVE_APP',
          sourceKey: `LEAVE:${lv.id}:${dateStr}:ELIG`,
          description: `Full-day ${lv.leaveType} leave: ${lv.reason}`,
        });
      }

      if (lop > 0) {
        m.lopDays = Number((m.lopDays + lop).toFixed(2));
        alloc.lopDays = Number((alloc.lopDays + lop).toFixed(2));
        if (eligible === 0) fullLeaveLopOnly = true;

        leaveTransactions.push({
          date: dateStr,
          cycleKey: cycle.cycleKey,
          leaveType: 'LOP',
          transactionKind: 'LOP',
          amount: lop,
          sourceType: 'LEAVE_APP',
          sourceKey: `LEAVE:${lv.id}:${dateStr}:LOP`,
          description: `${lv.leaveType} leave on ${dateStr} converted to ${lop} day LOP (${remainingMonthRoom < 1 ? 'monthly limit exceeded' : 'insufficient balance'})`,
        });
      }
    }

    if (hasCompOffLeave && !att) {
      attendanceUpdatesByDate.set(dateStr, {
        morningStatus: null,
        eveningStatus: null,
        classification: 'Comp-Off',
        workedOnHoliday: false,
      });
      continue;
    }

    if (hasFullLeave) {
      attendanceUpdatesByDate.set(dateStr, {
        morningStatus: null,
        eveningStatus: null,
        classification: fullLeaveLopOnly ? 'LOP' : 'Full-Day Leave',
        workedOnHoliday: false,
      });
      continue;
    }

    // 4. Process Twice-Daily Attendance Punches
    if (!att) continue;

    let morningStatus: string = 'Not Marked';
    let eveningStatus: string = 'Not Marked';
    let morningPenaltyTriggered = false;
    let eveningEarlyExit = false;

    if (att.morningTime) {
      const evalM = evaluateMorningPunch(att.morningTime, settings);
      morningStatus = evalM.status;

      if (evalM.status === 'Grace1') {
        const seq = (grace1SeqByMonth.get(monthKey) ?? 0) + 1;
        grace1SeqByMonth.set(monthKey, seq);
        m.grace1Count += 1;
        const triggered = seq > settings.grace1MonthlyLimit;
        let appliedTo: 'CL' | 'LOP' | null = null;
        if (triggered) {
          morningPenaltyTriggered = true;
          appliedTo = applyHalfDayDeduction({
            date: dateStr,
            sourceType: 'GRACE1_EXHAUSTED',
            sourceKey: `GRACE1:${dateStr}`,
            reason: `Grace 1 (${settings.morningStandardTime}–${settings.grace1EndTime}) limit exceeded (#${seq} on ${dateStr}, arrived ${att.morningTime})`,
            respectMonthlyLimit: false,
          });
        }
        lateArrivalRecords.push({
          date: dateStr,
          monthKey,
          arrivalTime: att.morningTime,
          category: 'Grace1',
          sequenceNumber: seq,
          minutesLate: evalM.minutesLate,
          penaltyTriggered: triggered,
          penaltyAppliedTo: appliedTo,
        });
      } else if (evalM.status === 'Grace2') {
        const seq = (grace2SeqByMonth.get(monthKey) ?? 0) + 1;
        grace2SeqByMonth.set(monthKey, seq);
        m.grace2Count += 1;
        const triggered = seq > settings.grace2MonthlyLimit;
        let appliedTo: 'CL' | 'LOP' | null = null;
        if (triggered) {
          morningPenaltyTriggered = true;
          appliedTo = applyHalfDayDeduction({
            date: dateStr,
            sourceType: 'GRACE2_EXHAUSTED',
            sourceKey: `GRACE2:${dateStr}`,
            reason: `Grace 2 (${settings.grace1EndTime}–${settings.grace2EndTime}) limit exceeded (#${seq} on ${dateStr}, arrived ${att.morningTime})`,
            respectMonthlyLimit: false,
          });
        }
        lateArrivalRecords.push({
          date: dateStr,
          monthKey,
          arrivalTime: att.morningTime,
          category: 'Grace2',
          sequenceNumber: seq,
          minutesLate: evalM.minutesLate,
          penaltyTriggered: triggered,
          penaltyAppliedTo: appliedTo,
        });
      } else if (evalM.status === 'Late') {
        m.lateCount += 1;
        morningPenaltyTriggered = true;
        const appliedTo = applyHalfDayDeduction({
          date: dateStr,
          sourceType: 'LATE_ARRIVAL',
          sourceKey: `LATE:${dateStr}`,
          reason: `Late arrival after ${settings.grace2EndTime} (${att.morningTime} on ${dateStr}, ${evalM.minutesLate} min late)`,
          respectMonthlyLimit: false,
        });
        lateArrivalRecords.push({
          date: dateStr,
          monthKey,
          arrivalTime: att.morningTime,
          category: 'Late',
          sequenceNumber: m.lateCount,
          minutesLate: evalM.minutesLate,
          penaltyTriggered: true,
          penaltyAppliedTo: appliedTo,
        });
      }
    }

    if (att.eveningTime) {
      const evalE = evaluateEveningPunch(att.eveningTime, settings);
      eveningStatus = evalE.status;
      if (evalE.status === 'Early Exit') {
        eveningEarlyExit = true;
        applyHalfDayDeduction({
          date: dateStr,
          sourceType: 'EARLY_EXIT',
          sourceKey: `EARLY_EXIT:${dateStr}`,
          reason: `Early departure before ${settings.eveningStandardTime} (left at ${att.eveningTime} on ${dateStr})`,
          respectMonthlyLimit: false,
        });
      }
    }

    let classification = 'Not Marked';
    if (eveningEarlyExit) {
      classification = 'Half-Day Absent';
      m.presentDays = Number((m.presentDays + 0.5).toFixed(2));
    } else if (hasHalfDayClLeave) {
      classification = att.morningTime || att.eveningTime ? 'Half-Day Present' : 'Half-Day Absent';
      if (att.morningTime || att.eveningTime) {
        m.presentDays = Number((m.presentDays + 0.5).toFixed(2));
      }
    } else if (morningPenaltyTriggered) {
      classification = 'Late Arrival';
      m.presentDays = Number((m.presentDays + 0.5).toFixed(2));
    } else if (morningStatus === 'Grace1' || morningStatus === 'Grace2') {
      classification = 'Present with Grace';
      m.presentDays = Number((m.presentDays + 1).toFixed(2));
    } else if (morningStatus === 'Normal') {
      classification = 'Present';
      m.presentDays = Number((m.presentDays + 1).toFixed(2));
    } else if (att.eveningTime && eveningStatus === 'Normal') {
      classification = 'Half-Day Present';
      m.presentDays = Number((m.presentDays + 0.5).toFixed(2));
    }

    attendanceUpdatesByDate.set(dateStr, {
      morningStatus,
      eveningStatus,
      classification,
      workedOnHoliday: false,
    });
  }

  // Finalize closed cycle expirations (unused EL/CL NEVER carries forward!)
  for (const cycle of cycleMap.values()) {
    cycle.isClosed = referenceDate > cycle.endDate;
    cycle.availableDays = Math.max(0, Number((cycle.entitlement - cycle.usedDays).toFixed(2)));
    if (cycle.isClosed) {
      cycle.expiredDays = cycle.availableDays;
      cycle.availableDays = 0;
      if (cycle.expiredDays > 0) {
        leaveTransactions.push({
          date: cycle.endDate,
          cycleKey: cycle.cycleKey,
          leaveType: cycle.leaveType,
          transactionKind: 'EXPIRY',
          amount: -cycle.expiredDays,
          sourceType: 'CYCLE_EXPIRY',
          sourceKey: `EXPIRY:${cycle.cycleKey}`,
          description: `Unused ${cycle.leaveType} (${cycle.expiredDays} days) expired at cycle end (${cycle.endDate}) with no carry-forward`,
        });
      }
    }
  }

  // Count holidays per initialized pay cycle (26th of previous month – 25th of current month)
  for (const m of monthMap.values()) {
    let hols = 0;
    for (const ds of getPayCycleDates(m.monthKey)) {
      if (checkDayHoliday(ds, settings, holidayMap).isHoliday) hols++;
    }
    m.holidayDays = hols;
  }

  return {
    cycles: Array.from(cycleMap.values()).sort((a, b) => a.startDate.localeCompare(b.startDate)),
    monthlySummaries: Array.from(monthMap.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey)),
    lateArrivalRecords,
    halfDayDeductions,
    leaveTransactions,
    leaveAllocationsById,
    attendanceUpdatesByDate,
    holidayCompOffDates,
  };
}

/**
 * Count scheduled working days in a pay cycle (26th prev month – 25th current month) up to a cutoff date.
 */
export function countWorkingDaysInMonth(
  monthKey: string,
  settings: PolicySettingsDTO,
  holidayMap: Map<string, HolidayDTO>,
  upToDate?: string,
): { totalInMonth: number; elapsedToDate: number; holidaysInMonth: number } {
  let totalInMonth = 0;
  let elapsedToDate = 0;
  let holidaysInMonth = 0;

  for (const ds of getPayCycleDates(monthKey)) {
    const isHol = checkDayHoliday(ds, settings, holidayMap).isHoliday;
    if (isHol) {
      holidaysInMonth++;
    } else {
      totalInMonth++;
      if (!upToDate || ds <= upToDate) {
        elapsedToDate++;
      }
    }
  }

  return { totalInMonth, elapsedToDate, holidaysInMonth };
}
