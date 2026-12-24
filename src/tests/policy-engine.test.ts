import assert from 'node:assert/strict';
import {
  calculateDistanceMeters,
  calculateUserLedger,
  checkDayHoliday,
  evaluateEveningPunch,
  evaluateGeofence,
  getCycleWindowForDate,
  getPayCycleKeyForDate,
  getPayCycleRange,
  validateConsecutiveLeaveRule,
} from '../lib/policy-engine.ts';
import { DEFAULT_INSTITUTION_NAME, DEFAULT_POLICY_SETTINGS, type HolidayDTO } from '../shared/types.ts';
import {
  canApprovePendingMember,
  canChangeMemberDepartment,
  canChangeMemberRole,
  canCorrectMemberAttendance,
  canEditMemberProfile,
  canManageCatalogs,
  canManageCoordinatorForDepartment,
  canManageCoordinators,
  canManageGeofence,
  canManageInstitutionName,
  canViewAllDepartments,
  canViewPendingApprovals,
  canViewTeamDashboard,
  getApprovalAssignableRoles,
  getAssignableRoles,
  isPrimaryOwnerEmail,
  normalizeApprovalStatus,
  normalizeRole,
} from '../shared/rbac.ts';
import {
  extractOfficialEmailPrefix,
  formatOfficialEmail,
  isValidMobileNumber,
  isValidOfficialEmail,
  isValidPersonalEmail,
  normalizeMobileNumber,
} from '../shared/contact.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

const S = DEFAULT_POLICY_SETTINGS;

// TEST 1: January 1: EL balance resets to 12
test('TEST 1: Jan 1 EL resets to 12', () => {
  const win = getCycleWindowForDate('EL', '2026-01-01', S);
  assert.equal(win.cycleKey, 'EL-2026');
  assert.equal(win.entitlement, 12);
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [],
    leaves: [{ id: 1, leaveType: 'EL', durationType: 'FULL', halfDaySession: null, startDate: '2025-12-08', endDate: '2025-12-09', reason: '2025 EL', status: 'Approved' }],
    ods: [],
    referenceDate: '2026-01-01',
  });
  const el2026 = sim.cycles.find((c) => c.cycleKey === 'EL-2026')!;
  assert.equal(el2026.availableDays, 12);
});

// TEST 2: July 1: CL balance resets to 12
test('TEST 2: Jul 1 CL resets to 12', () => {
  const win = getCycleWindowForDate('CL', '2026-07-01', S);
  assert.equal(win.cycleKey, 'CL-2026-2027');
  assert.equal(win.startDate, '2026-07-01');
  assert.equal(win.endDate, '2027-06-30');
  assert.equal(win.entitlement, 12);
});

// TEST 3: December 31: Unused EL expires and does not carry forward
test('TEST 3: Dec 31 unused EL expires with no carry forward', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [],
    leaves: [{ id: 1, leaveType: 'EL', durationType: 'FULL', halfDaySession: null, startDate: '2025-05-05', endDate: '2025-05-07', reason: 'Trip', status: 'Approved' }],
    ods: [],
    referenceDate: '2026-01-01',
  });
  const el2025 = sim.cycles.find((c) => c.cycleKey === 'EL-2025')!;
  assert.equal(el2025.isClosed, true);
  assert.equal(el2025.usedDays, 3);
  assert.equal(el2025.expiredDays, 9);
  assert.equal(el2025.availableDays, 0);
  const el2026 = sim.cycles.find((c) => c.cycleKey === 'EL-2026')!;
  assert.equal(el2026.availableDays, 12);
});

// TEST 4: June 30: Unused CL expires and does not carry forward
test('TEST 4: Jun 30 unused CL expires with no carry forward', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [],
    leaves: [{ id: 1, leaveType: 'CL', durationType: 'FULL', halfDaySession: null, startDate: '2026-02-02', endDate: '2026-02-03', reason: 'Personal', status: 'Approved' }],
    ods: [],
    referenceDate: '2026-07-01',
  });
  const clOld = sim.cycles.find((c) => c.cycleKey === 'CL-2025-2026')!;
  assert.equal(clOld.isClosed, true);
  assert.equal(clOld.usedDays, 2);
  assert.equal(clOld.expiredDays, 10);
  assert.equal(clOld.availableDays, 0);
  const clNew = sim.cycles.find((c) => c.cycleKey === 'CL-2026-2027')!;
  assert.equal(clNew.availableDays, 12);
});

// TEST 5: Four days of leave in one month are within monthly limit
test('TEST 5: 4 days leave in month => 0 LOP', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [],
    leaves: [
      { id: 1, leaveType: 'EL', durationType: 'FULL', halfDaySession: null, startDate: '2026-03-02', endDate: '2026-03-03', reason: 'EL 2', status: 'Approved' },
      { id: 2, leaveType: 'CL', durationType: 'FULL', halfDaySession: null, startDate: '2026-03-09', endDate: '2026-03-10', reason: 'CL 2', status: 'Approved' },
    ],
    ods: [],
    referenceDate: '2026-03-31',
  });
  const mar = sim.monthlySummaries.find((m) => m.monthKey === '2026-03')!;
  assert.equal(mar.elUsed, 2);
  assert.equal(mar.clFullUsed, 2);
  assert.equal(mar.totalEligibleUsed, 4);
  assert.equal(mar.lopDays, 0);
});

// TEST 6: Five days of leave in one month => 1 LOP day
test('TEST 6: 5 days leave in month => 4 eligible + 1 LOP (no balance debit for LOP)', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [],
    leaves: [
      { id: 1, leaveType: 'EL', durationType: 'FULL', halfDaySession: null, startDate: '2026-03-02', endDate: '2026-03-04', reason: 'EL 3', status: 'Approved' },
      { id: 2, leaveType: 'CL', durationType: 'FULL', halfDaySession: null, startDate: '2026-03-09', endDate: '2026-03-10', reason: 'CL 2', status: 'Approved' },
    ],
    ods: [],
    referenceDate: '2026-03-31',
  });
  const mar = sim.monthlySummaries.find((m) => m.monthKey === '2026-03')!;
  assert.equal(mar.elUsed, 3);
  assert.equal(mar.clFullUsed, 1);
  assert.equal(mar.lopDays, 1);
  const clCycle = sim.cycles.find((c) => c.leaveType === 'CL')!;
  assert.equal(clCycle.usedDays, 1); // Only 1 CL deducted, NOT 2!
});

// TEST 7: Monday CL followed by Tuesday EL rejected
test('TEST 7: Mon CL followed by Tue EL rejected', () => {
  const res = validateConsecutiveLeaveRule(
    { leaveType: 'EL', durationType: 'FULL', startDate: '2026-03-03', endDate: '2026-03-03' },
    [{ id: 1, leaveType: 'CL', durationType: 'FULL', startDate: '2026-03-02', endDate: '2026-03-02', status: 'Approved' }],
    S,
    new Map(),
  );
  assert.equal(res.valid, false);
});

// TEST 8: Monday EL followed by Tuesday CL rejected (+ across weekend)
test('TEST 8: Mon EL followed by Tue CL rejected & Fri CL + Mon EL rejected', () => {
  const r1 = validateConsecutiveLeaveRule(
    { leaveType: 'CL', durationType: 'FULL', startDate: '2026-03-03', endDate: '2026-03-03' },
    [{ id: 1, leaveType: 'EL', durationType: 'FULL', startDate: '2026-03-02', endDate: '2026-03-02', status: 'Approved' }],
    S,
    new Map(),
  );
  assert.equal(r1.valid, false);

  // Reverse chronological + weekend bridging: Fri 2026-03-06 (CL) vs Mon 2026-03-09 (EL)
  // Note: Mar 7 2026 is 1st Saturday (holiday), Mar 8 is Sunday (holiday)
  const r2 = validateConsecutiveLeaveRule(
    { leaveType: 'CL', durationType: 'FULL', startDate: '2026-03-06', endDate: '2026-03-06' },
    [{ id: 2, leaveType: 'EL', durationType: 'FULL', startDate: '2026-03-09', endDate: '2026-03-09', status: 'Approved' }],
    S,
    new Map(),
  );
  assert.equal(r2.valid, false);
});

// TEST 9: Four half-day deductions deduct 2 CL days
test('TEST 9: Four half-day deductions deduct 2 CL days', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [
      { date: '2026-03-02', morningTime: '08:15', eveningTime: '16:00', notes: '' },
      { date: '2026-03-03', morningTime: '08:20', eveningTime: '16:00', notes: '' },
      { date: '2026-03-04', morningTime: '08:12', eveningTime: '16:00', notes: '' },
      { date: '2026-03-05', morningTime: '08:11', eveningTime: '16:00', notes: '' },
    ],
    leaves: [],
    ods: [],
    referenceDate: '2026-03-31',
  });
  assert.equal(sim.halfDayDeductions.length, 4);
  const clCycle = sim.cycles.find((c) => c.leaveType === 'CL')!;
  const elCycle = sim.cycles.find((c) => c.leaveType === 'EL')!;
  assert.equal(clCycle.usedDays, 2);
  assert.equal(elCycle.usedDays, 0);
});

// TEST 10: Half-day deduction never uses EL
test('TEST 10: Half-day deduction never uses EL (becomes LOP when CL=0)', () => {
  const custom = { ...S, clAnnualEntitlement: 0 };
  const sim = calculateUserLedger({
    settings: custom,
    holidays: [],
    attendance: [{ date: '2026-03-02', morningTime: '08:25', eveningTime: '16:00', notes: '' }],
    leaves: [],
    ods: [],
    referenceDate: '2026-03-31',
  });
  const elCycle = sim.cycles.find((c) => c.leaveType === 'EL')!;
  assert.equal(elCycle.usedDays, 0);
  assert.equal(sim.halfDayDeductions[0].deductedFrom, 'LOP');
  assert.equal(sim.halfDayDeductions[0].lopAmount, 0.5);
});

// TEST 11: Three 8:03 grace arrivals permitted; fourth triggers half-day penalty
test('TEST 11: 3 Grace1 (8:01-8:03) free, 4th triggers 0.5 CL penalty', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [
      { date: '2026-03-02', morningTime: '08:01', eveningTime: '16:00', notes: '' },
      { date: '2026-03-03', morningTime: '08:02', eveningTime: '16:00', notes: '' },
      { date: '2026-03-04', morningTime: '08:03', eveningTime: '16:00', notes: '' },
      { date: '2026-03-05', morningTime: '08:03', eveningTime: '16:00', notes: '' },
    ],
    leaves: [],
    ods: [],
    referenceDate: '2026-03-31',
  });
  const g1 = sim.lateArrivalRecords.filter((r) => r.category === 'Grace1');
  assert.equal(g1.length, 4);
  assert.equal(g1.filter((r) => !r.penaltyTriggered).length, 3);
  assert.equal(g1[3].penaltyTriggered, true);
  assert.equal(sim.halfDayDeductions.length, 1);
  assert.equal(sim.halfDayDeductions[0].sourceType, 'GRACE1_EXHAUSTED');
});

// TEST 12: Three 8:10 grace arrivals permitted; fourth triggers half-day penalty
test('TEST 12: 3 Grace2 (8:04-8:10) free, 4th triggers 0.5 CL penalty', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [
      { date: '2026-03-02', morningTime: '08:04', eveningTime: '16:00', notes: '' },
      { date: '2026-03-03', morningTime: '08:07', eveningTime: '16:00', notes: '' },
      { date: '2026-03-04', morningTime: '08:10', eveningTime: '16:00', notes: '' },
      { date: '2026-03-05', morningTime: '08:09', eveningTime: '16:00', notes: '' },
    ],
    leaves: [],
    ods: [],
    referenceDate: '2026-03-31',
  });
  const g2 = sim.lateArrivalRecords.filter((r) => r.category === 'Grace2');
  assert.equal(g2.length, 4);
  assert.equal(g2.filter((r) => !r.penaltyTriggered).length, 3);
  assert.equal(g2[3].penaltyTriggered, true);
  assert.equal(sim.halfDayDeductions.length, 1);
  assert.equal(sim.halfDayDeductions[0].sourceType, 'GRACE2_EXHAUSTED');
});

// TEST 13: Evening attendance before 3:30 PM flagged as Early Exit / Half-Day Absent
test('TEST 13: Evening before 15:30 classified as Early Exit -> 0.5 CL', () => {
  const e = evaluateEveningPunch('15:29', S);
  assert.equal(e.status, 'Early Exit');
  const ok = evaluateEveningPunch('15:30', S);
  assert.equal(ok.status, 'Normal');
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [{ date: '2026-03-02', morningTime: '07:55', eveningTime: '15:10', notes: '' }],
    leaves: [],
    ods: [],
    referenceDate: '2026-03-31',
  });
  assert.equal(sim.attendanceUpdatesByDate.get('2026-03-02')?.classification, 'Half-Day Absent');
  assert.equal(sim.halfDayDeductions[0].sourceType, 'EARLY_EXIT');
});

// TEST 14: Approved OD does not deduct leave
test('TEST 14: Approved OD counts as Present without deducting EL/CL', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [],
    leaves: [],
    ods: [{ id: 1, date: '2026-03-10', endDate: '2026-03-10', status: 'Approved', organization: 'State Board' }],
    referenceDate: '2026-03-31',
  });
  assert.equal(sim.cycles.find((c) => c.leaveType === 'EL')!.usedDays, 0);
  assert.equal(sim.cycles.find((c) => c.leaveType === 'CL')!.usedDays, 0);
  assert.equal(sim.monthlySummaries.find((m) => m.monthKey === '2026-03')!.odDays, 1);
});

// TEST 15: Working on a holiday creates pending Comp-Off credit
test('TEST 15: Working on holiday creates pending Comp-Off entry', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [{ date: '2026-03-01', morningTime: '09:00', eveningTime: '16:00', notes: 'Sunday server maintenance' }], // Sunday
    leaves: [],
    ods: [],
    referenceDate: '2026-03-31',
  });
  assert.equal(sim.holidayCompOffDates.length, 1);
  assert.equal(sim.holidayCompOffDates[0].date, '2026-03-01');
  assert.equal(sim.attendanceUpdatesByDate.get('2026-03-01')?.classification, 'Comp-Off Worked');
});

// TEST 16: Every Sunday + 1st & 3rd Saturday automatically identified as holidays unless overridden
test('TEST 16: Sunday + 1st/3rd Saturday holidays; 2nd/4th/5th working; override works', () => {
  // March 2026: 1=Sun, 7=1st Sat, 14=2nd Sat, 21=3rd Sat, 28=4th Sat
  const hMap = new Map<string, HolidayDTO>();
  assert.equal(checkDayHoliday('2026-03-01', S, hMap).isHoliday, true);
  assert.equal(checkDayHoliday('2026-03-07', S, hMap).isHoliday, true);
  assert.equal(checkDayHoliday('2026-03-14', S, hMap).isHoliday, false);
  assert.equal(checkDayHoliday('2026-03-21', S, hMap).isHoliday, true);
  assert.equal(checkDayHoliday('2026-03-28', S, hMap).isHoliday, false);

  hMap.set('2026-03-07', {
    date: '2026-03-07',
    name: 'Open House Working Day',
    reason: 'Mandatory accreditation review',
    category: 'Institutional Holiday',
    isWorkingOverride: true,
  });
  assert.equal(checkDayHoliday('2026-03-07', S, hMap).isHoliday, false);
});

// TEST 17: Editing holiday reason updates calendar info immediately
test('TEST 17: Editing holiday reason reflects in holiday lookup', () => {
  const hMap = new Map<string, HolidayDTO>();
  hMap.set('2026-03-18', {
    date: '2026-03-18',
    name: 'Rain Holiday',
    reason: 'Updated reason: District collector circular #42',
    category: 'Sudden Holiday',
    isWorkingOverride: false,
  });
  assert.equal(checkDayHoliday('2026-03-18', S, hMap).reason, 'Updated reason: District collector circular #42');
});

// TEST 18: Editing historical attendance recalculates all dependent balances
test('TEST 18: Editing historical late attendance back to 08:00 clears deduction', () => {
  const before = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [
      { date: '2026-03-02', morningTime: '08:02', eveningTime: '16:00', notes: '' },
      { date: '2026-03-03', morningTime: '08:02', eveningTime: '16:00', notes: '' },
      { date: '2026-03-04', morningTime: '08:02', eveningTime: '16:00', notes: '' },
      { date: '2026-03-05', morningTime: '08:02', eveningTime: '16:00', notes: '' },
    ],
    leaves: [],
    ods: [],
    referenceDate: '2026-03-31',
  });
  assert.equal(before.cycles.find((c) => c.leaveType === 'CL')!.usedDays, 0.5);

  const after = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [
      { date: '2026-03-02', morningTime: '08:00', eveningTime: '16:00', notes: 'Corrected punch' },
      { date: '2026-03-03', morningTime: '08:02', eveningTime: '16:00', notes: '' },
      { date: '2026-03-04', morningTime: '08:02', eveningTime: '16:00', notes: '' },
      { date: '2026-03-05', morningTime: '08:02', eveningTime: '16:00', notes: '' },
    ],
    leaves: [],
    ods: [],
    referenceDate: '2026-03-31',
  });
  assert.equal(after.cycles.find((c) => c.leaveType === 'CL')!.usedDays, 0);
  assert.equal(after.halfDayDeductions.length, 0);
});

// TEST 19: Pay cycle runs from 26th of previous month to 25th of current month
test('TEST 19: Pay cycle key & range boundaries (26th prev month – 25th this month)', () => {
  assert.equal(getPayCycleKeyForDate('2026-11-25'), '2026-11');
  assert.equal(getPayCycleKeyForDate('2026-11-26'), '2026-12');
  assert.equal(getPayCycleKeyForDate('2026-12-23'), '2026-12');
  assert.equal(getPayCycleKeyForDate('2026-12-25'), '2026-12');
  assert.equal(getPayCycleKeyForDate('2026-12-26'), '2027-01');
  assert.equal(getPayCycleKeyForDate('2027-01-25'), '2027-01');

  assert.deepEqual(getPayCycleRange('2026-12'), { startDate: '2026-11-26', endDate: '2026-12-25' });
  assert.deepEqual(getPayCycleRange('2027-01'), { startDate: '2026-12-26', endDate: '2027-01-25' });
});

// TEST 20: Monthly leave limit spans 26th prev month – 25th current month
test('TEST 20: Leave limit spans Nov 26 – Dec 25 pay cycle (Nov 25 excluded)', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [],
    leaves: [
      { id: 1, leaveType: 'EL', durationType: 'FULL', halfDaySession: null, startDate: '2026-11-25', endDate: '2026-11-25', reason: 'Nov cycle', status: 'Approved' },
      { id: 2, leaveType: 'EL', durationType: 'FULL', halfDaySession: null, startDate: '2026-11-26', endDate: '2026-11-27', reason: 'Dec cycle part 1', status: 'Approved' },
      { id: 3, leaveType: 'CL', durationType: 'FULL', halfDaySession: null, startDate: '2026-12-10', endDate: '2026-12-11', reason: 'Dec cycle part 2', status: 'Approved' },
      { id: 4, leaveType: 'CL', durationType: 'FULL', halfDaySession: null, startDate: '2026-12-15', endDate: '2026-12-15', reason: '5th day LOP', status: 'Approved' },
    ],
    ods: [],
    referenceDate: '2026-12-23',
  });
  const nov = sim.monthlySummaries.find((m) => m.monthKey === '2026-11')!;
  const dec = sim.monthlySummaries.find((m) => m.monthKey === '2026-12')!;
  assert.equal(nov.totalEligibleUsed, 1);
  assert.equal(nov.lopDays, 0);
  assert.equal(dec.elUsed, 2);
  assert.equal(dec.clFullUsed, 2);
  assert.equal(dec.totalEligibleUsed, 4);
  assert.equal(dec.lopDays, 1);
});

// TEST 21: Grace counters reset on the 26th of each month
test('TEST 21: Grace 1 counter resets on Nov 26 (Nov 25 stays in Nov cycle)', () => {
  const sim = calculateUserLedger({
    settings: S,
    holidays: [],
    attendance: [
      { date: '2026-11-25', morningTime: '08:02', eveningTime: '16:00', notes: '' }, // Thu Nov 25 -> 2026-11
      { date: '2026-11-26', morningTime: '08:02', eveningTime: '16:00', notes: '' }, // Thu -> 2026-12 #1
      { date: '2026-11-27', morningTime: '08:02', eveningTime: '16:00', notes: '' }, // Fri -> 2026-12 #2
      { date: '2026-11-30', morningTime: '08:02', eveningTime: '16:00', notes: '' }, // Mon -> 2026-12 #3
      { date: '2026-12-01', morningTime: '08:02', eveningTime: '16:00', notes: '' }, // Tue -> 2026-12 #4 (penalty!)
    ],
    leaves: [],
    ods: [],
    referenceDate: '2026-12-23',
  });
  const nov = sim.monthlySummaries.find((m) => m.monthKey === '2026-11')!;
  const dec = sim.monthlySummaries.find((m) => m.monthKey === '2026-12')!;
  assert.equal(nov.grace1Count, 1);
  assert.equal(dec.grace1Count, 4);
  assert.equal(sim.halfDayDeductions.length, 1);
  assert.equal(sim.halfDayDeductions[0].date, '2026-12-01');
});

// TEST 22: Haversine distance calculation matches known approximate distance
test('TEST 22: calculateDistanceMeters computes accurate WGS84 distance', () => {
  assert.equal(calculateDistanceMeters(13.08268, 80.270718, 13.08268, 80.270718), 0);
  const d = calculateDistanceMeters(13.08268, 80.270718, 13.08368, 80.270718);
  assert.ok(d >= 105 && d <= 118, `Expected ~111m, got ${d}m`);
});

// TEST 23: Geofence disabled allows punch with optional GPS recording
test('TEST 23: evaluateGeofence allows punches when disabled and records distance if campus set', () => {
  const cfg = {
    geofenceEnabled: false,
    campusName: 'Main Campus',
    campusLatitude: 13.08268,
    campusLongitude: 80.270718,
    geofenceRadiusMeters: 200,
    geofenceMaxAccuracyMeters: 150,
  };
  const noLoc = evaluateGeofence(undefined, cfg);
  assert.equal(noLoc.allowed, true);
  assert.equal(noLoc.locationStatus, null);

  const withLoc = evaluateGeofence({ latitude: 13.08368, longitude: 80.270718, accuracy: 25 }, cfg);
  assert.equal(withLoc.allowed, true);
  assert.equal(withLoc.locationStatus, 'Recorded');
  assert.ok(withLoc.distanceM !== null && withLoc.distanceM > 100);
});

// TEST 24: Geofence enabled verifies inside radius and rejects missing GPS / low accuracy / outside campus
test('TEST 24: evaluateGeofence enforces campus radius, accuracy, and required live GPS', () => {
  const cfg = {
    geofenceEnabled: true,
    campusName: 'Main Campus',
    campusLatitude: 13.08268,
    campusLongitude: 80.270718,
    geofenceRadiusMeters: 200,
    geofenceMaxAccuracyMeters: 150,
  };

  const missing = evaluateGeofence(null, cfg);
  assert.equal(missing.allowed, false);
  assert.equal(missing.code, 'LOCATION_REQUIRED');

  const weak = evaluateGeofence({ latitude: 13.08268, longitude: 80.270718, accuracy: 260 }, cfg);
  assert.equal(weak.allowed, false);
  assert.equal(weak.code, 'LOCATION_LOW_ACCURACY');

  const outside = evaluateGeofence({ latitude: 13.08768, longitude: 80.270718, accuracy: 20 }, cfg);
  assert.equal(outside.allowed, false);
  assert.equal(outside.code, 'OUTSIDE_CAMPUS');
  assert.ok(outside.distanceM !== null && outside.distanceM > 200);

  const inside = evaluateGeofence({ latitude: 13.08318, longitude: 80.270718, accuracy: 18 }, cfg);
  assert.equal(inside.allowed, true);
  assert.equal(inside.locationStatus, 'Verified');
  assert.ok(inside.distanceM !== null && inside.distanceM < 100);
});

// TEST 25: Legacy role & approval status normalization
test('TEST 25: normalizeRole & normalizeApprovalStatus map legacy values safely', () => {
  assert.equal(normalizeRole('owner'), 'master');
  assert.equal(normalizeRole('master'), 'master');
  assert.equal(normalizeRole('admin'), 'admin');
  assert.equal(normalizeRole('hod'), 'hod');
  assert.equal(normalizeRole('office_staff'), 'office_staff');
  assert.equal(normalizeRole('office'), 'office_staff');
  assert.equal(normalizeRole('member'), 'employee');
  assert.equal(normalizeRole('unknown'), 'employee');
  assert.equal(normalizeRole(null), 'employee');

  assert.equal(normalizeApprovalStatus('approved'), 'approved');
  assert.equal(normalizeApprovalStatus('rejected'), 'rejected');
  assert.equal(normalizeApprovalStatus('pending'), 'pending');
  assert.equal(normalizeApprovalStatus('anything_else'), 'pending');
});

// TEST 26: Admin can edit/assign roles below Admin, but MUST NOT assign or modify Admin/Master
test('TEST 26: Admin privileges strictly exclude assigning or editing Admin/Master', () => {
  const admin = { role: 'admin' as const, department: 'Administration' };
  assert.equal(canViewTeamDashboard('admin'), true);
  assert.equal(canViewAllDepartments('admin'), true);
  assert.equal(canManageCatalogs('admin'), false);
  assert.equal(canManageGeofence('admin'), false);
  assert.equal(canChangeMemberDepartment('admin'), true);
  assert.deepEqual(getAssignableRoles('admin'), ['principal', 'hr', 'hod', 'office_staff', 'employee']);

  assert.equal(canEditMemberProfile(admin, { role: 'employee', department: 'CSE' }), true);
  assert.equal(canEditMemberProfile(admin, { role: 'office_staff', department: 'CSE' }), true);
  assert.equal(canEditMemberProfile(admin, { role: 'hod', department: 'CSE' }), true);
  assert.equal(canEditMemberProfile(admin, { role: 'admin', department: 'CSE' }), false);
  assert.equal(canEditMemberProfile(admin, { role: 'master', department: 'Administration' }), false);

  assert.equal(canChangeMemberRole('admin', 'employee', 'hod'), true);
  assert.equal(canChangeMemberRole('admin', 'employee', 'office_staff'), true);
  assert.equal(canChangeMemberRole('admin', 'hod', 'employee'), true);
  assert.equal(canChangeMemberRole('admin', 'employee', 'admin'), false);
  assert.equal(canChangeMemberRole('admin', 'employee', 'master'), false);
  assert.equal(canChangeMemberRole('admin', 'admin', 'employee'), false);
  assert.equal(canChangeMemberRole('admin', 'master', 'employee'), false);

  assert.equal(canCorrectMemberAttendance(admin, { role: 'hod', department: 'ECE' }), true);
  assert.equal(canCorrectMemberAttendance(admin, { role: 'admin', department: 'ECE' }), false);
});

// TEST 27: HoD scoped strictly to own department; Office Staff is all-dept read-only; Employee is own-only
test('TEST 27: HoD department scoping, Office Staff read-only, Employee restricted', () => {
  const hod = { role: 'hod' as const, department: 'CSE' };
  assert.equal(canViewTeamDashboard('hod'), true);
  assert.equal(canViewAllDepartments('hod'), false);
  assert.equal(canViewPendingApprovals('hod'), true);
  assert.equal(canChangeMemberDepartment('hod'), false);
  assert.deepEqual(getAssignableRoles('hod'), []);
  assert.deepEqual(getApprovalAssignableRoles('hod'), ['employee']);

  assert.equal(canEditMemberProfile(hod, { role: 'employee', department: 'cse' }), true);
  assert.equal(canEditMemberProfile(hod, { role: 'office_staff', department: 'CSE' }), true);
  assert.equal(canEditMemberProfile(hod, { role: 'hod', department: 'CSE' }), false);
  assert.equal(canEditMemberProfile(hod, { role: 'employee', department: 'ECE' }), false);

  assert.equal(canCorrectMemberAttendance(hod, { role: 'employee', department: 'CSE' }), true);
  assert.equal(canCorrectMemberAttendance(hod, { role: 'hod', department: 'CSE' }), true);
  assert.equal(canCorrectMemberAttendance(hod, { role: 'admin', department: 'CSE' }), false);
  assert.equal(canCorrectMemberAttendance(hod, { role: 'employee', department: 'ECE' }), false);

  assert.equal(canApprovePendingMember(hod, 'CSE'), true);
  assert.equal(canApprovePendingMember(hod, 'ECE'), false);

  // Office Staff: all-dept read-only
  const office = { role: 'office_staff' as const, department: 'Office' };
  assert.equal(canViewTeamDashboard('office_staff'), true);
  assert.equal(canViewAllDepartments('office_staff'), true);
  assert.equal(canViewPendingApprovals('office_staff'), false);
  assert.equal(canEditMemberProfile(office, { role: 'employee', department: 'CSE' }), false);
  assert.equal(canCorrectMemberAttendance(office, { role: 'employee', department: 'CSE' }), false);
  assert.equal(canApprovePendingMember(office, 'CSE'), false);

  // Employee: own dashboard only
  const emp = { role: 'employee' as const, department: 'CSE' };
  assert.equal(canViewTeamDashboard('employee'), false);
  assert.equal(canViewAllDepartments('employee'), false);
  assert.equal(canViewPendingApprovals('employee'), false);
  assert.equal(canEditMemberProfile(emp, { role: 'employee', department: 'CSE' }), false);
  assert.equal(canApprovePendingMember(emp, 'CSE'), false);
});

// TEST 28: Only Master can assign Master & Admin roles, plus full control over catalogs, geofence, and approvals
test('TEST 28: Master controls catalogs, geofence, master/admin role assignment, and approvals', () => {
  const master = { role: 'master' as const, department: 'Administration' };
  assert.equal(canManageCatalogs('master'), true);
  assert.equal(canManageGeofence('master'), true);
  assert.equal(canChangeMemberDepartment('master'), true);
  assert.deepEqual(getAssignableRoles('master'), ['master', 'sub_master', 'admin', 'principal', 'hr', 'hod', 'office_staff', 'employee']);
  assert.deepEqual(getApprovalAssignableRoles('master'), ['master', 'sub_master', 'admin', 'principal', 'hr', 'hod', 'office_staff', 'employee']);

  assert.equal(canChangeMemberRole('master', 'employee', 'admin'), true);
  assert.equal(canChangeMemberRole('master', 'admin', 'hod'), true);
  assert.equal(canChangeMemberRole('master', 'employee', 'master'), true);
  assert.equal(canChangeMemberRole('master', 'master', 'admin'), true);
  assert.equal(canChangeMemberRole('master', 'master', 'employee'), true);
  assert.equal(canChangeMemberRole('admin', 'employee', 'master'), false);
  assert.equal(canChangeMemberRole('admin', 'employee', 'admin'), false);
  assert.equal(canChangeMemberRole('hod', 'employee', 'admin'), false);
  assert.equal(canChangeMemberRole('hod', 'employee', 'master'), false);
  assert.equal(canEditMemberProfile(master, { role: 'admin', department: 'ECE' }), true);
  assert.equal(canCorrectMemberAttendance(master, { role: 'admin', department: 'ECE' }), true);
  assert.equal(canApprovePendingMember(master, 'ECE'), true);

  assert.equal(isPrimaryOwnerEmail('VIVEKANANDHANIMPORTANT@gmail.com'), true);
  assert.equal(isPrimaryOwnerEmail('other@gmail.com'), false);
  assert.equal(isPrimaryOwnerEmail(null), false);
});

// TEST 29: Institution name default & Master-only edit; Co-Ordinator permissions for HoD, Admin, Master
test('TEST 29: Institution name default & lock; Co-Ordinator permissions scoped by role & dept', () => {
  assert.equal(
    DEFAULT_INSTITUTION_NAME,
    'Vel Tech Multi Tech Dr Rangarajan Dr Sakunthala Engineering College (Autonomous)',
  );
  assert.equal(DEFAULT_POLICY_SETTINGS.institutionName, DEFAULT_INSTITUTION_NAME);

  assert.equal(canManageInstitutionName('master'), true);
  assert.equal(canManageInstitutionName('admin'), false);
  assert.equal(canManageInstitutionName('hod'), false);
  assert.equal(canManageInstitutionName('office_staff'), false);
  assert.equal(canManageInstitutionName('employee'), false);

  assert.equal(canManageCoordinators('master'), true);
  assert.equal(canManageCoordinators('admin'), true);
  assert.equal(canManageCoordinators('hod'), true);
  assert.equal(canManageCoordinators('office_staff'), false);
  assert.equal(canManageCoordinators('employee'), false);

  assert.equal(canManageCoordinatorForDepartment({ role: 'master', department: 'Administration' }, 'CSE'), true);
  assert.equal(canManageCoordinatorForDepartment({ role: 'admin', department: 'Administration' }, 'ECE'), true);
  assert.equal(canManageCoordinatorForDepartment({ role: 'hod', department: 'CSE' }, 'cse'), true);
  assert.equal(canManageCoordinatorForDepartment({ role: 'hod', department: 'CSE' }, 'ECE'), false);
  assert.equal(canManageCoordinatorForDepartment({ role: 'office_staff', department: 'CSE' }, 'CSE'), false);
  assert.equal(canManageCoordinatorForDepartment({ role: 'employee', department: 'CSE' }, 'CSE'), false);
});

// TEST 30: Contact validation (mobile number, @veltechmultitech.org official mail, personal mail)
test('TEST 30: Mobile number, @veltechmultitech.org official mail, and personal mail validation', () => {
  assert.equal(normalizeMobileNumber(' +91 98765-43210 '), '+919876543210');
  assert.equal(isValidMobileNumber('9876543210'), true);
  assert.equal(isValidMobileNumber('+91 98765 43210'), true);
  assert.equal(isValidMobileNumber('12345'), false);
  assert.equal(isValidMobileNumber('abc9876543210'), false);

  assert.equal(extractOfficialEmailPrefix('Ramesh.K@veltechmultitech.org'), 'ramesh.k');
  assert.equal(extractOfficialEmailPrefix('ramesh.k'), 'ramesh.k');
  assert.equal(formatOfficialEmail('ramesh.k'), 'ramesh.k@veltechmultitech.org');
  assert.equal(isValidOfficialEmail('ramesh.k'), true);
  assert.equal(isValidOfficialEmail('ramesh.k@veltechmultitech.org'), true);
  assert.equal(isValidOfficialEmail('ramesh.k@gmail.com'), false);
  assert.equal(isValidOfficialEmail(''), false);

  assert.equal(isValidPersonalEmail('ramesh.personal@gmail.com'), true);
  assert.equal(isValidPersonalEmail('not-an-email'), false);
});

console.log(`\nALL ${passed}/30 BUSINESS LOGIC & RBAC TEST CASES PASSED.`);

