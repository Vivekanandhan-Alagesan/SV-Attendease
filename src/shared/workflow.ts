import { isBeforeRevocationDeadlineIst, parseHHmmToMinutes } from './ist.ts';
import type { UserRole } from './rbac.ts';

/* -------------------------------------------------------------------------- */
/*                     DAILY PERMISSION WINDOW (08:15–15:25)                  */
/* -------------------------------------------------------------------------- */

export const PERMISSION_WINDOW_START_HHMM = '08:15';
export const PERMISSION_WINDOW_END_HHMM = '15:25';
export const PERMISSION_WINDOW_START_MIN = 8 * 60 + 15; // 495
export const PERMISSION_WINDOW_END_MIN = 15 * 60 + 25; // 925

export const ORDINARY_PERMISSION_DAILY_LIMIT_MIN = 120; // 2 hours
export const HALF_DAY_MAX_UNAPPROVED_MIN = 210; // 3 hours 30 minutes

export type PermissionClassification = 'Normal' | 'Half-Day Leave' | 'Full-Day Leave';

export const SPECIAL_PERMISSION_CATEGORIES = [
  'College work',
  'Placement',
  'University work',
  'Exam duties',
  'Official meetings',
  'Other',
] as const;

export type SpecialPermissionCategory = (typeof SPECIAL_PERMISSION_CATEGORIES)[number];

export type PermissionDecisionStatus = 'PENDING' | 'GRANTED' | 'REJECTED' | 'SPECIAL_APPROVED';

export interface MinuteInterval {
  startMin: number;
  endMin: number;
}

/**
 * Merges overlapping or adjacent intervals (in minutes from midnight).
 */
export function mergeIntervals(intervals: MinuteInterval[]): MinuteInterval[] {
  const valid = intervals
    .filter((i) => Number.isFinite(i.startMin) && Number.isFinite(i.endMin) && i.endMin > i.startMin)
    .sort((a, b) => a.startMin - b.startMin);
  if (valid.length === 0) return [];
  const merged: MinuteInterval[] = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i += 1) {
    const cur = valid[i];
    const last = merged[merged.length - 1];
    if (cur.startMin <= last.endMin) {
      last.endMin = Math.max(last.endMin, cur.endMin);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

export function sumIntervals(intervals: MinuteInterval[]): number {
  return mergeIntervals(intervals).reduce((acc, i) => acc + (i.endMin - i.startMin), 0);
}

/**
 * Clips an interval to [windowStart, windowEnd].
 */
export function clipIntervalToWindow(
  startMin: number,
  endMin: number,
  windowStart: number = PERMISSION_WINDOW_START_MIN,
  windowEnd: number = PERMISSION_WINDOW_END_MIN,
): MinuteInterval | null {
  const s = Math.max(startMin, windowStart);
  const e = Math.min(endMin, windowEnd);
  if (e <= s) return null;
  return { startMin: s, endMin: e };
}

/**
 * Subtracts a list of exempt intervals from a base interval set.
 */
export function subtractIntervals(
  base: MinuteInterval[],
  exempt: MinuteInterval[],
): MinuteInterval[] {
  let result = mergeIntervals(base);
  const mergedExempt = mergeIntervals(exempt);
  for (const ex of mergedExempt) {
    const next: MinuteInterval[] = [];
    for (const seg of result) {
      if (ex.endMin <= seg.startMin || ex.startMin >= seg.endMin) {
        next.push(seg);
        continue;
      }
      if (ex.startMin > seg.startMin) {
        next.push({ startMin: seg.startMin, endMin: ex.startMin });
      }
      if (ex.endMin < seg.endMin) {
        next.push({ startMin: ex.endMin, endMin: seg.endMin });
      }
    }
    result = next;
  }
  return result;
}

/**
 * Exact boundary rules for unapproved cumulative permission duration:
 * - <= 120 minutes  -> Normal attendance
 * - > 120 && <= 210 -> Half-Day Leave
 * - > 210 minutes   -> Full-Day Leave
 */
export function classifyUnapprovedPermissionMinutes(
  unapprovedMinutes: number,
): PermissionClassification {
  const mins = Math.max(0, Math.round(unapprovedMinutes));
  if (mins <= ORDINARY_PERMISSION_DAILY_LIMIT_MIN) return 'Normal';
  if (mins <= HALF_DAY_MAX_UNAPPROVED_MIN) return 'Half-Day Leave';
  return 'Full-Day Leave';
}

export interface GeofenceEventIntervalInput {
  eventType: string; // 'ENTER' | 'EXIT' | 'RE_ENTER' | 'AUTO_PUNCH_OUT' | 'MANUAL_CORRECTION'
  hhmm: string; // HH:mm in IST
  status?: string; // ignore 'IGNORED_DUPLICATE' | 'LOW_ACCURACY'
}

export interface PermissionRequestIntervalInput {
  id: number;
  permissionType: 'ORDINARY' | 'SPECIAL';
  status: PermissionDecisionStatus | string;
  expectedExitTime: string; // HH:mm
  expectedReturnTime: string; // HH:mm
}

export interface DailyPermissionCalculation {
  entitlementMinutes: number;
  totalExitMinutes: number;
  specialExemptMinutes: number;
  ordinaryConsumedMinutes: number;
  remainingMinutes: number;
  exitCount: number;
  returnCount: number;
  hasPendingExit: boolean;
  hasPendingRequest: boolean;
  openExitTime: string | null;
  classification: PermissionClassification;
  exitIntervals: Array<{ startMin: number; endMin: number; isOpen: boolean }>;
  varianceByPermissionId: Record<number, number>;
}

/**
 * Computes daily cumulative permission usage within 08:15–15:25 IST.
 * - Sums all EXIT -> RE_ENTER intervals clipped to [08:15, 15:25].
 * - If an EXIT is still open (no return), closes it for calculation at `asOfHHmm` (capped at 15:25)
 *   only when `includeOpenExitUntil` is provided; otherwise marks `hasPendingExit = true` without
 *   fabricating a return event.
 * - Subtracts approved SPECIAL_APPROVED intervals ONLY for their approved window.
 * - Flags actual vs approved duration variance for each SPECIAL_APPROVED request.
 * - Ordinary GRANTED or PENDING requests still count toward the 2h ordinary allowance;
 *   REJECTED requests remain unapproved.
 */
export function calculateDailyPermissionUsage(params: {
  events: GeofenceEventIntervalInput[];
  requests: PermissionRequestIntervalInput[];
  includeOpenExitUntilHHmm?: string | null;
  entitlementMinutes?: number;
}): DailyPermissionCalculation {
  const entitlement = params.entitlementMinutes ?? ORDINARY_PERMISSION_DAILY_LIMIT_MIN;
  const usableEvents = params.events
    .filter((e) => e.status !== 'IGNORED_DUPLICATE' && e.status !== 'LOW_ACCURACY')
    .map((e) => ({ ...e, min: parseHHmmToMinutes(e.hhmm) }))
    .filter((e): e is { eventType: string; hhmm: string; status?: string; min: number } => e.min !== null)
    .sort((a, b) => a.min - b.min);

  const rawIntervals: Array<{ startMin: number; endMin: number; isOpen: boolean }> = [];
  let openExitMin: number | null = null;
  let openExitTime: string | null = null;
  let exitCount = 0;
  let returnCount = 0;

  for (const ev of usableEvents) {
    if (ev.eventType === 'EXIT') {
      exitCount += 1;
      if (openExitMin === null) {
        openExitMin = ev.min;
        openExitTime = ev.hhmm;
      }
    } else if ((ev.eventType === 'RE_ENTER' || ev.eventType === 'ENTER') && openExitMin !== null) {
      if (ev.eventType === 'RE_ENTER') {
        returnCount += 1;
      } else {
        returnCount += 1;
      }
      if (ev.min > openExitMin) {
        rawIntervals.push({ startMin: openExitMin, endMin: ev.min, isOpen: false });
      }
      openExitMin = null;
      openExitTime = null;
    } else if (ev.eventType === 'AUTO_PUNCH_OUT' && openExitMin !== null) {
      // EOD reconciliation records no return; use original exit time (don't count until 11:59 PM),
      // keep openExitMin tracked so window end calculation sees unreturned exit cleanly.
      if (ev.min > openExitMin) {
        rawIntervals.push({ startMin: openExitMin, endMin: ev.min, isOpen: true });
      }
      openExitMin = null;
      openExitTime = null;
    }
  }

  const hasPendingExit = openExitMin !== null;
  if (openExitMin !== null && params.includeOpenExitUntilHHmm) {
    const untilMin = parseHHmmToMinutes(params.includeOpenExitUntilHHmm);
    if (untilMin !== null && untilMin > openExitMin) {
      rawIntervals.push({ startMin: openExitMin, endMin: untilMin, isOpen: true });
    }
  }

  const clippedExitIntervals: MinuteInterval[] = [];
  for (const iv of rawIntervals) {
    const clipped = clipIntervalToWindow(iv.startMin, iv.endMin);
    if (clipped) clippedExitIntervals.push(clipped);
  }

  const mergedExits = mergeIntervals(clippedExitIntervals);
  const totalExitMinutes = sumIntervals(mergedExits);

  // Approved special permissions exempt ONLY their approved window inside [08:15, 15:25]
  const specialExemptIntervals: MinuteInterval[] = [];
  const varianceByPermissionId: Record<number, number> = {};
  let hasPendingRequest = false;

  for (const req of params.requests) {
    if (req.status === 'PENDING') {
      hasPendingRequest = true;
    }
    if (req.status === 'SPECIAL_APPROVED') {
      const s = parseHHmmToMinutes(req.expectedExitTime);
      const e = parseHHmmToMinutes(req.expectedReturnTime);
      if (s !== null && e !== null && e > s) {
        const clipped = clipIntervalToWindow(s, e);
        if (clipped) {
          specialExemptIntervals.push(clipped);
          // Compare actual overlap against approved duration
          const approvedDur = clipped.endMin - clipped.startMin;
          let actualOverlap = 0;
          for (const ex of mergedExits) {
            const ovStart = Math.max(ex.startMin, clipped.startMin);
            const ovEnd = Math.min(ex.endMin, clipped.endMin);
            if (ovEnd > ovStart) actualOverlap += ovEnd - ovStart;
          }
          // Positive variance means outside longer than approved window (or unmatched)
          varianceByPermissionId[req.id] = totalExitMinutes > 0 ? actualOverlap - approvedDur : -approvedDur;
        }
      }
    }
  }

  // Exact exempt minutes that actually overlapped recorded exits
  const unexemptIntervals = subtractIntervals(mergedExits, specialExemptIntervals);
  const ordinaryConsumedMinutes = sumIntervals(unexemptIntervals);
  const specialExemptMinutes = Math.max(0, totalExitMinutes - ordinaryConsumedMinutes);
  const remainingMinutes = Math.max(0, entitlement - ordinaryConsumedMinutes);
  const classification = classifyUnapprovedPermissionMinutes(ordinaryConsumedMinutes);

  return {
    entitlementMinutes: entitlement,
    totalExitMinutes,
    specialExemptMinutes,
    ordinaryConsumedMinutes,
    remainingMinutes,
    exitCount,
    returnCount,
    hasPendingExit,
    hasPendingRequest,
    openExitTime,
    classification,
    exitIntervals: rawIntervals,
    varianceByPermissionId,
  };
}

/* -------------------------------------------------------------------------- */
/*                       TWO-LEVEL LEAVE APPROVAL WORKFLOW                    */
/* -------------------------------------------------------------------------- */

export const LEAVE_STATUSES = {
  PENDING_HOD: 'Pending with HoD',
  FORWARDED_PRINCIPAL: 'Approved by HoD – Forwarded to Principal',
  REJECTED_HOD: 'Rejected by HoD',
  HOLD_HOD: 'Hold by HoD',
  PENDING_PRINCIPAL: 'Pending with Principal',
  APPROVED_PRINCIPAL: 'Approved by Principal',
  REJECTED_PRINCIPAL: 'Rejected by Principal',
  HOLD_PRINCIPAL: 'Hold by Principal',
  MEETING_COMPLETED: 'Meeting Completed – Reconsideration Pending',
  REVOKED_PRINCIPAL: 'Revoked by Principal',
  // Legacy statuses preserved for backward compatibility
  LEGACY_APPROVED: 'Approved',
  LEGACY_CANCELLED: 'Cancelled',
} as const;

export type LeaveWorkflowStatus = (typeof LEAVE_STATUSES)[keyof typeof LEAVE_STATUSES];

/**
 * Only finalized approved leaves deduct from leave balances and mark the calendar.
 * Pending, Hold, Rejected, Cancelled, and Revoked NEVER deduct.
 */
export function isLeaveApprovedStatus(status: string | null | undefined): boolean {
  return (
    status === LEAVE_STATUSES.APPROVED_PRINCIPAL ||
    status === LEAVE_STATUSES.LEGACY_APPROVED
  );
}

export function isLeavePendingOrHoldStatus(status: string | null | undefined): boolean {
  return (
    status === LEAVE_STATUSES.PENDING_HOD ||
    status === LEAVE_STATUSES.HOLD_HOD ||
    status === LEAVE_STATUSES.FORWARDED_PRINCIPAL ||
    status === LEAVE_STATUSES.PENDING_PRINCIPAL ||
    status === LEAVE_STATUSES.HOLD_PRINCIPAL ||
    status === LEAVE_STATUSES.MEETING_COMPLETED
  );
}

export function isVisibleToPrincipal(status: string | null | undefined): boolean {
  return (
    status === LEAVE_STATUSES.FORWARDED_PRINCIPAL ||
    status === LEAVE_STATUSES.PENDING_PRINCIPAL ||
    status === LEAVE_STATUSES.APPROVED_PRINCIPAL ||
    status === LEAVE_STATUSES.REJECTED_PRINCIPAL ||
    status === LEAVE_STATUSES.HOLD_PRINCIPAL ||
    status === LEAVE_STATUSES.MEETING_COMPLETED ||
    status === LEAVE_STATUSES.REVOKED_PRINCIPAL
  );
}

export function isPrincipalHoldActive(status: string | null | undefined): boolean {
  return status === LEAVE_STATUSES.HOLD_PRINCIPAL;
}

export function isLeaveEditableByStaff(status: string | null | undefined): boolean {
  return status === LEAVE_STATUSES.PENDING_HOD;
}

export function canRevokeLeaveRecord(
  status: string | null | undefined,
  startDate: string,
  alreadyRestored: boolean,
  actorRole: UserRole,
  now: Date = new Date(),
): { allowed: boolean; reason?: string } {
  if (actorRole !== 'principal') {
    return { allowed: false, reason: 'Only Principal can revoke approved leave applications.' };
  }
  if (!isLeaveApprovedStatus(status)) {
    return { allowed: false, reason: 'Only approved leave applications can be revoked.' };
  }
  if (alreadyRestored) {
    return { allowed: false, reason: 'This leave has already been revoked and restored.' };
  }
  if (!isBeforeRevocationDeadlineIst(startDate, now)) {
    return {
      allowed: false,
      reason: 'Revocation is allowed only up to 1 calendar day before the leave date (IST).',
    };
  }
  return { allowed: true };
}

export type HodLeaveAction = 'approve_forward' | 'reject' | 'hold' | 'meeting_complete';
export type PrincipalLeaveAction = 'approve' | 'reject' | 'hold' | 'meeting_complete';

export function validateHodLeaveTransition(
  currentStatus: string,
  action: HodLeaveAction,
  hodMeetingCompleted: boolean,
  remarks: string,
): { ok: true; nextStatus: string } | { ok: false; error: string } {
  const trimmed = remarks.trim();

  // While Principal hold is active, HoD CANNOT approve or forward!
  if (currentStatus === LEAVE_STATUSES.HOLD_PRINCIPAL) {
    if (action === 'approve_forward') {
      return {
        ok: false,
        error: 'Principal hold is active. Only Principal can reconsider and approve this leave.',
      };
    }
    if (action === 'reject') {
      return { ok: true, nextStatus: LEAVE_STATUSES.REJECTED_HOD };
    }
    if (action === 'hold') {
      if (!trimmed) return { ok: false, error: 'Hold reason is mandatory.' };
      return { ok: true, nextStatus: LEAVE_STATUSES.HOLD_PRINCIPAL };
    }
    return {
      ok: false,
      error: 'Only Principal can mark the meeting completed for a Principal-held leave.',
    };
  }

  if (action === 'meeting_complete') {
    if (currentStatus !== LEAVE_STATUSES.HOLD_HOD) {
      return { ok: false, error: 'Meeting completion only applies to leaves on Hold by HoD.' };
    }
    return { ok: true, nextStatus: LEAVE_STATUSES.MEETING_COMPLETED };
  }

  if (currentStatus === LEAVE_STATUSES.HOLD_HOD && action === 'approve_forward' && !hodMeetingCompleted) {
    return {
      ok: false,
      error: 'Record the required in-person meeting completion before reconsidering this held leave.',
    };
  }

  const allowedFrom = new Set<string>([
    LEAVE_STATUSES.PENDING_HOD,
    LEAVE_STATUSES.HOLD_HOD,
    LEAVE_STATUSES.MEETING_COMPLETED,
  ]);
  if (!allowedFrom.has(currentStatus)) {
    return {
      ok: false,
      error: `Cannot perform HoD action "${action}" while leave is "${currentStatus}".`,
    };
  }

  if (action === 'approve_forward') {
    return { ok: true, nextStatus: LEAVE_STATUSES.PENDING_PRINCIPAL };
  }
  if (action === 'reject') {
    return { ok: true, nextStatus: LEAVE_STATUSES.REJECTED_HOD };
  }
  if (action === 'hold') {
    if (!trimmed) return { ok: false, error: 'Hold reason is mandatory.' };
    return { ok: true, nextStatus: LEAVE_STATUSES.HOLD_HOD };
  }
  return { ok: false, error: 'Unsupported HoD leave action.' };
}

export function validatePrincipalLeaveTransition(
  currentStatus: string,
  action: PrincipalLeaveAction,
  principalMeetingCompleted: boolean,
  remarks: string,
): { ok: true; nextStatus: string } | { ok: false; error: string } {
  const trimmed = remarks.trim();

  if (!isVisibleToPrincipal(currentStatus)) {
    return {
      ok: false,
      error: 'Leave must be approved and forwarded by the department HoD before Principal review.',
    };
  }

  if (action === 'meeting_complete') {
    if (currentStatus !== LEAVE_STATUSES.HOLD_PRINCIPAL) {
      return { ok: false, error: 'Meeting completion only applies to leaves on Hold by Principal.' };
    }
    return { ok: true, nextStatus: LEAVE_STATUSES.MEETING_COMPLETED };
  }

  if (
    currentStatus === LEAVE_STATUSES.HOLD_PRINCIPAL &&
    action === 'approve' &&
    !principalMeetingCompleted
  ) {
    return {
      ok: false,
      error: 'Record the required in-person meeting completion before reconsidering this held leave.',
    };
  }

  const allowedFrom = new Set<string>([
    LEAVE_STATUSES.FORWARDED_PRINCIPAL,
    LEAVE_STATUSES.PENDING_PRINCIPAL,
    LEAVE_STATUSES.HOLD_PRINCIPAL,
    LEAVE_STATUSES.MEETING_COMPLETED,
  ]);
  if (!allowedFrom.has(currentStatus)) {
    return {
      ok: false,
      error: `Cannot perform Principal action "${action}" while leave is "${currentStatus}".`,
    };
  }

  if (action === 'approve') {
    return { ok: true, nextStatus: LEAVE_STATUSES.APPROVED_PRINCIPAL };
  }
  if (action === 'reject') {
    if (!trimmed) return { ok: false, error: 'Rejection reason is recommended/required.' };
    return { ok: true, nextStatus: LEAVE_STATUSES.REJECTED_PRINCIPAL };
  }
  if (action === 'hold') {
    if (!trimmed) return { ok: false, error: 'Hold reason is mandatory.' };
    return { ok: true, nextStatus: LEAVE_STATUSES.HOLD_PRINCIPAL };
  }
  return { ok: false, error: 'Unsupported Principal leave action.' };
}

export function getLeaveStatusBadgeClass(status: string | null | undefined): string {
  switch (status) {
    case LEAVE_STATUSES.APPROVED_PRINCIPAL:
    case LEAVE_STATUSES.LEGACY_APPROVED:
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800';
    case LEAVE_STATUSES.PENDING_HOD:
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800';
    case LEAVE_STATUSES.FORWARDED_PRINCIPAL:
    case LEAVE_STATUSES.PENDING_PRINCIPAL:
    case LEAVE_STATUSES.MEETING_COMPLETED:
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800';
    case LEAVE_STATUSES.HOLD_HOD:
    case LEAVE_STATUSES.HOLD_PRINCIPAL:
      return 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800';
    case LEAVE_STATUSES.REJECTED_HOD:
    case LEAVE_STATUSES.REJECTED_PRINCIPAL:
    case LEAVE_STATUSES.REVOKED_PRINCIPAL:
    case LEAVE_STATUSES.LEGACY_CANCELLED:
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800';
    default:
      return 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

/* -------------------------------------------------------------------------- */
/*                      COORDINATOR VISIBILITY & SCOPE                        */
/* -------------------------------------------------------------------------- */

export type CoordinatorScope = 'department' | 'institution' | 'global' | 'office_only';

export function resolveCoordinatorScopeForCreator(
  actorRole: UserRole,
  requestedScope?: string | null,
): CoordinatorScope {
  if (actorRole === 'hod') return 'department';
  if (actorRole === 'hr') return 'office_only';
  if (actorRole === 'admin' || actorRole === 'sub_master') return 'institution';
  if (actorRole === 'master') {
    if (requestedScope === 'global' || requestedScope === 'institution' || requestedScope === 'department' || requestedScope === 'office_only') {
      return requestedScope;
    }
    return 'global';
  }
  return 'department';
}

export function isCoordinatorVisibleToViewer(params: {
  coordinator: { id: number; department: string; scope?: string | null; isActive: boolean };
  viewerRole: UserRole;
  viewerDepartment: string;
  visibilityOverrides?: Array<{ coordinatorId: number; departmentName: string; isVisible: boolean }>;
}): boolean {
  const { coordinator, viewerRole, viewerDepartment, visibilityOverrides } = params;
  if (!coordinator.isActive) return false;

  // Master, Sub Master, Admin, Principal see all active coordinators in their institution
  if (
    viewerRole === 'master' ||
    viewerRole === 'sub_master' ||
    viewerRole === 'admin' ||
    viewerRole === 'principal'
  ) {
    return true;
  }

  const scope = (coordinator.scope || 'department') as CoordinatorScope;
  const vDept = viewerDepartment.trim().toLowerCase();
  const cDept = coordinator.department.trim().toLowerCase();

  // Office-only (HR-created) coordinators are visible ONLY to Office department (and HR/Admin/Sub Master/Master)
  if (scope === 'office_only') {
    if (viewerRole === 'hr' || viewerRole === 'office_staff') return true;
    return vDept === 'office';
  }

  if (viewerRole === 'hr' || viewerRole === 'office_staff') {
    return true;
  }

  // Explicit per-department override configured by Admin/Master
  const override = visibilityOverrides?.find(
    (o) => o.coordinatorId === coordinator.id && o.departmentName.trim().toLowerCase() === vDept,
  );
  if (override) return override.isVisible;

  // Own department coordinators are always visible to own department
  if (cDept && cDept === vDept) return true;

  // Institution/global coordinators are visible by default unless hidden by override
  if (scope === 'institution' || scope === 'global') return true;

  return false;
}

export function isDesignationVisibleToDepartment(params: {
  designationId: number;
  departmentName: string;
  visibilityOverrides?: Array<{ designationId: number; departmentName: string; isVisible: boolean }>;
}): boolean {
  const vDept = params.departmentName.trim().toLowerCase();
  const override = params.visibilityOverrides?.find(
    (o) => o.designationId === params.designationId && o.departmentName.trim().toLowerCase() === vDept,
  );
  return override ? override.isVisible : true;
}

/* -------------------------------------------------------------------------- */
/*                       GEOFENCE HYSTERESIS EVALUATOR                        */
/* -------------------------------------------------------------------------- */

export interface GeofenceHysteresisResult {
  distanceMeters: number;
  isReliable: boolean;
  insideState: 'INSIDE' | 'OUTSIDE' | 'BUFFER' | 'UNKNOWN';
  reason: string;
}

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/**
 * Evaluates a GPS reading against the campus geofence with accuracy threshold and
 * hysteresis buffer (prevents noisy GPS flips near boundary).
 */
export function evaluateGeofenceReading(params: {
  campusLatitude: number;
  campusLongitude: number;
  radiusMeters: number;
  maxAccuracyMeters: number;
  hysteresisMeters?: number;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
}): GeofenceHysteresisResult {
  const hysteresis = Math.max(0, params.hysteresisMeters ?? 25);
  const distanceMeters = haversineDistanceMeters(
    params.campusLatitude,
    params.campusLongitude,
    params.latitude,
    params.longitude,
  );

  if (!Number.isFinite(params.accuracyMeters) || params.accuracyMeters > params.maxAccuracyMeters) {
    return {
      distanceMeters,
      isReliable: false,
      insideState: 'UNKNOWN',
      reason: `GPS accuracy ±${Math.round(params.accuracyMeters)}m exceeds max allowed ±${params.maxAccuracyMeters}m.`,
    };
  }

  if (distanceMeters <= params.radiusMeters) {
    return {
      distanceMeters,
      isReliable: true,
      insideState: 'INSIDE',
      reason: `Inside campus geofence (${distanceMeters}m ≤ ${params.radiusMeters}m).`,
    };
  }

  if (distanceMeters <= params.radiusMeters + hysteresis) {
    return {
      distanceMeters,
      isReliable: true,
      insideState: 'BUFFER',
      reason: `Within boundary hysteresis buffer (${distanceMeters}m; radius ${params.radiusMeters}m + ${hysteresis}m).`,
    };
  }

  return {
    distanceMeters,
    isReliable: true,
    insideState: 'OUTSIDE',
    reason: `Outside campus geofence (${distanceMeters}m > ${params.radiusMeters + hysteresis}m).`,
  };
}
