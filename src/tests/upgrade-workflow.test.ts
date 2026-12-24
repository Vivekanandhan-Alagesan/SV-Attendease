import assert from 'node:assert/strict';
import {
  addCalendarDays,
  isBeforeRevocationDeadlineIst,
} from '../shared/ist.ts';
import {
  canCreateInstitutionWideCoordinator,
  canCreateOfficeOnlyCoordinator,
  canManageCoordinatorForDepartment,
  canManageInstitutions,
  canManageSubMasters,
  canChangeMemberRole,
  ROLE_RANK,
} from '../shared/rbac.ts';
import {
  LEAVE_STATUSES,
  calculateDailyPermissionUsage,
  canRevokeLeaveRecord,
  classifyUnapprovedPermissionMinutes,
  evaluateGeofenceReading,
  isCoordinatorVisibleToViewer,
  isLeaveApprovedStatus,
  isVisibleToPrincipal,
  resolveCoordinatorScopeForCreator,
  validateHodLeaveTransition,
  validatePrincipalLeaveTransition,
} from '../shared/workflow.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

/* ---------------- 14.1 Geofence & Accuracy / Hysteresis ---------------- */

test('Geofence: inside radius is INSIDE', () => {
  const res = evaluateGeofenceReading({
    campusLatitude: 13.19,
    campusLongitude: 80.11,
    radiusMeters: 200,
    maxAccuracyMeters: 150,
    hysteresisMeters: 25,
    latitude: 13.1905,
    longitude: 80.1102,
    accuracyMeters: 20,
  });
  assert.equal(res.isReliable, true);
  assert.equal(res.insideState, 'INSIDE');
});

test('Geofence: low accuracy GPS reading is rejected as unreliable', () => {
  const res = evaluateGeofenceReading({
    campusLatitude: 13.19,
    campusLongitude: 80.11,
    radiusMeters: 200,
    maxAccuracyMeters: 100,
    latitude: 13.1905,
    longitude: 80.1102,
    accuracyMeters: 250,
  });
  assert.equal(res.isReliable, false);
  assert.equal(res.insideState, 'UNKNOWN');
});

/* ---------------- 14.2 Permission Exact Thresholds (08:15-15:25 IST) ---------------- */

test('Permission boundary: 60 min -> Normal', () => {
  assert.equal(classifyUnapprovedPermissionMinutes(60), 'Normal');
});

test('Permission boundary: 120 min (exact 2h) -> Normal', () => {
  assert.equal(classifyUnapprovedPermissionMinutes(120), 'Normal');
});

test('Permission boundary: 121 min -> Half-Day Leave', () => {
  assert.equal(classifyUnapprovedPermissionMinutes(121), 'Half-Day Leave');
});

test('Permission boundary: 135 min -> Half-Day Leave', () => {
  assert.equal(classifyUnapprovedPermissionMinutes(135), 'Half-Day Leave');
});

test('Permission boundary: 210 min (exact 3h30m) -> Half-Day Leave', () => {
  assert.equal(classifyUnapprovedPermissionMinutes(210), 'Half-Day Leave');
});

test('Permission boundary: 211 min -> Full-Day Leave', () => {
  assert.equal(classifyUnapprovedPermissionMinutes(211), 'Full-Day Leave');
});

test('Permission cumulative exits + special permission exemption + variance', () => {
  const res = calculateDailyPermissionUsage({
    events: [
      { eventType: 'ENTER', hhmm: '08:05' },
      { eventType: 'EXIT', hhmm: '09:00' },
      { eventType: 'RE_ENTER', hhmm: '10:30' }, // 90 min (ordinary)
      { eventType: 'EXIT', hhmm: '11:00' },
      { eventType: 'RE_ENTER', hhmm: '13:00' }, // 120 min (special exempt 11:00-12:30 = 90m exempt, 30m ordinary)
    ],
    requests: [
      {
        id: 42,
        permissionType: 'SPECIAL',
        status: 'SPECIAL_APPROVED',
        expectedExitTime: '11:00',
        expectedReturnTime: '12:30',
      },
    ],
  });
  assert.equal(res.totalExitMinutes, 210);
  assert.equal(res.specialExemptMinutes, 90);
  assert.equal(res.ordinaryConsumedMinutes, 120);
  assert.equal(res.remainingMinutes, 0);
  assert.equal(res.classification, 'Normal');
});

test('Permission unreturned exit flagged as pending without fabricating return', () => {
  const res = calculateDailyPermissionUsage({
    events: [
      { eventType: 'ENTER', hhmm: '08:10' },
      { eventType: 'EXIT', hhmm: '13:00' },
    ],
    requests: [],
  });
  assert.equal(res.hasPendingExit, true);
  assert.equal(res.openExitTime, '13:00');
});

test('Permission rejected request remains unapproved duration', () => {
  const res = calculateDailyPermissionUsage({
    events: [
      { eventType: 'ENTER', hhmm: '08:10' },
      { eventType: 'EXIT', hhmm: '09:00' },
      { eventType: 'RE_ENTER', hhmm: '11:30' }, // 150 min
    ],
    requests: [
      {
        id: 7,
        permissionType: 'SPECIAL',
        status: 'REJECTED',
        expectedExitTime: '09:00',
        expectedReturnTime: '11:30',
      },
    ],
  });
  assert.equal(res.specialExemptMinutes, 0);
  assert.equal(res.ordinaryConsumedMinutes, 150);
  assert.equal(res.classification, 'Half-Day Leave');
});

/* ---------------- 14.3 Two-Level Leave Approval & Revocation ---------------- */

test('Leave workflow: Pending with HoD is hidden from Principal & does NOT deduct', () => {
  assert.equal(isVisibleToPrincipal(LEAVE_STATUSES.PENDING_HOD), false);
  assert.equal(isLeaveApprovedStatus(LEAVE_STATUSES.PENDING_HOD), false);
  assert.equal(isLeaveApprovedStatus(LEAVE_STATUSES.HOLD_HOD), false);
  assert.equal(isLeaveApprovedStatus(LEAVE_STATUSES.PENDING_PRINCIPAL), false);
  assert.equal(isLeaveApprovedStatus(LEAVE_STATUSES.HOLD_PRINCIPAL), false);
  assert.equal(isLeaveApprovedStatus(LEAVE_STATUSES.REVOKED_PRINCIPAL), false);
  assert.equal(isLeaveApprovedStatus(LEAVE_STATUSES.APPROVED_PRINCIPAL), true);
  assert.equal(isLeaveApprovedStatus(LEAVE_STATUSES.LEGACY_APPROVED), true);
});

test('Leave workflow: HoD hold requires reason and meeting before reconsideration', () => {
  const noReason = validateHodLeaveTransition(LEAVE_STATUSES.PENDING_HOD, 'hold', false, '');
  assert.equal(noReason.ok, false);

  const holdOk = validateHodLeaveTransition(LEAVE_STATUSES.PENDING_HOD, 'hold', false, 'Need discussion');
  assert.equal(holdOk.ok, true);
  if (holdOk.ok) assert.equal(holdOk.nextStatus, LEAVE_STATUSES.HOLD_HOD);

  const noMeeting = validateHodLeaveTransition(LEAVE_STATUSES.HOLD_HOD, 'approve_forward', false, '');
  assert.equal(noMeeting.ok, false);

  const afterMeeting = validateHodLeaveTransition(LEAVE_STATUSES.HOLD_HOD, 'approve_forward', true, 'Discussed');
  assert.equal(afterMeeting.ok, true);
  if (afterMeeting.ok) assert.equal(afterMeeting.nextStatus, LEAVE_STATUSES.PENDING_PRINCIPAL);
});

test('Leave workflow: Principal hold blocks HoD from approving/forwarding', () => {
  const blocked = validateHodLeaveTransition(LEAVE_STATUSES.HOLD_PRINCIPAL, 'approve_forward', true, '');
  assert.equal(blocked.ok, false);

  const prinMeeting = validatePrincipalLeaveTransition(LEAVE_STATUSES.HOLD_PRINCIPAL, 'meeting_complete', false, 'Met staff');
  assert.equal(prinMeeting.ok, true);
});

test('Leave revocation: allowed strictly before leave date (IST) & blocks duplicate restore', () => {
  const now = new Date('2026-12-24T06:00:00Z'); // 2026-12-24 IST
  assert.equal(isBeforeRevocationDeadlineIst('2026-12-25', now), true);
  assert.equal(isBeforeRevocationDeadlineIst('2026-12-24', now), false);
  assert.equal(isBeforeRevocationDeadlineIst('2026-12-23', now), false);
  assert.equal(addCalendarDays('2026-12-25', -1), '2026-12-24');

  const ok = canRevokeLeaveRecord(LEAVE_STATUSES.APPROVED_PRINCIPAL, '2026-12-25', false, 'principal', now);
  assert.equal(ok.allowed, true);

  const dup = canRevokeLeaveRecord(LEAVE_STATUSES.APPROVED_PRINCIPAL, '2026-12-25', true, 'principal', now);
  assert.equal(dup.allowed, false);

  const nonPrincipal = canRevokeLeaveRecord(LEAVE_STATUSES.APPROVED_PRINCIPAL, '2026-12-25', false, 'hod', now);
  assert.equal(nonPrincipal.allowed, false);
});

/* ---------------- 14.4 Coordinator Scope & Visibility ---------------- */

test('Coordinator scopes: HR is strictly Office-only, HoD is own dept', () => {
  assert.equal(resolveCoordinatorScopeForCreator('hr'), 'office_only');
  assert.equal(resolveCoordinatorScopeForCreator('hod'), 'department');
  assert.equal(resolveCoordinatorScopeForCreator('admin'), 'institution');
  assert.equal(resolveCoordinatorScopeForCreator('master'), 'global');

  assert.equal(canCreateOfficeOnlyCoordinator('hr'), true);
  assert.equal(canCreateInstitutionWideCoordinator('hr'), false);
  assert.equal(canManageCoordinatorForDepartment({ role: 'hr', department: 'Administration' }, 'Office'), true);
  assert.equal(canManageCoordinatorForDepartment({ role: 'hr', department: 'Administration' }, 'CSE'), false);
});

test('Coordinator visibility: office_only hidden from non-Office HoD', () => {
  const officeCoord = { id: 10, department: 'Office', scope: 'office_only', isActive: true };
  assert.equal(
    isCoordinatorVisibleToViewer({
      coordinator: officeCoord,
      viewerRole: 'hod',
      viewerDepartment: 'CSE',
    }),
    false,
  );
  assert.equal(
    isCoordinatorVisibleToViewer({
      coordinator: officeCoord,
      viewerRole: 'hod',
      viewerDepartment: 'Office',
    }),
    true,
  );
  assert.equal(
    isCoordinatorVisibleToViewer({
      coordinator: officeCoord,
      viewerRole: 'admin',
      viewerDepartment: 'Administration',
    }),
    true,
  );
});

/* ---------------- 14.5 Hierarchical RBAC & Multi-Institution ---------------- */

test('RBAC hierarchy: Master > Sub Master > Admin > Principal > HR > HoD > Staff', () => {
  assert.ok(ROLE_RANK.master > ROLE_RANK.sub_master);
  assert.ok(ROLE_RANK.sub_master > ROLE_RANK.admin);
  assert.ok(ROLE_RANK.admin > ROLE_RANK.principal);
  assert.ok(ROLE_RANK.principal > ROLE_RANK.hr);
  assert.ok(ROLE_RANK.hr > ROLE_RANK.hod);
  assert.ok(ROLE_RANK.hod > ROLE_RANK.employee);

  assert.equal(canManageInstitutions('master'), true);
  assert.equal(canManageInstitutions('sub_master'), false);
  assert.equal(canManageSubMasters('master'), true);
  assert.equal(canManageSubMasters('admin'), false);
  assert.equal(canChangeMemberRole('hr', 'employee', 'master'), false);
  assert.equal(canChangeMemberRole('hr', 'employee', 'sub_master'), false);
  assert.equal(canChangeMemberRole('sub_master', 'master', 'employee'), false);
});

console.log(`\nALL ${passed} UPGRADE WORKFLOW TESTS PASSED!`);
