import type { ApprovalStatus, UserRole } from './rbac.ts';

export const DEFAULT_INSTITUTION_NAME =
  'Vel Tech Multi Tech Dr Rangarajan Dr Sakunthala Engineering College (Autonomous)';

export interface InstitutionDTO {
  id: number;
  name: string;
  code: string;
  campusName: string;
  campusLatitude: number | null;
  campusLongitude: number | null;
  geofenceRadiusMeters: number;
  geofenceMaxAccuracyMeters: number;
  geofenceHysteresisMeters: number;
  geofenceEnabled: boolean;
  timezone: string;
  isActive: boolean;
  activeSubMaster?: {
    assignmentId: number;
    userId: number;
    displayName: string;
    email: string;
    employeeId: string;
    assignedAt: string;
  } | null;
  memberCount?: number;
  departmentCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface SubMasterAssignmentDTO {
  id: number;
  institutionId: number;
  institutionName: string;
  userId: number;
  displayName: string;
  email: string;
  employeeId: string;
  isActive: boolean;
  assignedByUserId: number | null;
  assignedAt: string;
  deactivatedAt: string | null;
}

export interface OrgCatalogItemDTO {
  id: number;
  name: string;
  description: string;
  institutionId?: number | null;
  isActive: boolean;
  memberCount?: number;
}

export interface CoordinatorCatalogItemDTO {
  id: number;
  name: string;
  department: string;
  description: string;
  scope?: 'department' | 'institution' | 'global' | 'office_only' | string;
  institutionId?: number | null;
  createdByRole?: string | null;
  isActive: boolean;
  memberCount?: number;
}

export interface UserCoordinatorDTO {
  id: number;
  name: string;
  department: string;
  scope?: string;
  isActive: boolean;
}

export interface PendingUserDTO {
  id: number;
  email: string;
  displayName: string;
  photoUrl: string | null;
  employeeId: string;
  department: string;
  designation: string;
  coordinator: string;
  coordinatorIds?: number[];
  coordinators?: UserCoordinatorDTO[];
  mobileNumber: string;
  officialEmail: string;
  personalEmail: string;
  institutionId?: number | null;
  institutionName: string;
  profileSubmitted: boolean;
  approvalStatus: ApprovalStatus;
  createdAt: string;
}

export interface AuthStatusPayload {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  employeeId: string;
  department: string;
  designation: string;
  coordinator: string;
  coordinatorIds?: number[];
  coordinators?: UserCoordinatorDTO[];
  mobileNumber: string;
  officialEmail: string;
  personalEmail: string;
  institutionId?: number | null;
  institutionName: string;
  profileSubmitted: boolean;
  profileSubmittedAt: string | null;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  departments: OrgCatalogItemDTO[];
  designations: OrgCatalogItemDTO[];
  institutions?: InstitutionDTO[];
}

export interface PolicySettingsDTO {
  id?: number;
  institutionName: string;
  institutionId?: number | null;
  employeeName: string;
  employeeId: string;
  department?: string;
  designation?: string;
  coordinator?: string;
  coordinatorIds?: number[];
  mobileNumber?: string;
  officialEmail?: string;
  personalEmail?: string;
  morningStandardTime: string; // HH:mm
  grace1EndTime: string; // HH:mm
  grace1MonthlyLimit: number;
  grace2EndTime: string; // HH:mm
  grace2MonthlyLimit: number;
  eveningStandardTime: string; // HH:mm
  elAnnualEntitlement: number;
  elCycleStartMonth: number;
  elCycleStartDay: number;
  elCycleEndMonth: number;
  elCycleEndDay: number;
  clAnnualEntitlement: number;
  clCycleStartMonth: number;
  clCycleStartDay: number;
  clCycleEndMonth: number;
  clCycleEndDay: number;
  monthlyLeaveLimit: number;
  compOffExpiryDays: number;
  weeklyOffSundays: boolean;
  weeklyOffFirstSaturday: boolean;
  weeklyOffThirdSaturday: boolean;
  weeklyOffSecondSaturday: boolean;
  weeklyOffFourthSaturday: boolean;
  weeklyOffFifthSaturday: boolean;
  geofenceEnabled: boolean;
  campusName: string;
  campusLatitude: number | null;
  campusLongitude: number | null;
  geofenceRadiusMeters: number;
  geofenceMaxAccuracyMeters: number;
  geofenceHysteresisMeters?: number;
}

export interface PunchLocationInput {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export interface CampusGeofenceConfigDTO {
  institutionId?: number | null;
  institutionName?: string;
  geofenceEnabled: boolean;
  campusName: string;
  campusLatitude: number | null;
  campusLongitude: number | null;
  geofenceRadiusMeters: number;
  geofenceMaxAccuracyMeters: number;
  geofenceHysteresisMeters?: number;
  timezone?: string;
}

export interface GeofenceEventDTO {
  id: number;
  userId: number;
  memberName?: string;
  employeeId?: string;
  institutionId: number | null;
  department: string;
  date: string;
  eventType: 'ENTER' | 'EXIT' | 'RE_ENTER' | 'AUTO_PUNCH_OUT' | 'MANUAL_CORRECTION' | string;
  eventTimestamp: string;
  eventTimeIst: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  distanceM: number | null;
  source: string;
  status: string;
  reconciledAt: string | null;
  reason: string;
  clientEventId: string | null;
  createdAt: string;
}

export interface DailyPermissionSummaryDTO {
  date: string;
  entitlementMinutes: number;
  totalExitMinutes: number;
  specialExemptMinutes: number;
  ordinaryConsumedMinutes: number;
  remainingMinutes: number;
  exitCount: number;
  returnCount: number;
  classification: 'Normal' | 'Half-Day Leave' | 'Full-Day Leave' | string;
  hasPendingExit: boolean;
  hasPendingRequest: boolean;
  autoPunchOutAt: string | null;
  reconciledAt: string | null;
  reconcileReason: string;
  windowStart: string;
  windowEnd: string;
}

export interface PermissionApplicationDTO {
  id: number;
  userId: number;
  memberName?: string;
  employeeId?: string;
  institutionId: number | null;
  department: string;
  date: string;
  permissionType: 'ORDINARY' | 'SPECIAL' | string;
  expectedExitTime: string;
  expectedReturnTime: string;
  category: string;
  description: string;
  proofFileName: string | null;
  proofMimeType: string | null;
  hasProof: boolean;
  status: 'PENDING' | 'GRANTED' | 'REJECTED' | 'SPECIAL_APPROVED' | string;
  approvedMinutes: number;
  varianceMinutes: number;
  reviewedByUserId: number | null;
  reviewedByName?: string | null;
  reviewedByRole: string | null;
  reviewedAt: string | null;
  remarks: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveApprovalHistoryDTO {
  id: number;
  leaveId: number;
  actorUserId: number | null;
  actorName?: string;
  actorRole: string;
  fromStatus: string;
  toStatus: string;
  action: string;
  remarks: string;
  meetingCompleted: boolean;
  createdAt: string;
}

export interface LeaveRevocationHistoryDTO {
  id: number;
  leaveId: number;
  revokedByUserId: number | null;
  revokedByName?: string;
  revokedByRole: string;
  reason: string;
  restoredDays: number;
  restoredLopDays: number;
  createdAt: string;
}

export interface NotificationDTO {
  id: number;
  recipientUserId: number;
  institutionId: number | null;
  department: string;
  eventType: string;
  title: string;
  message: string;
  relatedEntityType: string;
  relatedEntityId: string;
  isRead: boolean;
  createdAt: string;
}

export interface CoordinatorVisibilityRuleDTO {
  coordinatorId: number;
  coordinatorName: string;
  coordinatorDepartment: string;
  scope: string;
  departmentName: string;
  isVisible: boolean;
}

export interface DesignationVisibilityRuleDTO {
  designationId: number;
  designationName: string;
  departmentName: string;
  isVisible: boolean;
}

export const DEFAULT_POLICY_SETTINGS: PolicySettingsDTO = {
  institutionName: DEFAULT_INSTITUTION_NAME,
  employeeName: '',
  employeeId: '',
  morningStandardTime: '08:00',
  grace1EndTime: '08:03',
  grace1MonthlyLimit: 3,
  grace2EndTime: '08:10',
  grace2MonthlyLimit: 3,
  eveningStandardTime: '15:30',
  elAnnualEntitlement: 12,
  elCycleStartMonth: 1,
  elCycleStartDay: 1,
  elCycleEndMonth: 12,
  elCycleEndDay: 31,
  clAnnualEntitlement: 12,
  clCycleStartMonth: 7,
  clCycleStartDay: 1,
  clCycleEndMonth: 6,
  clCycleEndDay: 30,
  monthlyLeaveLimit: 4,
  compOffExpiryDays: 90,
  weeklyOffSundays: true,
  weeklyOffFirstSaturday: true,
  weeklyOffThirdSaturday: true,
  weeklyOffSecondSaturday: false,
  weeklyOffFourthSaturday: false,
  weeklyOffFifthSaturday: false,
  geofenceEnabled: false,
  campusName: 'Main Campus',
  campusLatitude: null,
  campusLongitude: null,
  geofenceRadiusMeters: 200,
  geofenceMaxAccuracyMeters: 150,
  geofenceHysteresisMeters: 25,
};

export interface HolidayDTO {
  id?: number;
  date: string;
  name: string;
  reason: string;
  category:
    | 'Government Holiday'
    | 'Institutional Holiday'
    | 'Sudden Holiday'
    | 'Compensatory Holiday'
    | 'Weekly Off'
    | 'Other';
  isWorkingOverride: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AttendanceRecordDTO {
  id: number;
  date: string;
  morningTime: string | null;
  morningStatus: string | null;
  morningLat?: number | null;
  morningLng?: number | null;
  morningAccuracyM?: number | null;
  morningDistanceM?: number | null;
  morningLocationStatus?: string | null;
  eveningTime: string | null;
  eveningStatus: string | null;
  eveningLat?: number | null;
  eveningLng?: number | null;
  eveningAccuracyM?: number | null;
  eveningDistanceM?: number | null;
  eveningLocationStatus?: string | null;
  classification: string;
  workedOnHoliday: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveApplicationDTO {
  id: number;
  userId?: number;
  memberName?: string;
  employeeId?: string;
  department?: string;
  institutionId?: number | null;
  leaveType: 'EL' | 'CL' | 'COMP_OFF';
  durationType: 'FULL' | 'HALF';
  halfDaySession: 'MORNING' | 'AFTERNOON' | null;
  startDate: string;
  endDate: string;
  totalDays: number;
  chargedDays: number;
  lopDays: number;
  reason: string;
  status: string;
  hodDecisionBy?: number | null;
  hodDecisionAt?: string | null;
  hodRemarks?: string;
  hodMeetingCompleted?: boolean;
  hodMeetingAt?: string | null;
  principalDecisionBy?: number | null;
  principalDecisionAt?: string | null;
  principalRemarks?: string;
  principalMeetingCompleted?: boolean;
  principalMeetingAt?: string | null;
  revokedByUserId?: number | null;
  revokedAt?: string | null;
  revocationReason?: string;
  revocationRestored?: boolean;
  history?: LeaveApprovalHistoryDTO[];
  revocation?: LeaveRevocationHistoryDTO | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveTransactionDTO {
  id: number;
  date: string;
  cycleKey: string;
  leaveType: string;
  transactionKind: string;
  amount: number;
  sourceType: string;
  sourceKey: string;
  description: string;
  createdAt: string;
}

export interface LeaveCycleBalanceDTO {
  id?: number;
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

export interface MonthlyLeaveSummaryDTO {
  id?: number;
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

export interface LateArrivalRecordDTO {
  id: number;
  date: string;
  monthKey: string;
  arrivalTime: string;
  category: 'Grace1' | 'Grace2' | 'Late';
  sequenceNumber: number;
  minutesLate: number;
  penaltyTriggered: boolean;
  penaltyAppliedTo: string | null;
}

export interface HalfDayDeductionDTO {
  id: number;
  date: string;
  sourceType: string;
  sourceKey: string;
  amount: number;
  deductedFrom: string;
  clAmount: number;
  lopAmount: number;
  reason: string;
  createdAt: string;
}

export interface ODApplicationDTO {
  id: number;
  date: string;
  endDate: string;
  organization: string;
  location: string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  approvalReference: string;
  proofFileName: string | null;
  proofMimeType: string | null;
  hasProof: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CompOffTransactionDTO {
  id: number;
  transactionType: 'EARN' | 'USE';
  workDate: string;
  linkedEarnId: number | null;
  days: number;
  status: 'Pending' | 'Confirmed' | 'Used' | 'Expired' | 'Rejected';
  reason: string;
  expiryDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogDTO {
  id: number;
  actorUserId?: number | null;
  actorName?: string;
  actorRole?: string | null;
  institutionId?: number | null;
  department?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  remarks?: string;
  previousState: unknown;
  newState: unknown;
  createdAt: string;
}

export interface BootstrapPayload {
  user: {
    id: number;
    uid: string;
    email: string;
    displayName: string;
    photoUrl: string | null;
    employeeId: string;
    department: string;
    designation: string;
    coordinator: string;
    coordinatorIds?: number[];
    coordinators?: UserCoordinatorDTO[];
    mobileNumber: string;
    officialEmail: string;
    personalEmail: string;
    institutionId?: number | null;
    institutionName: string;
    profileSubmitted: boolean;
    role: UserRole;
    approvalStatus: ApprovalStatus;
  };
  departmentsCatalog: OrgCatalogItemDTO[];
  designationsCatalog: OrgCatalogItemDTO[];
  coordinatorsCatalog: CoordinatorCatalogItemDTO[];
  institutionsCatalog?: InstitutionDTO[];
  settings: PolicySettingsDTO;
  currentDate: string;
  currentMonthKey: string;
  activeElCycle: LeaveCycleBalanceDTO;
  activeClCycle: LeaveCycleBalanceDTO;
  cycles: LeaveCycleBalanceDTO[];
  monthlySummaries: MonthlyLeaveSummaryDTO[];
  currentMonthSummary: MonthlyLeaveSummaryDTO;
  compOffSummary: {
    earned: number;
    pending: number;
    used: number;
    available: number;
    expired: number;
  };
  dashboardStats: {
    availableEl: number;
    availableCl: number;
    usedEl: number;
    usedCl: number;
    totalLop: number;
    availableCompOff: number;
    totalPresentDays: number;
    totalAbsentDays: number;
    totalHalfDays: number;
    lateArrivalCount: number;
    remainingGrace1: number;
    remainingGrace2: number;
    odDays: number;
    holidaysInMonth: number;
    monthlyAttendancePercent: number;
    workingDaysElapsedInMonth: number;
    monthlyElUsed: number;
    monthlyClUsed: number;
    monthlyHalfDayClDeductions: number;
    monthlyLop: number;
    monthlyLeaveLimit: number;
    monthlyLeaveUsed: number;
  };
  todayPermissionSummary?: DailyPermissionSummaryDTO;
  unreadNotificationCount?: number;
  attendance: AttendanceRecordDTO[];
  leaves: LeaveApplicationDTO[];
  transactions: LeaveTransactionDTO[];
  lateArrivals: LateArrivalRecordDTO[];
  halfDayDeductions: HalfDayDeductionDTO[];
  odApplications: ODApplicationDTO[];
  compOffTransactions: CompOffTransactionDTO[];
  holidays: HolidayDTO[];
  auditLogs: AuditLogDTO[];
}

export interface TeamMemberRowDTO {
  id: number;
  email: string;
  displayName: string;
  photoUrl: string | null;
  employeeId: string;
  department: string;
  designation: string;
  coordinator: string;
  coordinatorIds?: number[];
  coordinators?: UserCoordinatorDTO[];
  mobileNumber: string;
  officialEmail: string;
  personalEmail: string;
  institutionId?: number | null;
  institutionName: string;
  role: UserRole;
  todayDate: string;
  todayMorningTime: string | null;
  todayMorningStatus: string | null;
  todayMorningDistanceM?: number | null;
  todayMorningLocationStatus?: string | null;
  todayEveningTime: string | null;
  todayEveningStatus: string | null;
  todayEveningDistanceM?: number | null;
  todayEveningLocationStatus?: string | null;
  todayClassification: string;
  monthPresentDays: number;
  monthOdDays: number;
  monthElUsed: number;
  monthClUsed: number;
  monthLeaveLimit: number;
  monthLop: number;
  monthAttendancePercent: number;
  availableEl: number;
  availableCl: number;
  availableCompOff: number;
  remainingGrace1: number;
  grace1Limit: number;
  remainingGrace2: number;
  grace2Limit: number;
  lateCountMonth: number;
  halfDayCountMonth: number;
  onLeaveToday: boolean;
  onOdToday: boolean;
}

export interface TeamDailyTrendPoint {
  day: string;
  date: string;
  Present: number;
  GraceOrLate: number;
  Leave: number;
  OD: number;
  Unmarked: number;
}

export interface TeamLeaveReadOnlyDTO {
  id: number;
  memberId: number;
  memberName: string;
  employeeId: string;
  department: string;
  leaveType: 'EL' | 'CL' | 'COMP_OFF';
  durationType: 'FULL' | 'HALF';
  halfDaySession: string | null;
  startDate: string;
  endDate: string;
  totalDays: number;
  chargedDays: number;
  lopDays: number;
  reason: string;
  status: string;
}

export interface TeamAttendanceReadOnlyDTO {
  id: number;
  memberId: number;
  memberName: string;
  employeeId: string;
  department: string;
  date: string;
  morningTime: string | null;
  morningStatus: string | null;
  morningLat?: number | null;
  morningLng?: number | null;
  morningAccuracyM?: number | null;
  morningDistanceM?: number | null;
  morningLocationStatus?: string | null;
  eveningTime: string | null;
  eveningStatus: string | null;
  eveningLat?: number | null;
  eveningLng?: number | null;
  eveningAccuracyM?: number | null;
  eveningDistanceM?: number | null;
  eveningLocationStatus?: string | null;
  classification: string;
  notes: string;
}

export interface TeamOverviewPayload {
  selectedDate: string;
  selectedMonth: string;
  selectedInstitutionId?: number | null;
  summary: {
    totalMembers: number;
    presentToday: number;
    graceOrLateToday: number;
    halfDayToday: number;
    onLeaveToday: number;
    onOdToday: number;
    compOffWorkedToday: number;
    notMarkedToday: number;
    avgMonthlyAttendancePercent: number;
    totalMonthlyLop: number;
    totalMonthlyLeaves: number;
  };
  members: TeamMemberRowDTO[];
  dailyTrend: TeamDailyTrendPoint[];
  recentLeaves: TeamLeaveReadOnlyDTO[];
  recentAttendance: TeamAttendanceReadOnlyDTO[];
  pendingUsers: PendingUserDTO[];
  departments: string[];
  departmentCatalog: OrgCatalogItemDTO[];
  designationCatalog: OrgCatalogItemDTO[];
  coordinatorCatalog: CoordinatorCatalogItemDTO[];
  institutions?: InstitutionDTO[];
  viewerRole: UserRole;
  viewerDepartment: string;
  viewerInstitutionId?: number | null;
}

export interface TeamMemberDetailPayload {
  member: TeamMemberRowDTO;
  monthKey: string;
  attendance: AttendanceRecordDTO[];
  leaves: LeaveApplicationDTO[];
  odApplications: Array<{
    id: number;
    date: string;
    endDate: string;
    organization: string;
    location: string;
    reason: string;
    status: string;
    approvalReference: string;
  }>;
  lateArrivals: LateArrivalRecordDTO[];
  halfDayDeductions: HalfDayDeductionDTO[];
}

export interface StaffDirectoryMemberDTO {
  id: number;
  employeeId: string;
  displayName: string;
  mobileNumber: string;
  email: string;
  department: string;
  role: UserRole;
  coordinator: string;
  coordinatorIds?: number[];
  officialEmail: string;
  personalEmail: string;
}

export interface StaffDirectoryPayload {
  members: StaffDirectoryMemberDTO[];
  departments: string[];
  coordinators: Array<{ id?: number; name: string; department: string }>;
  roles: UserRole[];
}

export type NavModule =
  | 'team'
  | 'dashboard'
  | 'directory'
  | 'attendance'
  | 'permissions'
  | 'leaves'
  | 'approvals'
  | 'balances'
  | 'late'
  | 'halfday'
  | 'od'
  | 'compoff'
  | 'holidays'
  | 'history'
  | 'reports'
  | 'institutions'
  | 'audit'
  | 'settings';
