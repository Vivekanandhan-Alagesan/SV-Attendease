import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * 0. Institutions
 * Multi-institution registry managed strictly by Master.
 */
export const institutions = pgTable('institutions', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  code: text('code').notNull().unique(),
  campusName: text('campus_name').notNull().default('Main Campus'),
  campusLatitude: doublePrecision('campus_latitude'),
  campusLongitude: doublePrecision('campus_longitude'),
  geofenceRadiusMeters: integer('geofence_radius_meters').notNull().default(200),
  geofenceMaxAccuracyMeters: integer('geofence_max_accuracy_meters').notNull().default(150),
  geofenceHysteresisMeters: integer('geofence_hysteresis_meters').notNull().default(25),
  geofenceEnabled: boolean('geofence_enabled').notNull().default(false),
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 1. Users
 * Links Firebase Auth UID to employee profile.
 */
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  photoUrl: text('photo_url'),
  employeeId: text('employee_id').notNull().default(''),
  department: text('department').notNull().default(''),
  designation: text('designation').notNull().default(''),
  coordinator: text('coordinator').notNull().default(''),
  mobileNumber: text('mobile_number').notNull().default(''),
  officialEmail: text('official_email').notNull().default(''),
  personalEmail: text('personal_email').notNull().default(''),
  institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
  institutionName: text('institution_name')
    .notNull()
    .default('Vel Tech Multi Tech Dr Rangarajan Dr Sakunthala Engineering College (Autonomous)'),
  profileSubmitted: boolean('profile_submitted').notNull().default(false),
  profileSubmittedAt: timestamp('profile_submitted_at'),
  role: text('role').notNull().default('employee'), // 'master' | 'sub_master' | 'admin' | 'principal' | 'hr' | 'hod' | 'office_staff' | 'employee'
  isSubMasterActive: boolean('is_sub_master_active').notNull().default(false),
  approvalStatus: text('approval_status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
  approvedByUserId: integer('approved_by_user_id'),
  approvedByName: text('approved_by_name'),
  approvedAt: timestamp('approved_at'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 1b. Departments catalog (managed by Master account)
 */
export const departments = pgTable('departments', {
  id: serial('id').primaryKey(),
  institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 1c. Designations catalog (managed by Master account)
 */
export const designations = pgTable('designations', {
  id: serial('id').primaryKey(),
  institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 1d. Co-Ordinators catalog (managed by HoDs for their department, HR for Office, Admin, Sub Master, and Master)
 */
export const coordinators = pgTable(
  'coordinators',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    department: text('department').notNull(),
    scope: text('scope').notNull().default('department'), // 'department' | 'institution' | 'global' | 'office_only'
    createdByUserId: integer('created_by_user_id'),
    createdByRole: text('created_by_role'),
    description: text('description').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('coordinator_dept_name_idx').on(table.department, table.name)],
);

/**
 * 2. PolicySettings
 * Configurable HR policy parameters per user matching prompt defaults.
 */
export const policySettings = pgTable('policy_settings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  institutionName: text('institution_name')
    .notNull()
    .default('Vel Tech Multi Tech Dr Rangarajan Dr Sakunthala Engineering College (Autonomous)'),
  employeeName: text('employee_name').notNull().default(''),
  employeeId: text('employee_id').notNull().default(''),
  morningStandardTime: text('morning_standard_time').notNull().default('08:00'),
  grace1EndTime: text('grace1_end_time').notNull().default('08:03'),
  grace1MonthlyLimit: integer('grace1_monthly_limit').notNull().default(3),
  grace2EndTime: text('grace2_end_time').notNull().default('08:10'),
  grace2MonthlyLimit: integer('grace2_monthly_limit').notNull().default(3),
  eveningStandardTime: text('evening_standard_time').notNull().default('15:30'),
  elAnnualEntitlement: doublePrecision('el_annual_entitlement').notNull().default(12),
  elCycleStartMonth: integer('el_cycle_start_month').notNull().default(1),
  elCycleStartDay: integer('el_cycle_start_day').notNull().default(1),
  elCycleEndMonth: integer('el_cycle_end_month').notNull().default(12),
  elCycleEndDay: integer('el_cycle_end_day').notNull().default(31),
  clAnnualEntitlement: doublePrecision('cl_annual_entitlement').notNull().default(12),
  clCycleStartMonth: integer('cl_cycle_start_month').notNull().default(7),
  clCycleStartDay: integer('cl_cycle_start_day').notNull().default(1),
  clCycleEndMonth: integer('cl_cycle_end_month').notNull().default(6),
  clCycleEndDay: integer('cl_cycle_end_day').notNull().default(30),
  monthlyLeaveLimit: doublePrecision('monthly_leave_limit').notNull().default(4),
  compOffExpiryDays: integer('comp_off_expiry_days').notNull().default(90),
  weeklyOffSundays: boolean('weekly_off_sundays').notNull().default(true),
  weeklyOffFirstSaturday: boolean('weekly_off_first_saturday').notNull().default(true),
  weeklyOffThirdSaturday: boolean('weekly_off_third_saturday').notNull().default(true),
  weeklyOffSecondSaturday: boolean('weekly_off_second_saturday').notNull().default(false),
  weeklyOffFourthSaturday: boolean('weekly_off_fourth_saturday').notNull().default(false),
  weeklyOffFifthSaturday: boolean('weekly_off_fifth_saturday').notNull().default(false),
  geofenceEnabled: boolean('geofence_enabled').notNull().default(false),
  campusName: text('campus_name').notNull().default('Main Campus'),
  campusLatitude: doublePrecision('campus_latitude'),
  campusLongitude: doublePrecision('campus_longitude'),
  geofenceRadiusMeters: integer('geofence_radius_meters').notNull().default(200),
  geofenceMaxAccuracyMeters: integer('geofence_max_accuracy_meters').notNull().default(150),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 3. HolidayCalendar
 * Explicit holiday declarations and working-day overrides (e.g. a Sunday declared working).
 */
export const holidayCalendar = pgTable(
  'holiday_calendar',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    date: text('date').notNull(), // YYYY-MM-DD
    name: text('name').notNull(),
    reason: text('reason').notNull().default(''),
    category: text('category').notNull(), // Government Holiday | Institutional Holiday | Sudden Holiday | Compensatory Holiday | Weekly Off | Other
    isWorkingOverride: boolean('is_working_override').notNull().default(false), // true = explicitly declared working day overriding weekly off
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('holiday_user_date_idx').on(table.userId, table.date)],
);

/**
 * 4. AttendanceRecords
 * Twice-daily morning & evening punches and automatically computed daily classification.
 */
export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    date: text('date').notNull(), // YYYY-MM-DD
    morningTime: text('morning_time'), // HH:mm (24h)
    morningStatus: text('morning_status'), // Normal | Grace1 | Grace2 | Late | Absent | Not Marked
    morningLat: doublePrecision('morning_lat'),
    morningLng: doublePrecision('morning_lng'),
    morningAccuracyM: doublePrecision('morning_accuracy_m'),
    morningDistanceM: doublePrecision('morning_distance_m'),
    morningLocationStatus: text('morning_location_status'), // Verified | Recorded | Manual Edit | null
    eveningTime: text('evening_time'), // HH:mm (24h)
    eveningStatus: text('evening_status'), // Normal | Early Exit | Not Marked
    eveningLat: doublePrecision('evening_lat'),
    eveningLng: doublePrecision('evening_lng'),
    eveningAccuracyM: doublePrecision('evening_accuracy_m'),
    eveningDistanceM: doublePrecision('evening_distance_m'),
    eveningLocationStatus: text('evening_location_status'), // Verified | Recorded | Manual Edit | null
    classification: text('classification').notNull().default('Not Marked'),
    // Present | Present with Grace | Late Arrival | Half-Day Present | Half-Day Absent | Full-Day Leave | OD | Holiday | Weekly Off | Comp-Off Worked | LOP | Not Marked
    workedOnHoliday: boolean('worked_on_holiday').notNull().default(false),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('attendance_user_date_idx').on(table.userId, table.date)],
);

/**
 * 5. LeaveApplications
 * Full-day EL/CL, half-day CL, and Comp-Off leave applications.
 */
export const leaveApplications = pgTable('leave_applications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  leaveType: text('leave_type').notNull(), // EL | CL | COMP_OFF
  durationType: text('duration_type').notNull(), // FULL | HALF
  halfDaySession: text('half_day_session'), // MORNING | AFTERNOON | null
  startDate: text('start_date').notNull(), // YYYY-MM-DD
  endDate: text('end_date').notNull(), // YYYY-MM-DD
  totalDays: doublePrecision('total_days').notNull(), // working days covered
  chargedDays: doublePrecision('charged_days').notNull().default(0), // days charged to balance
  lopDays: doublePrecision('lop_days').notNull().default(0), // excess days classified as LOP
  reason: text('reason').notNull(),
  status: text('status').notNull().default('Approved'), // Two-level statuses + legacy 'Approved' | 'Cancelled'
  institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
  department: text('department').notNull().default(''),
  hodDecisionBy: integer('hod_decision_by'),
  hodDecisionAt: timestamp('hod_decision_at'),
  hodRemarks: text('hod_remarks').notNull().default(''),
  hodMeetingCompleted: boolean('hod_meeting_completed').notNull().default(false),
  hodMeetingAt: timestamp('hod_meeting_at'),
  principalDecisionBy: integer('principal_decision_by'),
  principalDecisionAt: timestamp('principal_decision_at'),
  principalRemarks: text('principal_remarks').notNull().default(''),
  principalMeetingCompleted: boolean('principal_meeting_completed').notNull().default(false),
  principalMeetingAt: timestamp('principal_meeting_at'),
  revokedByUserId: integer('revoked_by_user_id'),
  revokedAt: timestamp('revoked_at'),
  revocationReason: text('revocation_reason').notNull().default(''),
  revocationRestored: boolean('revocation_restored').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 6. LeaveTransactions
 * Immutable-style ledger entries for every leave allocation, expiry, deduction, reversal, and LOP record.
 */
export const leaveTransactions = pgTable(
  'leave_transactions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    date: text('date').notNull(), // YYYY-MM-DD
    cycleKey: text('cycle_key').notNull(), // e.g. EL-2026 or CL-2026-2027
    leaveType: text('leave_type').notNull(), // EL | CL | LOP | COMP_OFF
    transactionKind: text('transaction_kind').notNull(), // ALLOCATION | DEBIT | LOP | EXPIRY | REVERSAL
    amount: doublePrecision('amount').notNull(), // positive for credit, negative for debit, positive for LOP tracking
    sourceType: text('source_type').notNull(), // LEAVE_APP | LATE_PENALTY | EARLY_EXIT | CYCLE_RESET | CYCLE_EXPIRY
    sourceKey: text('source_key').notNull(), // unique idempotency key per user
    description: text('description').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('leave_tx_user_source_idx').on(table.userId, table.sourceKey)],
);

/**
 * 7. LeaveCycleBalances
 * Tracks each EL (Jan 1 - Dec 31) and CL (Jul 1 - Jun 30) cycle independently with no carry-forward.
 */
export const leaveCycleBalances = pgTable(
  'leave_cycle_balances',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    leaveType: text('leave_type').notNull(), // EL | CL
    cycleKey: text('cycle_key').notNull(), // EL-2026 | CL-2026-2027
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    entitlement: doublePrecision('entitlement').notNull(),
    usedDays: doublePrecision('used_days').notNull().default(0),
    halfDayDeductions: doublePrecision('half_day_deductions').notNull().default(0),
    availableDays: doublePrecision('available_days').notNull(),
    expiredDays: doublePrecision('expired_days').notNull().default(0),
    isClosed: boolean('is_closed').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('cycle_balance_user_key_idx').on(table.userId, table.cycleKey)],
);

/**
 * 8. MonthlyLeaveSummary
 * Per-month rollup tracking EL, CL, half-day deductions, permitted limit, and LOP.
 */
export const monthlyLeaveSummary = pgTable(
  'monthly_leave_summary',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    monthKey: text('month_key').notNull(), // YYYY-MM
    permittedLimit: doublePrecision('permitted_limit').notNull(),
    elUsed: doublePrecision('el_used').notNull().default(0),
    clFullUsed: doublePrecision('cl_full_used').notNull().default(0),
    clHalfDeductions: doublePrecision('cl_half_deductions').notNull().default(0),
    totalEligibleUsed: doublePrecision('total_eligible_used').notNull().default(0),
    lopDays: doublePrecision('lop_days').notNull().default(0),
    grace1Count: integer('grace1_count').notNull().default(0),
    grace2Count: integer('grace2_count').notNull().default(0),
    lateCount: integer('late_count').notNull().default(0),
    presentDays: doublePrecision('present_days').notNull().default(0),
    odDays: doublePrecision('od_days').notNull().default(0),
    holidayDays: integer('holiday_days').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('monthly_summary_user_month_idx').on(table.userId, table.monthKey)],
);

/**
 * 9. LateArrivalRecords
 * Separate tracking for Grace 1 (8:01–8:03), Grace 2 (8:04–8:10), and Late (>8:10) occurrences.
 */
export const lateArrivalRecords = pgTable(
  'late_arrival_records',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    date: text('date').notNull(), // YYYY-MM-DD
    monthKey: text('month_key').notNull(), // YYYY-MM
    arrivalTime: text('arrival_time').notNull(), // HH:mm
    category: text('category').notNull(), // Grace1 | Grace2 | Late
    sequenceNumber: integer('sequence_number').notNull(), // 1st, 2nd, 3rd, 4th... in category for that month
    minutesLate: integer('minutes_late').notNull(),
    penaltyTriggered: boolean('penalty_triggered').notNull().default(false),
    penaltyAppliedTo: text('penalty_applied_to'), // CL | LOP | null
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('late_user_date_idx').on(table.userId, table.date)],
);

/**
 * 10. HalfDayDeductions
 * Audit-ready record of every 0.5 CL (or 0.5 LOP if CL exhausted) deduction. Never EL.
 */
export const halfDayDeductions = pgTable(
  'half_day_deductions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    date: text('date').notNull(), // YYYY-MM-DD
    sourceType: text('source_type').notNull(), // HALF_DAY_LEAVE | GRACE1_EXHAUSTED | GRACE2_EXHAUSTED | LATE_ARRIVAL | EARLY_EXIT
    sourceKey: text('source_key').notNull(), // prevents duplicate deductions for same violation
    amount: doublePrecision('amount').notNull().default(0.5),
    deductedFrom: text('deducted_from').notNull(), // CL | LOP | SPLIT (CL+LOP not expected for 0.5, handles edge)
    clAmount: doublePrecision('cl_amount').notNull().default(0),
    lopAmount: doublePrecision('lop_amount').notNull().default(0),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('half_day_user_source_idx').on(table.userId, table.sourceKey)],
);

/**
 * 11. ODApplications
 * On-Duty applications with proof upload stored securely in DB (PDF/PNG/JPEG base64, max 2MB).
 */
export const odApplications = pgTable('od_applications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  date: text('date').notNull(), // YYYY-MM-DD
  endDate: text('end_date').notNull(), // YYYY-MM-DD
  organization: text('organization').notNull(),
  location: text('location').notNull().default(''),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('Pending'), // Pending | Approved | Rejected
  approvalReference: text('approval_reference').notNull().default(''),
  proofFileName: text('proof_file_name'),
  proofMimeType: text('proof_mime_type'),
  proofBase64: text('proof_base64'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 12. CompOffTransactions
 * Separate ledger for Comp-Off earned by working on holidays/weekly offs and consumed on working days.
 */
export const compOffTransactions = pgTable('comp_off_transactions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  transactionType: text('transaction_type').notNull(), // EARN | USE
  workDate: text('work_date').notNull(), // Date worked (for EARN) or date availed (for USE)
  linkedEarnId: integer('linked_earn_id'), // When USE consumes an EARN credit
  days: doublePrecision('days').notNull().default(1),
  status: text('status').notNull().default('Pending'), // Pending | Confirmed | Used | Expired | Rejected
  reason: text('reason').notNull(),
  expiryDate: text('expiry_date'), // YYYY-MM-DD for EARN credits
  sourceKey: text('source_key').unique(), // prevents duplicate pending credit on same holiday date
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 13. AuditLogs
 * Complete historical trail for every create, edit, cancel, override, and recalculation.
 */
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  actorUserId: integer('actor_user_id'),
  actorRole: text('actor_role'),
  institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
  department: text('department').notNull().default(''),
  entityType: text('entity_type').notNull(), // ATTENDANCE | LEAVE | PERMISSION | GEOFENCE | INSTITUTION | SUB_MASTER | COORDINATOR | VISIBILITY | OD | COMP_OFF | HOLIDAY | SETTINGS | CYCLE
  entityId: text('entity_id').notNull(),
  action: text('action').notNull(), // CREATE | UPDATE | DELETE | STATUS_CHANGE | RECALCULATE | CANCEL | REVOKE | HOLD | APPROVE | REJECT | ASSIGN
  summary: text('summary').notNull(),
  remarks: text('remarks').notNull().default(''),
  previousState: jsonb('previous_state'),
  newState: jsonb('new_state'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/**
 * 14. InstitutionSubMasters
 * Enforces EXACTLY ONE active Sub Master per institution via PostgreSQL partial unique index.
 */
export const institutionSubMasters = pgTable(
  'institution_sub_masters',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id')
      .references(() => institutions.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    isActive: boolean('is_active').notNull().default(true),
    assignedByUserId: integer('assigned_by_user_id'),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
    deactivatedAt: timestamp('deactivated_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('one_active_sub_master_per_institution_idx')
      .on(table.institutionId)
      .where(sql`${table.isActive} = true`),
  ],
);

/**
 * 15. UserCoordinators
 * Relational join table for checkbox multi-select Coordinator assignments.
 */
export const userCoordinators = pgTable(
  'user_coordinators',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    coordinatorId: integer('coordinator_id')
      .references(() => coordinators.id, { onDelete: 'cascade' })
      .notNull(),
    isActive: boolean('is_active').notNull().default(true),
    assignedByUserId: integer('assigned_by_user_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('user_coordinator_unique_idx').on(table.userId, table.coordinatorId)],
);

/**
 * 16. CoordinatorVisibility
 * Controls which coordinators are visible to each department's HoD.
 */
export const coordinatorVisibility = pgTable(
  'coordinator_visibility',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'cascade' }),
    coordinatorId: integer('coordinator_id')
      .references(() => coordinators.id, { onDelete: 'cascade' })
      .notNull(),
    departmentName: text('department_name').notNull(),
    isVisible: boolean('is_visible').notNull().default(true),
    updatedByUserId: integer('updated_by_user_id'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('coordinator_visibility_dept_idx').on(table.coordinatorId, table.departmentName),
  ],
);

/**
 * 17. DesignationVisibility
 * Controls which designations are visible to each department's HoD.
 */
export const designationVisibility = pgTable(
  'designation_visibility',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'cascade' }),
    designationId: integer('designation_id')
      .references(() => designations.id, { onDelete: 'cascade' })
      .notNull(),
    departmentName: text('department_name').notNull(),
    isVisible: boolean('is_visible').notNull().default(true),
    updatedByUserId: integer('updated_by_user_id'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('designation_visibility_dept_idx').on(table.designationId, table.departmentName),
  ],
);

/**
 * 18. GeofenceEvents
 * Chronological ENTER / EXIT / RE_ENTER / AUTO_PUNCH_OUT / MANUAL_CORRECTION event log.
 */
export const geofenceEvents = pgTable(
  'geofence_events',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
    department: text('department').notNull().default(''),
    date: text('date').notNull(), // YYYY-MM-DD in IST
    eventType: text('event_type').notNull(), // ENTER | EXIT | RE_ENTER | AUTO_PUNCH_OUT | MANUAL_CORRECTION
    eventTimestamp: timestamp('event_timestamp').notNull(),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    accuracyM: doublePrecision('accuracy_m'),
    distanceM: doublePrecision('distance_m'),
    source: text('source').notNull().default('AUTO_GPS'), // AUTO_GPS | MANUAL | ADMIN_CORRECTION
    status: text('status').notNull().default('RECORDED'), // RECORDED | PENDING_EXIT | RECONCILED | IGNORED_DUPLICATE | LOW_ACCURACY
    reconciledAt: timestamp('reconciled_at'),
    reason: text('reason').notNull().default(''),
    clientEventId: text('client_event_id'), // idempotency key for offline queue sync
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('geofence_client_event_unique_idx')
      .on(table.clientEventId)
      .where(sql`${table.clientEventId} IS NOT NULL`),
  ],
);

/**
 * 19. DailyPermissionSummaries
 * Daily cumulative permission usage within 08:15–15:25 IST and classification.
 */
export const dailyPermissionSummaries = pgTable(
  'daily_permission_summaries',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
    date: text('date').notNull(), // YYYY-MM-DD in IST
    entitlementMinutes: integer('entitlement_minutes').notNull().default(120),
    totalExitMinutes: integer('total_exit_minutes').notNull().default(0),
    specialExemptMinutes: integer('special_exempt_minutes').notNull().default(0),
    ordinaryConsumedMinutes: integer('ordinary_consumed_minutes').notNull().default(0),
    remainingMinutes: integer('remaining_minutes').notNull().default(120),
    exitCount: integer('exit_count').notNull().default(0),
    returnCount: integer('return_count').notNull().default(0),
    classification: text('classification').notNull().default('Normal'), // Normal | Half-Day Leave | Full-Day Leave
    hasPendingExit: boolean('has_pending_exit').notNull().default(false),
    hasPendingRequest: boolean('has_pending_request').notNull().default(false),
    autoPunchOutAt: timestamp('auto_punch_out_at'),
    reconciledAt: timestamp('reconciled_at'),
    reconcileReason: text('reconcile_reason').notNull().default(''),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('daily_perm_summary_user_date_idx').on(table.userId, table.date)],
);

/**
 * 20. PermissionApplications
 * Ordinary and Special Permission requests routed to department HoD.
 */
export const permissionApplications = pgTable('permission_applications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
  department: text('department').notNull().default(''),
  date: text('date').notNull(), // YYYY-MM-DD in IST
  permissionType: text('permission_type').notNull().default('ORDINARY'), // ORDINARY | SPECIAL
  expectedExitTime: text('expected_exit_time').notNull(), // HH:mm
  expectedReturnTime: text('expected_return_time').notNull(), // HH:mm
  category: text('category').notNull().default('General'), // College work | Placement | University work | Exam duties | Official meetings | Other
  description: text('description').notNull().default(''),
  proofFileName: text('proof_file_name'),
  proofMimeType: text('proof_mime_type'),
  proofBase64: text('proof_base64'),
  status: text('status').notNull().default('PENDING'), // PENDING | GRANTED | REJECTED | SPECIAL_APPROVED
  approvedMinutes: integer('approved_minutes').notNull().default(0),
  varianceMinutes: integer('variance_minutes').notNull().default(0),
  reviewedByUserId: integer('reviewed_by_user_id'),
  reviewedByRole: text('reviewed_by_role'),
  reviewedAt: timestamp('reviewed_at'),
  remarks: text('remarks').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * 21. LeaveApprovalHistory
 * Immutable timeline of every HoD and Principal action on a leave application.
 */
export const leaveApprovalHistory = pgTable('leave_approval_history', {
  id: serial('id').primaryKey(),
  leaveId: integer('leave_id')
    .references(() => leaveApplications.id, { onDelete: 'cascade' })
    .notNull(),
  actorUserId: integer('actor_user_id'),
  actorRole: text('actor_role').notNull(),
  fromStatus: text('from_status').notNull(),
  toStatus: text('to_status').notNull(),
  action: text('action').notNull(),
  remarks: text('remarks').notNull().default(''),
  meetingCompleted: boolean('meeting_completed').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/**
 * 22. LeaveRevocationHistory
 * Unique leave_id ensures Principal revocation restores leave balance AT MOST ONCE.
 */
export const leaveRevocationHistory = pgTable(
  'leave_revocation_history',
  {
    id: serial('id').primaryKey(),
    leaveId: integer('leave_id')
      .references(() => leaveApplications.id, { onDelete: 'cascade' })
      .notNull(),
    revokedByUserId: integer('revoked_by_user_id'),
    revokedByRole: text('revoked_by_role').notNull(),
    reason: text('reason').notNull(),
    restoredDays: doublePrecision('restored_days').notNull().default(0),
    restoredLopDays: doublePrecision('restored_lop_days').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('leave_revocation_unique_leave_idx').on(table.leaveId)],
);

/**
 * 23. NotificationRecords
 * Scoped in-app notifications for all attendance, permission, and leave workflow events.
 */
export const notificationRecords = pgTable('notification_records', {
  id: serial('id').primaryKey(),
  recipientUserId: integer('recipient_user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  institutionId: integer('institution_id').references(() => institutions.id, { onDelete: 'set null' }),
  department: text('department').notNull().default(''),
  eventType: text('event_type').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  relatedEntityType: text('related_entity_type').notNull().default(''),
  relatedEntityId: text('related_entity_id').notNull().default(''),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
