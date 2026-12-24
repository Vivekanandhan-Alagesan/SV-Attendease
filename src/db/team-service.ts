import dayjs from 'dayjs';
import { asc, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  attendanceRecords,
  compOffTransactions,
  halfDayDeductions,
  holidayCalendar,
  lateArrivalRecords,
  leaveApplications,
  odApplications,
  policySettings,
  users,
} from './schema.ts';
import {
  calculateUserLedger,
  countWorkingDaysInMonth,
  getCycleWindowForDate,
  getPayCycleDates,
  getPayCycleKeyForDate,
  getPayCycleRange,
} from '../lib/policy-engine.ts';
import { getCanonicalInstitutionName, getOrgCatalogs } from './service.ts';
import { getUserCoordinatorsMap, listInstitutionsWithStats } from './upgrade-service.ts';
import { isLeaveApprovedStatus, isCoordinatorVisibleToViewer } from '../shared/workflow.ts';
import {
  canViewAllDepartments,
  canViewPendingApprovals,
  normalizeApprovalStatus,
  normalizeRole,
  type UserRole,
} from '../shared/rbac.ts';
import {
  DEFAULT_POLICY_SETTINGS,
  type HolidayDTO,
  type PendingUserDTO,
  type PolicySettingsDTO,
  type TeamAttendanceReadOnlyDTO,
  type TeamDailyTrendPoint,
  type TeamLeaveReadOnlyDTO,
  type TeamMemberDetailPayload,
  type TeamMemberRowDTO,
  type TeamOverviewPayload,
} from '../shared/types.ts';

function toSettingsDTO(row?: typeof policySettings.$inferSelect): PolicySettingsDTO {
  if (!row) return DEFAULT_POLICY_SETTINGS;
  return {
    id: row.id,
    institutionName: row.institutionName,
    employeeName: row.employeeName,
    employeeId: row.employeeId,
    morningStandardTime: row.morningStandardTime,
    grace1EndTime: row.grace1EndTime,
    grace1MonthlyLimit: row.grace1MonthlyLimit,
    grace2EndTime: row.grace2EndTime,
    grace2MonthlyLimit: row.grace2MonthlyLimit,
    eveningStandardTime: row.eveningStandardTime,
    elAnnualEntitlement: row.elAnnualEntitlement,
    elCycleStartMonth: row.elCycleStartMonth,
    elCycleStartDay: row.elCycleStartDay,
    elCycleEndMonth: row.elCycleEndMonth,
    elCycleEndDay: row.elCycleEndDay,
    clAnnualEntitlement: row.clAnnualEntitlement,
    clCycleStartMonth: row.clCycleStartMonth,
    clCycleStartDay: row.clCycleStartDay,
    clCycleEndMonth: row.clCycleEndMonth,
    clCycleEndDay: row.clCycleEndDay,
    monthlyLeaveLimit: row.monthlyLeaveLimit,
    compOffExpiryDays: row.compOffExpiryDays,
    weeklyOffSundays: row.weeklyOffSundays,
    weeklyOffFirstSaturday: row.weeklyOffFirstSaturday,
    weeklyOffThirdSaturday: row.weeklyOffThirdSaturday,
    weeklyOffSecondSaturday: row.weeklyOffSecondSaturday,
    weeklyOffFourthSaturday: row.weeklyOffFourthSaturday,
    weeklyOffFifthSaturday: row.weeklyOffFifthSaturday,
    geofenceEnabled: row.geofenceEnabled,
    campusName: row.campusName,
    campusLatitude: row.campusLatitude,
    campusLongitude: row.campusLongitude,
    geofenceRadiusMeters: row.geofenceRadiusMeters,
    geofenceMaxAccuracyMeters: row.geofenceMaxAccuracyMeters,
  };
}

function computeCompOffAvailable(
  rows: Array<typeof compOffTransactions.$inferSelect>,
  today: string,
): number {
  let earned = 0;
  let used = 0;
  for (const co of rows) {
    if (co.transactionType === 'EARN') {
      const expired = co.expiryDate ? co.expiryDate < today : false;
      if (co.status === 'Confirmed' && !expired) earned += co.days;
      else if (co.status === 'Used') earned += co.days;
    } else if (co.transactionType === 'USE' && co.status !== 'Rejected') {
      used += co.days;
    }
  }
  return Math.max(0, Number((earned - used).toFixed(2)));
}

/**
 * STRICTLY READ-ONLY team attendance & leave monitoring aggregation.
 * Never mutates, approves, rejects, or deletes any teammate's records.
 */
export async function getTeamOverview(params: {
  selectedDate?: string;
  selectedMonth?: string;
  viewerRole: UserRole;
  viewerDepartment: string;
  viewerInstitutionId?: number | null;
  institutionIdFilter?: number | null;
}): Promise<TeamOverviewPayload> {
  const selectedDate =
    params.selectedDate && /^\d{4}-\d{2}-\d{2}$/.test(params.selectedDate)
      ? params.selectedDate
      : dayjs().format('YYYY-MM-DD');

  const selectedMonth =
    params.selectedMonth && /^\d{4}-\d{2}$/.test(params.selectedMonth)
      ? params.selectedMonth
      : getPayCycleKeyForDate(selectedDate);

  const { startDate: cycleStart, endDate: cycleEnd } = getPayCycleRange(selectedMonth);
  const viewerAllDepts = canViewAllDepartments(params.viewerRole);
  const viewerDeptNorm = params.viewerDepartment.trim().toLowerCase();
  const effectiveInstFilter =
    params.viewerRole === 'master'
      ? params.institutionIdFilter ?? null
      : params.viewerInstitutionId ?? null;

  const [
    rawUsers,
    allSettings,
    allAttendance,
    allLeaves,
    allOds,
    allCompOffs,
    allHolidays,
    catalogs,
    canonicalInstitution,
    institutionsList,
  ] = await Promise.all([
    db.select().from(users).where(eq(users.isActive, true)).orderBy(asc(users.displayName), asc(users.id)),
    db.select().from(policySettings),
    db.select().from(attendanceRecords).orderBy(desc(attendanceRecords.date)),
    db.select().from(leaveApplications).orderBy(desc(leaveApplications.startDate), desc(leaveApplications.id)),
    db.select({
      id: odApplications.id,
      userId: odApplications.userId,
      date: odApplications.date,
      endDate: odApplications.endDate,
      status: odApplications.status,
      organization: odApplications.organization,
    }).from(odApplications),
    db.select().from(compOffTransactions),
    db.select().from(holidayCalendar),
    getOrgCatalogs(db),
    getCanonicalInstitutionName(db),
    params.viewerRole === 'master' ? listInstitutionsWithStats() : Promise.resolve([]),
  ]);

  const userCoordsMap = await getUserCoordinatorsMap(rawUsers.map((u) => u.id));

  const instScopedUsers = rawUsers.filter((u) => {
    if (!effectiveInstFilter) return true;
    return u.institutionId === effectiveInstFilter || !u.institutionId;
  });

  const approvedAll = instScopedUsers.filter((u) => normalizeApprovalStatus(u.approvalStatus) === 'approved');
  const allUsers = viewerAllDepts
    ? approvedAll
    : approvedAll.filter((u) => (u.department || '').trim().toLowerCase() === viewerDeptNorm);
  const visibleUserIds = new Set(allUsers.map((u) => u.id));

  const pendingUsers: PendingUserDTO[] = canViewPendingApprovals(params.viewerRole)
    ? instScopedUsers
        .filter((u) => normalizeApprovalStatus(u.approvalStatus) === 'pending')
        .filter((u) => viewerAllDepts || (u.department || '').trim().toLowerCase() === viewerDeptNorm)
        .map((u) => {
          const uCoords = userCoordsMap.get(u.id) ?? [];
          return {
            id: u.id,
            email: u.email,
            displayName: u.displayName || '',
            photoUrl: u.photoUrl,
            employeeId: u.employeeId || '',
            department: u.department || '',
            designation: u.designation || '',
            coordinator: u.coordinator || uCoords.map((c) => c.name).join(', '),
            coordinatorIds: uCoords.map((c) => c.id),
            coordinators: uCoords,
            mobileNumber: u.mobileNumber || '',
            officialEmail: u.officialEmail || '',
            personalEmail: u.personalEmail || '',
            institutionId: u.institutionId,
            institutionName: u.institutionName || canonicalInstitution,
            profileSubmitted: Boolean(u.profileSubmitted),
            approvalStatus: normalizeApprovalStatus(u.approvalStatus),
            createdAt: u.createdAt.toISOString(),
          };
        })
    : [];

  const settingsByUser = new Map<number, PolicySettingsDTO>();
  for (const s of allSettings) settingsByUser.set(s.userId, toSettingsDTO(s));

  const attendanceByUser = new Map<number, Array<typeof attendanceRecords.$inferSelect>>();
  for (const a of allAttendance) {
    const list = attendanceByUser.get(a.userId) ?? [];
    list.push(a);
    attendanceByUser.set(a.userId, list);
  }

  const leavesByUser = new Map<number, Array<typeof leaveApplications.$inferSelect>>();
  for (const l of allLeaves) {
    const list = leavesByUser.get(l.userId) ?? [];
    list.push(l);
    leavesByUser.set(l.userId, list);
  }

  const odsByUser = new Map<number, Array<{ id: number; userId: number; date: string; endDate: string; status: string; organization: string }>>();
  for (const o of allOds) {
    const list = odsByUser.get(o.userId) ?? [];
    list.push(o);
    odsByUser.set(o.userId, list);
  }

  const compByUser = new Map<number, Array<typeof compOffTransactions.$inferSelect>>();
  for (const c of allCompOffs) {
    const list = compByUser.get(c.userId) ?? [];
    list.push(c);
    compByUser.set(c.userId, list);
  }

  const holsListByUser = new Map<number, HolidayDTO[]>();
  const holsByUser = new Map<number, Map<string, HolidayDTO>>();
  for (const h of allHolidays) {
    const dto: HolidayDTO = {
      id: h.id,
      date: h.date,
      name: h.name,
      reason: h.reason,
      category: h.category as HolidayDTO['category'],
      isWorkingOverride: h.isWorkingOverride,
    };
    const arr = holsListByUser.get(h.userId) ?? [];
    arr.push(dto);
    holsListByUser.set(h.userId, arr);
    const m = holsByUser.get(h.userId) ?? new Map<string, HolidayDTO>();
    m.set(h.date, dto);
    holsByUser.set(h.userId, m);
  }

  const currentPayCycleKey = getPayCycleKeyForDate(dayjs().format('YYYY-MM-DD'));
  const cutoffDate = selectedMonth === currentPayCycleKey ? selectedDate : cycleEnd;

  const members: TeamMemberRowDTO[] = [];
  const deptSet = new Set<string>();

  let presentToday = 0;
  let graceOrLateToday = 0;
  let halfDayToday = 0;
  let onLeaveToday = 0;
  let onOdToday = 0;
  let compOffWorkedToday = 0;
  let notMarkedToday = 0;
  let attendancePctSum = 0;
  let totalMonthlyLop = 0;
  let totalMonthlyLeaves = 0;

  for (const u of allUsers) {
    const settings = settingsByUser.get(u.id) ?? DEFAULT_POLICY_SETTINGS;
    const dept = u.department || 'Administration';
    deptSet.add(dept);

    const uAtt = attendanceByUser.get(u.id) ?? [];
    const uLeaves = leavesByUser.get(u.id) ?? [];
    const uOds = odsByUser.get(u.id) ?? [];
    const uComp = compByUser.get(u.id) ?? [];
    const uHolMap = holsByUser.get(u.id) ?? new Map<string, HolidayDTO>();
    const uHolList = holsListByUser.get(u.id) ?? [];

    // Compute read-only live ledger in memory so 26th–25th pay cycle metrics are always accurate
    const sim = calculateUserLedger({
      settings,
      holidays: uHolList,
      attendance: uAtt.map((a) => ({
        date: a.date,
        morningTime: a.morningTime,
        eveningTime: a.eveningTime,
        notes: a.notes,
      })),
      leaves: uLeaves.map((l) => ({
        id: l.id,
        leaveType: l.leaveType as 'EL' | 'CL' | 'COMP_OFF',
        durationType: l.durationType as 'FULL' | 'HALF',
        halfDaySession: l.halfDaySession,
        startDate: l.startDate,
        endDate: l.endDate,
        reason: l.reason,
        status: l.status,
      })),
      ods: uOds.map((o) => ({
        id: o.id,
        date: o.date,
        endDate: o.endDate,
        status: o.status,
        organization: o.organization,
      })),
      referenceDate: selectedDate,
    });
    const uMonth = sim.monthlySummaries.find((m) => m.monthKey === selectedMonth);
    const uHalfDaysInCycle = sim.halfDayDeductions.filter((hd) => hd.date >= cycleStart && hd.date <= cycleEnd).length;

    const todayRec = uAtt.find((a) => a.date === selectedDate);
    const activeLeaveToday = uLeaves.find(
      (l) => isLeaveApprovedStatus(l.status) && selectedDate >= l.startDate && selectedDate <= l.endDate,
    );
    const activeOdToday = uOds.find(
      (o) => o.status === 'Approved' && selectedDate >= o.date && selectedDate <= (o.endDate || o.date),
    );

    let todayClassification = todayRec?.classification || 'Not Marked';
    if (activeOdToday) {
      todayClassification = 'OD';
    } else if (activeLeaveToday) {
      if (activeLeaveToday.leaveType === 'COMP_OFF') todayClassification = 'Comp-Off';
      else if (activeLeaveToday.durationType === 'HALF') todayClassification = todayRec ? todayRec.classification : 'Half-Day Absent';
      else if (activeLeaveToday.lopDays >= activeLeaveToday.totalDays && activeLeaveToday.totalDays > 0) todayClassification = 'LOP';
      else todayClassification = `Leave (${activeLeaveToday.leaveType})`;
    }

    const isLeave = Boolean(activeLeaveToday && activeLeaveToday.durationType === 'FULL');
    const isOd = Boolean(activeOdToday);

    if (isOd || todayClassification === 'OD') onOdToday++;
    else if (isLeave || todayClassification.startsWith('Leave') || todayClassification === 'LOP' || todayClassification === 'Comp-Off') onLeaveToday++;
    else if (todayClassification === 'Comp-Off Worked') compOffWorkedToday++;
    else if (todayClassification === 'Present') presentToday++;
    else if (todayClassification === 'Present with Grace' || todayClassification === 'Late Arrival') graceOrLateToday++;
    else if (todayClassification === 'Half-Day Present' || todayClassification === 'Half-Day Absent') halfDayToday++;
    else notMarkedToday++;

    const elWin = getCycleWindowForDate('EL', selectedDate, settings);
    const clWin = getCycleWindowForDate('CL', selectedDate, settings);
    const elCycle = sim.cycles.find((c) => c.cycleKey === elWin.cycleKey);
    const clCycle = sim.cycles.find((c) => c.cycleKey === clWin.cycleKey);

    const monthWorkInfo = countWorkingDaysInMonth(selectedMonth, settings, uHolMap, cutoffDate);
    const monthPresentDays = uMonth?.presentDays ?? 0;
    const monthAttendancePercent =
      monthWorkInfo.elapsedToDate > 0
        ? Math.min(100, Number(((monthPresentDays / monthWorkInfo.elapsedToDate) * 100).toFixed(1)))
        : 0;

    const monthElUsed = uMonth?.elUsed ?? 0;
    const monthClUsed = Number(((uMonth?.clFullUsed ?? 0) + (uMonth?.clHalfDeductions ?? 0)).toFixed(2));
    const monthLop = uMonth?.lopDays ?? 0;
    const grace1Used = uMonth?.grace1Count ?? 0;
    const grace2Used = uMonth?.grace2Count ?? 0;

    attendancePctSum += monthAttendancePercent;
    totalMonthlyLop += monthLop;
    totalMonthlyLeaves += Number((monthElUsed + monthClUsed).toFixed(2));

    members.push({
      id: u.id,
      email: u.email,
      displayName: u.displayName || settings.employeeName || u.email.split('@')[0] || 'Teammate',
      photoUrl: u.photoUrl,
      employeeId: u.employeeId || settings.employeeId,
      department: dept,
      designation: u.designation || '',
      coordinator: u.coordinator || (userCoordsMap.get(u.id) ?? []).map((c) => c.name).join(', '),
      coordinatorIds: (userCoordsMap.get(u.id) ?? []).map((c) => c.id),
      coordinators: userCoordsMap.get(u.id) ?? [],
      mobileNumber: u.mobileNumber || '',
      officialEmail: u.officialEmail || '',
      personalEmail: u.personalEmail || '',
      institutionId: u.institutionId,
      institutionName: u.institutionName || canonicalInstitution,
      role: normalizeRole(u.role),
      todayDate: selectedDate,
      todayMorningTime: todayRec?.morningTime ?? null,
      todayMorningStatus: todayRec?.morningStatus ?? null,
      todayMorningDistanceM: todayRec?.morningDistanceM ?? null,
      todayMorningLocationStatus: todayRec?.morningLocationStatus ?? null,
      todayEveningTime: todayRec?.eveningTime ?? null,
      todayEveningStatus: todayRec?.eveningStatus ?? null,
      todayEveningDistanceM: todayRec?.eveningDistanceM ?? null,
      todayEveningLocationStatus: todayRec?.eveningLocationStatus ?? null,
      todayClassification,
      monthPresentDays,
      monthOdDays: uMonth?.odDays ?? 0,
      monthElUsed,
      monthClUsed,
      monthLeaveLimit: settings.monthlyLeaveLimit,
      monthLop,
      monthAttendancePercent,
      availableEl: elCycle ? elCycle.availableDays : settings.elAnnualEntitlement,
      availableCl: clCycle ? clCycle.availableDays : settings.clAnnualEntitlement,
      availableCompOff: computeCompOffAvailable(uComp, selectedDate),
      remainingGrace1: Math.max(0, settings.grace1MonthlyLimit - grace1Used),
      grace1Limit: settings.grace1MonthlyLimit,
      remainingGrace2: Math.max(0, settings.grace2MonthlyLimit - grace2Used),
      grace2Limit: settings.grace2MonthlyLimit,
      lateCountMonth: uMonth?.lateCount ?? 0,
      halfDayCountMonth: uHalfDaysInCycle,
      onLeaveToday: isLeave,
      onOdToday: isOd,
    });
  }

  // Build daily trend across the full pay cycle (26th prev month – 25th selected month)
  const dailyTrend: TeamDailyTrendPoint[] = [];

  for (const ds of getPayCycleDates(selectedMonth)) {
    let p = 0;
    let gl = 0;
    let lv = 0;
    let od = 0;
    let um = 0;

    for (const u of allUsers) {
      const uAtt = attendanceByUser.get(u.id) ?? [];
      const uLeaves = leavesByUser.get(u.id) ?? [];
      const uOds = odsByUser.get(u.id) ?? [];
      const rec = uAtt.find((a) => a.date === ds);
      const hasOd = uOds.some((o) => o.status === 'Approved' && ds >= o.date && ds <= (o.endDate || o.date));
      const hasLv = uLeaves.some((l) => isLeaveApprovedStatus(l.status) && l.durationType === 'FULL' && ds >= l.startDate && ds <= l.endDate);

      if (hasOd || rec?.classification === 'OD') od++;
      else if (hasLv || rec?.classification === 'Full-Day Leave' || rec?.classification === 'LOP' || rec?.classification === 'Comp-Off') lv++;
      else if (rec?.classification === 'Present' || rec?.classification === 'Comp-Off Worked') p++;
      else if (rec?.classification === 'Present with Grace' || rec?.classification === 'Late Arrival' || rec?.classification === 'Half-Day Present' || rec?.classification === 'Half-Day Absent') gl++;
      else um++;
    }

    dailyTrend.push({
      day: dayjs(ds).format('DD MMM'),
      date: ds,
      Present: p,
      GraceOrLate: gl,
      Leave: lv,
      OD: od,
      Unmarked: um,
    });
  }

  const userMap = new Map(allUsers.map((u) => [u.id, u]));

  const recentLeaves: TeamLeaveReadOnlyDTO[] = allLeaves
    .filter((l) => visibleUserIds.has(l.userId))
    .slice(0, 50)
    .map((l) => {
      const u = userMap.get(l.userId);
      const s = settingsByUser.get(l.userId);
      return {
        id: l.id,
        memberId: l.userId,
        memberName: u?.displayName || s?.employeeName || u?.email || 'Teammate',
        employeeId: u?.employeeId || s?.employeeId || '',
        department: u?.department || 'Administration',
        leaveType: l.leaveType as 'EL' | 'CL' | 'COMP_OFF',
        durationType: l.durationType as 'FULL' | 'HALF',
        halfDaySession: l.halfDaySession,
        startDate: l.startDate,
        endDate: l.endDate,
        totalDays: l.totalDays,
        chargedDays: l.chargedDays,
        lopDays: l.lopDays,
        reason: l.reason,
        status: l.status,
      };
    });

  const recentAttendance: TeamAttendanceReadOnlyDTO[] = allAttendance
    .filter((a) => visibleUserIds.has(a.userId) && a.date >= cycleStart && a.date <= cycleEnd)
    .slice(0, 120)
    .map((a) => {
      const u = userMap.get(a.userId);
      const s = settingsByUser.get(a.userId);
      return {
        id: a.id,
        memberId: a.userId,
        memberName: u?.displayName || s?.employeeName || u?.email || 'Teammate',
        employeeId: u?.employeeId || s?.employeeId || '',
        department: u?.department || 'Administration',
        date: a.date,
        morningTime: a.morningTime,
        morningStatus: a.morningStatus,
        morningLat: a.morningLat,
        morningLng: a.morningLng,
        morningAccuracyM: a.morningAccuracyM,
        morningDistanceM: a.morningDistanceM,
        morningLocationStatus: a.morningLocationStatus,
        eveningTime: a.eveningTime,
        eveningStatus: a.eveningStatus,
        eveningLat: a.eveningLat,
        eveningLng: a.eveningLng,
        eveningAccuracyM: a.eveningAccuracyM,
        eveningDistanceM: a.eveningDistanceM,
        eveningLocationStatus: a.eveningLocationStatus,
        classification: a.classification,
        notes: a.notes,
      };
    });

  const totalMembers = members.length;

  return {
    selectedDate,
    selectedMonth,
    summary: {
      totalMembers,
      presentToday,
      graceOrLateToday,
      halfDayToday,
      onLeaveToday,
      onOdToday,
      compOffWorkedToday,
      notMarkedToday,
      avgMonthlyAttendancePercent:
        totalMembers > 0 ? Number((attendancePctSum / totalMembers).toFixed(1)) : 0,
      totalMonthlyLop: Number(totalMonthlyLop.toFixed(2)),
      totalMonthlyLeaves: Number(totalMonthlyLeaves.toFixed(2)),
    },
    members,
    dailyTrend,
    recentLeaves,
    recentAttendance,
    pendingUsers,
    departments: Array.from(deptSet).sort(),
    selectedInstitutionId: effectiveInstFilter,
    institutions: institutionsList,
    departmentCatalog: catalogs.departments,
    designationCatalog: catalogs.designations,
    coordinatorCatalog: catalogs.coordinators.filter((c) =>
      isCoordinatorVisibleToViewer({
        coordinator: {
          id: c.id,
          department: c.department,
          scope: (c as { scope?: string }).scope ?? 'department',
          isActive: c.isActive,
        },
        viewerRole: params.viewerRole,
        viewerDepartment: params.viewerDepartment,
      }),
    ),
    viewerRole: params.viewerRole,
    viewerDepartment: params.viewerDepartment,
    viewerInstitutionId: params.viewerInstitutionId ?? null,
  };
}

/**
 * Department-scoped single teammate detail drill-down for authorized roles.
 */
export async function getTeamMemberDetail(
  memberId: number,
  monthKey: string,
  referenceDate: string,
  viewerRole: UserRole,
  viewerDepartment: string,
  viewerInstitutionId?: number | null,
): Promise<TeamMemberDetailPayload | null> {
  const overview = await getTeamOverview({
    selectedDate: referenceDate,
    selectedMonth: monthKey,
    viewerRole,
    viewerDepartment,
    viewerInstitutionId,
  });
  const member = overview.members.find((m) => m.id === memberId);
  if (!member) return null;

  const { startDate: cycleStart, endDate: cycleEnd } = getPayCycleRange(monthKey);

  const [attRows, leaveRows, odRows, lateRows, halfRows] = await Promise.all([
    db.select().from(attendanceRecords).where(eq(attendanceRecords.userId, memberId)).orderBy(desc(attendanceRecords.date)),
    db.select().from(leaveApplications).where(eq(leaveApplications.userId, memberId)).orderBy(desc(leaveApplications.startDate), desc(leaveApplications.id)),
    db.select({
      id: odApplications.id,
      date: odApplications.date,
      endDate: odApplications.endDate,
      organization: odApplications.organization,
      location: odApplications.location,
      reason: odApplications.reason,
      status: odApplications.status,
      approvalReference: odApplications.approvalReference,
    }).from(odApplications).where(eq(odApplications.userId, memberId)).orderBy(desc(odApplications.date)),
    db.select().from(lateArrivalRecords).where(eq(lateArrivalRecords.userId, memberId)).orderBy(desc(lateArrivalRecords.date)),
    db.select().from(halfDayDeductions).where(eq(halfDayDeductions.userId, memberId)).orderBy(desc(halfDayDeductions.date)),
  ]);

  return {
    member,
    monthKey,
    attendance: attRows
      .filter((a) => a.date >= cycleStart && a.date <= cycleEnd)
      .map((a) => ({
        id: a.id,
        date: a.date,
        morningTime: a.morningTime,
        morningStatus: a.morningStatus,
        morningLat: a.morningLat,
        morningLng: a.morningLng,
        morningAccuracyM: a.morningAccuracyM,
        morningDistanceM: a.morningDistanceM,
        morningLocationStatus: a.morningLocationStatus,
        eveningTime: a.eveningTime,
        eveningStatus: a.eveningStatus,
        eveningLat: a.eveningLat,
        eveningLng: a.eveningLng,
        eveningAccuracyM: a.eveningAccuracyM,
        eveningDistanceM: a.eveningDistanceM,
        eveningLocationStatus: a.eveningLocationStatus,
        classification: a.classification,
        workedOnHoliday: a.workedOnHoliday,
        notes: a.notes,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      })),
    leaves: leaveRows.map((l) => ({
      id: l.id,
      leaveType: l.leaveType as 'EL' | 'CL' | 'COMP_OFF',
      durationType: l.durationType as 'FULL' | 'HALF',
      halfDaySession: l.halfDaySession as 'MORNING' | 'AFTERNOON' | null,
      startDate: l.startDate,
      endDate: l.endDate,
      totalDays: l.totalDays,
      chargedDays: l.chargedDays,
      lopDays: l.lopDays,
      reason: l.reason,
      status: l.status as 'Approved' | 'Cancelled',
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
    })),
    odApplications: odRows,
    lateArrivals: lateRows
      .filter((r) => r.date >= cycleStart && r.date <= cycleEnd)
      .map((r) => ({
      id: r.id,
      date: r.date,
      monthKey: r.monthKey,
      arrivalTime: r.arrivalTime,
      category: r.category as 'Grace1' | 'Grace2' | 'Late',
      sequenceNumber: r.sequenceNumber,
      minutesLate: r.minutesLate,
      penaltyTriggered: r.penaltyTriggered,
      penaltyAppliedTo: r.penaltyAppliedTo,
    })),
    halfDayDeductions: halfRows
      .filter((d) => d.date >= cycleStart && d.date <= cycleEnd)
      .map((d) => ({
        id: d.id,
        date: d.date,
        sourceType: d.sourceType,
        sourceKey: d.sourceKey,
        amount: d.amount,
        deductedFrom: d.deductedFrom,
        clAmount: d.clAmount,
        lopAmount: d.lopAmount,
        reason: d.reason,
        createdAt: d.createdAt.toISOString(),
      })),
  };
}
