import dayjs from 'dayjs';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  attendanceRecords,
  auditLogs,
  compOffTransactions,
  coordinators,
  departments,
  designations,
  halfDayDeductions,
  holidayCalendar,
  lateArrivalRecords,
  leaveApplications,
  leaveCycleBalances,
  leaveTransactions,
  monthlyLeaveSummary,
  odApplications,
  policySettings,
  users,
} from './schema.ts';
import {
  calculateUserLedger,
  checkDayHoliday,
  countWorkingDaysInMonth,
  getCycleWindowForDate,
  getPayCycleKeyForDate,
} from '../lib/policy-engine.ts';
import {
  PRIMARY_OWNER_EMAIL,
  isPrimaryOwnerEmail,
  normalizeApprovalStatus,
  normalizeRole,
} from '../shared/rbac.ts';
import {
  DEFAULT_INSTITUTION_NAME,
  DEFAULT_POLICY_SETTINGS,
  type BootstrapPayload,
  type CampusGeofenceConfigDTO,
  type CoordinatorCatalogItemDTO,
  type HolidayDTO,
  type OrgCatalogItemDTO,
  type PolicySettingsDTO,
} from '../shared/types.ts';
import { isLeaveApprovedStatus } from '../shared/workflow.ts';
import {
  ensureDefaultInstitution,
  getLeaveApprovalHistoryMap,
  getLeaveRevocationMap,
  getOrComputeTodayPermissionSummary,
  getUserCoordinatorsMap,
  getUserNotifications,
  listInstitutionsWithStats,
} from './upgrade-service.ts';

type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

function sanitizeDbError(context: string, error: unknown): never {
  console.error(`[DB] ${context}:`, error);
  throw new Error('Unable to complete database operation. Please try again.', { cause: error });
}

export async function getCanonicalInstitutionName(executor: DbExecutor = db): Promise<string> {
  const [primaryOwner] = await executor
    .select({ institutionName: users.institutionName })
    .from(users)
    .where(sql`LOWER(${users.email}) = ${PRIMARY_OWNER_EMAIL}`)
    .limit(1);
  if (primaryOwner?.institutionName?.trim()) {
    return primaryOwner.institutionName.trim();
  }
  const [master] = await executor
    .select({ institutionName: users.institutionName })
    .from(users)
    .where(inArray(users.role, ['master', 'owner']))
    .orderBy(asc(users.id))
    .limit(1);
  const val = master?.institutionName?.trim();
  return val || DEFAULT_INSTITUTION_NAME;
}

export async function getOrCreateUser(params: {
  uid: string;
  email: string;
  displayName?: string;
  photoUrl?: string | null;
}) {
  try {
    const { uid, email, displayName = '', photoUrl = null } = params;
    const isInitialOwner = isPrimaryOwnerEmail(email);
    const canonicalInstitution = await getCanonicalInstitutionName(db);

    const [existing] = await db.select().from(users).where(eq(users.uid, uid));
    let user;
    if (existing) {
      const nextRole = isInitialOwner ? 'master' : normalizeRole(existing.role);
      const nextApprovalStatus = isInitialOwner
        ? 'approved'
        : normalizeApprovalStatus(existing.approvalStatus);
      const [updated] = await db
        .update(users)
        .set({
          email,
          displayName: existing.displayName || (isInitialOwner ? displayName || email.split('@')[0] || 'Master' : ''),
          photoUrl,
          institutionName: existing.institutionName?.trim() || canonicalInstitution,
          role: nextRole,
          approvalStatus: nextApprovalStatus,
          ...(isInitialOwner && !existing.profileSubmitted
            ? { profileSubmitted: true, profileSubmittedAt: existing.createdAt }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, existing.id))
        .returning();
      user = updated;
    } else {
      const [inserted] = await db
        .insert(users)
        .values({
          uid,
          email,
          displayName: isInitialOwner ? displayName || email.split('@')[0] || 'Master' : '',
          photoUrl,
          institutionName: canonicalInstitution,
          employeeId: '',
          department: isInitialOwner ? 'Administration' : '',
          designation: isInitialOwner ? 'Master' : '',
          coordinator: '',
          profileSubmitted: isInitialOwner,
          profileSubmittedAt: isInitialOwner ? new Date() : null,
          role: isInitialOwner ? 'master' : 'employee',
          approvalStatus: isInitialOwner ? 'approved' : 'pending',
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email,
            photoUrl,
            updatedAt: new Date(),
          },
        })
        .returning();
      user = inserted;
    }

    // Ensure default PolicySettings exist for this user
    await db
      .insert(policySettings)
      .values({
        userId: user.id,
        institutionName: canonicalInstitution,
        employeeName: user.displayName || '',
        employeeId: user.employeeId || '',
      })
      .onConflictDoNothing();

    return user;
  } catch (error) {
    sanitizeDbError('getOrCreateUser', error);
  }
}

export async function logAudit(
  tx: DbExecutor,
  params: {
    userId: number;
    actorUserId?: number | null;
    actorRole?: string | null;
    institutionId?: number | null;
    department?: string | null;
    entityType: string;
    entityId: string | number;
    action: string;
    summary: string;
    remarks?: string;
    previousState?: unknown;
    newState?: unknown;
  },
) {
  await tx.insert(auditLogs).values({
    userId: params.userId,
    actorUserId: params.actorUserId ?? params.userId,
    actorRole: params.actorRole ?? null,
    institutionId: params.institutionId ?? null,
    department: params.department ?? '',
    entityType: params.entityType,
    entityId: String(params.entityId),
    action: params.action,
    summary: params.summary,
    remarks: params.remarks ?? '',
    previousState: params.previousState ?? null,
    newState: params.newState ?? null,
  });
}

function settingsRowToDTO(row: typeof policySettings.$inferSelect): PolicySettingsDTO {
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

/**
 * Load the canonical campus geofence configuration from the workspace owner's policy settings.
 * Enforced uniformly for all teammates so members cannot disable or shift the campus boundary.
 */
export async function getCampusGeofenceConfig(
  executor: DbExecutor = db,
): Promise<CampusGeofenceConfigDTO> {
  let [owner] = await executor
    .select({ id: users.id })
    .from(users)
    .where(sql`LOWER(${users.email}) = ${PRIMARY_OWNER_EMAIL}`)
    .limit(1);

  if (!owner) {
    [owner] = await executor
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.role, ['master', 'owner']))
      .orderBy(asc(users.id))
      .limit(1);
  }

  if (!owner) {
    return {
      geofenceEnabled: false,
      campusName: DEFAULT_POLICY_SETTINGS.campusName,
      campusLatitude: null,
      campusLongitude: null,
      geofenceRadiusMeters: DEFAULT_POLICY_SETTINGS.geofenceRadiusMeters,
      geofenceMaxAccuracyMeters: DEFAULT_POLICY_SETTINGS.geofenceMaxAccuracyMeters,
    };
  }

  const [row] = await executor
    .select({
      geofenceEnabled: policySettings.geofenceEnabled,
      campusName: policySettings.campusName,
      campusLatitude: policySettings.campusLatitude,
      campusLongitude: policySettings.campusLongitude,
      geofenceRadiusMeters: policySettings.geofenceRadiusMeters,
      geofenceMaxAccuracyMeters: policySettings.geofenceMaxAccuracyMeters,
    })
    .from(policySettings)
    .where(eq(policySettings.userId, owner.id))
    .limit(1);

  if (!row) {
    return {
      geofenceEnabled: false,
      campusName: DEFAULT_POLICY_SETTINGS.campusName,
      campusLatitude: null,
      campusLongitude: null,
      geofenceRadiusMeters: DEFAULT_POLICY_SETTINGS.geofenceRadiusMeters,
      geofenceMaxAccuracyMeters: DEFAULT_POLICY_SETTINGS.geofenceMaxAccuracyMeters,
    };
  }

  return {
    geofenceEnabled: row.geofenceEnabled,
    campusName: row.campusName,
    campusLatitude: row.campusLatitude,
    campusLongitude: row.campusLongitude,
    geofenceRadiusMeters: row.geofenceRadiusMeters,
    geofenceMaxAccuracyMeters: row.geofenceMaxAccuracyMeters,
  };
}

export async function getOrgCatalogs(executor: DbExecutor = db): Promise<{
  departments: OrgCatalogItemDTO[];
  designations: OrgCatalogItemDTO[];
  coordinators: CoordinatorCatalogItemDTO[];
}> {
  const [deptRows, desigRows, coordRows, userRows] = await Promise.all([
    executor.select().from(departments).orderBy(asc(departments.name)),
    executor.select().from(designations).orderBy(asc(designations.name)),
    executor.select().from(coordinators).orderBy(asc(coordinators.department), asc(coordinators.name)),
    executor
      .select({
        department: users.department,
        designation: users.designation,
        coordinator: users.coordinator,
      })
      .from(users),
  ]);

  const deptCounts = new Map<string, number>();
  const desigCounts = new Map<string, number>();
  const coordCounts = new Map<string, number>();
  for (const u of userRows) {
    const dk = (u.department || '').trim().toLowerCase();
    const sk = (u.designation || '').trim().toLowerCase();
    const ck = (u.coordinator || '').trim().toLowerCase();
    if (dk) deptCounts.set(dk, (deptCounts.get(dk) ?? 0) + 1);
    if (sk) desigCounts.set(sk, (desigCounts.get(sk) ?? 0) + 1);
    if (dk && ck) {
      const key = `${dk}::${ck}`;
      coordCounts.set(key, (coordCounts.get(key) ?? 0) + 1);
    }
  }

  return {
    departments: deptRows.map((d) => ({
      id: d.id,
      institutionId: d.institutionId,
      name: d.name,
      description: d.description,
      isActive: d.isActive,
      memberCount: deptCounts.get(d.name.trim().toLowerCase()) ?? 0,
    })),
    designations: desigRows.map((d) => ({
      id: d.id,
      institutionId: d.institutionId,
      name: d.name,
      description: d.description,
      isActive: d.isActive,
      memberCount: desigCounts.get(d.name.trim().toLowerCase()) ?? 0,
    })),
    coordinators: coordRows.map((c) => ({
      id: c.id,
      institutionId: c.institutionId,
      name: c.name,
      department: c.department,
      scope: c.scope,
      createdByRole: c.createdByRole,
      description: c.description,
      isActive: c.isActive,
      memberCount: coordCounts.get(`${c.department.trim().toLowerCase()}::${c.name.trim().toLowerCase()}`) ?? 0,
    })),
  };
}

/**
 * Recompute all derived tables for a user inside an atomic database transaction.
 * Guarantees zero duplicate deductions and 100% consistent balances after any edit.
 */
export async function recomputeUserLedgerInTx(
  tx: DbExecutor,
  userId: number,
  referenceDate: string,
) {
  // Serialize concurrent ledger recalculations for the same user inside PostgreSQL
  // (automatically released when the transaction commits or rolls back).
  await tx.execute(sql`SELECT pg_advisory_xact_lock(CAST(${userId} AS bigint))`);

  const [settingsRow] = await tx
    .select()
    .from(policySettings)
    .where(eq(policySettings.userId, userId));

  const settings: PolicySettingsDTO = settingsRow
    ? settingsRowToDTO(settingsRow)
    : DEFAULT_POLICY_SETTINGS;

  const holidaysRows = await tx
    .select()
    .from(holidayCalendar)
    .where(eq(holidayCalendar.userId, userId))
    .orderBy(asc(holidayCalendar.date));

  const attendanceRows = await tx
    .select()
    .from(attendanceRecords)
    .where(eq(attendanceRecords.userId, userId))
    .orderBy(asc(attendanceRecords.date));

  const leaveRows = await tx
    .select()
    .from(leaveApplications)
    .where(eq(leaveApplications.userId, userId))
    .orderBy(asc(leaveApplications.startDate), asc(leaveApplications.id));

  const odRows = await tx
    .select({
      id: odApplications.id,
      date: odApplications.date,
      endDate: odApplications.endDate,
      status: odApplications.status,
      organization: odApplications.organization,
    })
    .from(odApplications)
    .where(eq(odApplications.userId, userId))
    .orderBy(asc(odApplications.date));

  const holidaysDTO: HolidayDTO[] = holidaysRows.map((h) => ({
    id: h.id,
    date: h.date,
    name: h.name,
    reason: h.reason,
    category: h.category as HolidayDTO['category'],
    isWorkingOverride: h.isWorkingOverride,
  }));

  const sim = calculateUserLedger({
    settings,
    holidays: holidaysDTO,
    attendance: attendanceRows.map((a) => ({
      date: a.date,
      morningTime: a.morningTime,
      eveningTime: a.eveningTime,
      notes: a.notes,
    })),
    leaves: leaveRows.map((l) => ({
      id: l.id,
      leaveType: l.leaveType as 'EL' | 'CL' | 'COMP_OFF',
      durationType: l.durationType as 'FULL' | 'HALF',
      halfDaySession: l.halfDaySession,
      startDate: l.startDate,
      endDate: l.endDate,
      reason: l.reason,
      status: l.status,
    })),
    ods: odRows,
    referenceDate,
  });

  // Replace derived tables atomically inside the transaction
  await tx.delete(lateArrivalRecords).where(eq(lateArrivalRecords.userId, userId));
  await tx.delete(halfDayDeductions).where(eq(halfDayDeductions.userId, userId));
  await tx.delete(leaveTransactions).where(eq(leaveTransactions.userId, userId));
  await tx.delete(leaveCycleBalances).where(eq(leaveCycleBalances.userId, userId));
  await tx.delete(monthlyLeaveSummary).where(eq(monthlyLeaveSummary.userId, userId));

  // Deduplicate derived rows by their unique keys before inserting
  const uniqueLate = Array.from(
    new Map(sim.lateArrivalRecords.map((r) => [r.date, r])).values(),
  );
  if (uniqueLate.length > 0) {
    await tx.insert(lateArrivalRecords).values(
      uniqueLate.map((r) => ({
        userId,
        ...r,
      })),
    );
  }

  const uniqueHalf = Array.from(
    new Map(sim.halfDayDeductions.map((d) => [d.sourceKey, d])).values(),
  );
  if (uniqueHalf.length > 0) {
    await tx.insert(halfDayDeductions).values(
      uniqueHalf.map((d) => ({
        userId,
        ...d,
      })),
    );
  }

  const uniqueTx = Array.from(
    new Map(sim.leaveTransactions.map((t) => [t.sourceKey, t])).values(),
  );
  if (uniqueTx.length > 0) {
    await tx
      .insert(leaveTransactions)
      .values(
        uniqueTx.map((t) => ({
          userId,
          ...t,
        })),
      )
      .onConflictDoNothing({
        target: [leaveTransactions.userId, leaveTransactions.sourceKey],
      });
  }

  const uniqueCycles = Array.from(
    new Map(sim.cycles.map((c) => [c.cycleKey, c])).values(),
  );
  if (uniqueCycles.length > 0) {
    await tx.insert(leaveCycleBalances).values(
      uniqueCycles.map((c) => ({
        userId,
        ...c,
      })),
    );
  }

  const uniqueMonths = Array.from(
    new Map(sim.monthlySummaries.map((m) => [m.monthKey, m])).values(),
  );
  if (uniqueMonths.length > 0) {
    await tx.insert(monthlyLeaveSummary).values(
      uniqueMonths.map((m) => ({
        userId,
        ...m,
      })),
    );
  }

  // Update computed classifications on AttendanceRecords
  for (const [dateStr, update] of sim.attendanceUpdatesByDate.entries()) {
    await tx
      .update(attendanceRecords)
      .set({
        morningStatus: update.morningStatus,
        eveningStatus: update.eveningStatus,
        classification: update.classification,
        workedOnHoliday: update.workedOnHoliday,
        updatedAt: new Date(),
      })
      .where(and(eq(attendanceRecords.userId, userId), eq(attendanceRecords.date, dateStr)));
  }

  // Update computed allocations on LeaveApplications
  for (const [lvId, alloc] of sim.leaveAllocationsById.entries()) {
    await tx
      .update(leaveApplications)
      .set({
        totalDays: alloc.totalDays,
        chargedDays: alloc.chargedDays,
        lopDays: alloc.lopDays,
        updatedAt: new Date(),
      })
      .where(and(eq(leaveApplications.userId, userId), eq(leaveApplications.id, lvId)));
  }

  // Create pending Comp-Off credits for holiday work (idempotent via unique sourceKey)
  for (const hc of sim.holidayCompOffDates) {
    await tx
      .insert(compOffTransactions)
      .values({
        userId,
        transactionType: 'EARN',
        workDate: hc.date,
        days: 1,
        status: 'Pending',
        reason: hc.reason,
        expiryDate: hc.expiryDate,
        sourceKey: `HOLIDAY_WORK:${userId}:${hc.date}`,
      })
      .onConflictDoNothing();
  }

  return sim;
}

export async function getBootstrapData(
  userId: number,
  referenceDate?: string,
  options?: { skipRecompute?: boolean },
): Promise<BootstrapPayload> {
  try {
    const today = referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
      ? referenceDate
      : dayjs().format('YYYY-MM-DD');
    const currentMonthKey = getPayCycleKeyForDate(today);

    // Ensure ledger is initialized for current cycles & month unless just recomputed in caller tx
    if (!options?.skipRecompute) {
      await db.transaction(async (tx) => {
        await recomputeUserLedgerInTx(tx, userId, today);
      });
    }

    const [user] = await db.select().from(users).where(eq(users.id, userId));
    const [settingsRow] = await db
      .select()
      .from(policySettings)
      .where(eq(policySettings.userId, userId));
    const campusGeofence = await getCampusGeofenceConfig(db);
    const settings: PolicySettingsDTO = {
      ...(settingsRow ? settingsRowToDTO(settingsRow) : DEFAULT_POLICY_SETTINGS),
      ...campusGeofence,
    };

    const [
      cyclesRows,
      monthlyRows,
      attRows,
      leaveRows,
      txRows,
      lateRows,
      halfRows,
      odRows,
      compRows,
      holRows,
      auditRows,
    ] = await Promise.all([
      db.select().from(leaveCycleBalances).where(eq(leaveCycleBalances.userId, userId)).orderBy(desc(leaveCycleBalances.startDate)),
      db.select().from(monthlyLeaveSummary).where(eq(monthlyLeaveSummary.userId, userId)).orderBy(asc(monthlyLeaveSummary.monthKey)),
      db.select().from(attendanceRecords).where(eq(attendanceRecords.userId, userId)).orderBy(desc(attendanceRecords.date)),
      db.select().from(leaveApplications).where(eq(leaveApplications.userId, userId)).orderBy(desc(leaveApplications.startDate), desc(leaveApplications.id)),
      db.select().from(leaveTransactions).where(eq(leaveTransactions.userId, userId)).orderBy(desc(leaveTransactions.date), desc(leaveTransactions.id)),
      db.select().from(lateArrivalRecords).where(eq(lateArrivalRecords.userId, userId)).orderBy(desc(lateArrivalRecords.date)),
      db.select().from(halfDayDeductions).where(eq(halfDayDeductions.userId, userId)).orderBy(desc(halfDayDeductions.date), desc(halfDayDeductions.id)),
      db.select({
        id: odApplications.id,
        date: odApplications.date,
        endDate: odApplications.endDate,
        organization: odApplications.organization,
        location: odApplications.location,
        reason: odApplications.reason,
        status: odApplications.status,
        approvalReference: odApplications.approvalReference,
        proofFileName: odApplications.proofFileName,
        proofMimeType: odApplications.proofMimeType,
        createdAt: odApplications.createdAt,
        updatedAt: odApplications.updatedAt,
      }).from(odApplications).where(eq(odApplications.userId, userId)).orderBy(desc(odApplications.date)),
      db.select().from(compOffTransactions).where(eq(compOffTransactions.userId, userId)).orderBy(desc(compOffTransactions.workDate), desc(compOffTransactions.id)),
      db.select().from(holidayCalendar).where(eq(holidayCalendar.userId, userId)).orderBy(asc(holidayCalendar.date)),
      db.select().from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.createdAt)).limit(200),
    ]);

    const activeElWin = getCycleWindowForDate('EL', today, settings);
    const activeClWin = getCycleWindowForDate('CL', today, settings);

    const activeElCycle = cyclesRows.find((c) => c.cycleKey === activeElWin.cycleKey) ?? {
      leaveType: 'EL' as const,
      cycleKey: activeElWin.cycleKey,
      startDate: activeElWin.startDate,
      endDate: activeElWin.endDate,
      entitlement: activeElWin.entitlement,
      usedDays: 0,
      halfDayDeductions: 0,
      availableDays: activeElWin.entitlement,
      expiredDays: 0,
      isClosed: false,
    };

    const activeClCycle = cyclesRows.find((c) => c.cycleKey === activeClWin.cycleKey) ?? {
      leaveType: 'CL' as const,
      cycleKey: activeClWin.cycleKey,
      startDate: activeClWin.startDate,
      endDate: activeClWin.endDate,
      entitlement: activeClWin.entitlement,
      usedDays: 0,
      halfDayDeductions: 0,
      availableDays: activeClWin.entitlement,
      expiredDays: 0,
      isClosed: false,
    };

    const holidayMap = new Map<string, HolidayDTO>();
    for (const h of holRows) {
      holidayMap.set(h.date, {
        id: h.id,
        date: h.date,
        name: h.name,
        reason: h.reason,
        category: h.category as HolidayDTO['category'],
        isWorkingOverride: h.isWorkingOverride,
      });
    }

    const monthWorkInfo = countWorkingDaysInMonth(currentMonthKey, settings, holidayMap, today);

    const currentMonthSummary = monthlyRows.find((m) => m.monthKey === currentMonthKey) ?? {
      monthKey: currentMonthKey,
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
      holidayDays: monthWorkInfo.holidaysInMonth,
    };

    // Comp-Off summary (respect expiry dates)
    let compEarned = 0;
    let compPending = 0;
    let compUsed = 0;
    let compExpired = 0;
    for (const co of compRows) {
      if (co.transactionType === 'EARN') {
        const isExpired = co.expiryDate ? co.expiryDate < today : false;
        if (co.status === 'Pending') {
          if (isExpired) compExpired += co.days;
          else compPending += co.days;
        } else if (co.status === 'Confirmed') {
          if (isExpired) compExpired += co.days;
          else compEarned += co.days;
        } else if (co.status === 'Used') {
          compEarned += co.days;
        } else if (co.status === 'Expired') {
          compExpired += co.days;
        }
      } else if (co.transactionType === 'USE' && co.status !== 'Rejected') {
        compUsed += co.days;
      }
    }
    const compAvailable = Math.max(0, Number((compEarned - compUsed).toFixed(2)));

    // Compute overall dashboard attendance metrics (current month + totals)
    const totalLop = monthlyRows.reduce((sum, m) => sum + m.lopDays, 0);
    const totalPresentDays = attRows.filter((a) =>
      ['Present', 'Present with Grace', 'OD', 'Comp-Off Worked'].includes(a.classification),
    ).length;
    const totalHalfDays = halfRows.length;
    const totalAbsentDays = attRows.filter((a) => a.classification === 'LOP').length +
      leaveRows.filter((l) => isLeaveApprovedStatus(l.status) && l.lopDays > 0).reduce((s, l) => s + l.lopDays, 0);

    const monthAttPresent = currentMonthSummary.presentDays;
    const monthlyAttendancePercent =
      monthWorkInfo.elapsedToDate > 0
        ? Math.min(100, Number(((monthAttPresent / monthWorkInfo.elapsedToDate) * 100).toFixed(1)))
        : 0;

    const leaveIds = leaveRows.map((l) => l.id);
    const [
      catalogs,
      canonicalInstitution,
      userCoordsMap,
      todayPermissionSummary,
      notifBundle,
      institutionsList,
      leaveHistMap,
      leaveRevMap,
    ] = await Promise.all([
      getOrgCatalogs(db),
      getCanonicalInstitutionName(db),
      getUserCoordinatorsMap([user.id]),
      getOrComputeTodayPermissionSummary(user.id, user.institutionId ?? null, today),
      getUserNotifications(user.id, 30),
      normalizeRole(user.role) === 'master' ? listInstitutionsWithStats() : Promise.resolve([]),
      getLeaveApprovalHistoryMap(leaveIds),
      getLeaveRevocationMap(leaveIds),
    ]);
    const myCoords = userCoordsMap.get(user.id) ?? [];
    const defaultInst = user.institutionId ? null : await ensureDefaultInstitution();
    const effectiveInstitutionId = user.institutionId ?? defaultInst?.id ?? null;

    return {
      user: {
        id: user.id,
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        photoUrl: user.photoUrl,
        employeeId: user.employeeId || settings.employeeId,
        department: user.department,
        designation: user.designation || '',
        coordinator: user.coordinator || myCoords.map((c) => c.name).join(', '),
        coordinatorIds: myCoords.map((c) => c.id),
        coordinators: myCoords,
        mobileNumber: user.mobileNumber || '',
        officialEmail: user.officialEmail || '',
        personalEmail: user.personalEmail || '',
        institutionId: effectiveInstitutionId,
        institutionName: user.institutionName || canonicalInstitution,
        profileSubmitted: Boolean(user.profileSubmitted),
        role: normalizeRole(user.role),
        approvalStatus: normalizeApprovalStatus(user.approvalStatus),
      },
      departmentsCatalog: catalogs.departments,
      designationsCatalog: catalogs.designations,
      coordinatorsCatalog: catalogs.coordinators,
      institutionsCatalog: institutionsList,
      todayPermissionSummary,
      unreadNotificationCount: notifBundle.unreadCount,
      settings: {
        ...settings,
        institutionId: effectiveInstitutionId,
        institutionName: user.institutionName || canonicalInstitution,
        employeeName: user.displayName || settings.employeeName,
        employeeId: user.employeeId || settings.employeeId,
        department: user.department,
        designation: user.designation || '',
        coordinator: user.coordinator || myCoords.map((c) => c.name).join(', '),
        coordinatorIds: myCoords.map((c) => c.id),
        mobileNumber: user.mobileNumber || '',
        officialEmail: user.officialEmail || '',
        personalEmail: user.personalEmail || '',
      },
      currentDate: today,
      currentMonthKey,
      activeElCycle: {
        ...activeElCycle,
        leaveType: 'EL',
      },
      activeClCycle: {
        ...activeClCycle,
        leaveType: 'CL',
      },
      cycles: cyclesRows.map((c) => ({
        id: c.id,
        leaveType: c.leaveType as 'EL' | 'CL',
        cycleKey: c.cycleKey,
        startDate: c.startDate,
        endDate: c.endDate,
        entitlement: c.entitlement,
        usedDays: c.usedDays,
        halfDayDeductions: c.halfDayDeductions,
        availableDays: c.availableDays,
        expiredDays: c.expiredDays,
        isClosed: c.isClosed,
      })),
      monthlySummaries: monthlyRows.map((m) => ({
        id: m.id,
        monthKey: m.monthKey,
        permittedLimit: m.permittedLimit,
        elUsed: m.elUsed,
        clFullUsed: m.clFullUsed,
        clHalfDeductions: m.clHalfDeductions,
        totalEligibleUsed: m.totalEligibleUsed,
        lopDays: m.lopDays,
        grace1Count: m.grace1Count,
        grace2Count: m.grace2Count,
        lateCount: m.lateCount,
        presentDays: m.presentDays,
        odDays: m.odDays,
        holidayDays: m.holidayDays,
      })),
      currentMonthSummary: {
        monthKey: currentMonthSummary.monthKey,
        permittedLimit: currentMonthSummary.permittedLimit,
        elUsed: currentMonthSummary.elUsed,
        clFullUsed: currentMonthSummary.clFullUsed,
        clHalfDeductions: currentMonthSummary.clHalfDeductions,
        totalEligibleUsed: currentMonthSummary.totalEligibleUsed,
        lopDays: currentMonthSummary.lopDays,
        grace1Count: currentMonthSummary.grace1Count,
        grace2Count: currentMonthSummary.grace2Count,
        lateCount: currentMonthSummary.lateCount,
        presentDays: currentMonthSummary.presentDays,
        odDays: currentMonthSummary.odDays,
        holidayDays: currentMonthSummary.holidayDays,
      },
      compOffSummary: {
        earned: Number(compEarned.toFixed(2)),
        pending: Number(compPending.toFixed(2)),
        used: Number(compUsed.toFixed(2)),
        available: compAvailable,
        expired: Number(compExpired.toFixed(2)),
      },
      dashboardStats: {
        availableEl: activeElCycle.availableDays,
        availableCl: activeClCycle.availableDays,
        usedEl: activeElCycle.usedDays,
        usedCl: activeClCycle.usedDays,
        totalLop: Number(totalLop.toFixed(2)),
        availableCompOff: compAvailable,
        totalPresentDays,
        totalAbsentDays: Number(totalAbsentDays.toFixed(2)),
        totalHalfDays,
        lateArrivalCount: lateRows.filter((r) => r.category === 'Late').length,
        remainingGrace1: Math.max(0, settings.grace1MonthlyLimit - currentMonthSummary.grace1Count),
        remainingGrace2: Math.max(0, settings.grace2MonthlyLimit - currentMonthSummary.grace2Count),
        odDays: odRows.filter((o) => o.status === 'Approved').length,
        holidaysInMonth: monthWorkInfo.holidaysInMonth,
        monthlyAttendancePercent,
        workingDaysElapsedInMonth: monthWorkInfo.elapsedToDate,
        monthlyElUsed: currentMonthSummary.elUsed,
        monthlyClUsed: Number((currentMonthSummary.clFullUsed + currentMonthSummary.clHalfDeductions).toFixed(2)),
        monthlyHalfDayClDeductions: currentMonthSummary.clHalfDeductions,
        monthlyLop: currentMonthSummary.lopDays,
        monthlyLeaveLimit: settings.monthlyLeaveLimit,
        monthlyLeaveUsed: currentMonthSummary.totalEligibleUsed,
      },
      attendance: attRows.map((a) => ({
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
        userId: l.userId,
        department: l.department || user.department,
        institutionId: l.institutionId ?? effectiveInstitutionId,
        leaveType: l.leaveType as 'EL' | 'CL' | 'COMP_OFF',
        durationType: l.durationType as 'FULL' | 'HALF',
        halfDaySession: l.halfDaySession as 'MORNING' | 'AFTERNOON' | null,
        startDate: l.startDate,
        endDate: l.endDate,
        totalDays: l.totalDays,
        chargedDays: l.chargedDays,
        lopDays: l.lopDays,
        reason: l.reason,
        status: l.status,
        hodDecisionBy: l.hodDecisionBy,
        hodDecisionAt: l.hodDecisionAt ? l.hodDecisionAt.toISOString() : null,
        hodRemarks: l.hodRemarks,
        hodMeetingCompleted: l.hodMeetingCompleted,
        hodMeetingAt: l.hodMeetingAt ? l.hodMeetingAt.toISOString() : null,
        principalDecisionBy: l.principalDecisionBy,
        principalDecisionAt: l.principalDecisionAt ? l.principalDecisionAt.toISOString() : null,
        principalRemarks: l.principalRemarks,
        principalMeetingCompleted: l.principalMeetingCompleted,
        principalMeetingAt: l.principalMeetingAt ? l.principalMeetingAt.toISOString() : null,
        revokedByUserId: l.revokedByUserId,
        revokedAt: l.revokedAt ? l.revokedAt.toISOString() : null,
        revocationReason: l.revocationReason,
        revocationRestored: l.revocationRestored,
        history: leaveHistMap.get(l.id) ?? [],
        revocation: leaveRevMap.get(l.id) ?? null,
        createdAt: l.createdAt.toISOString(),
        updatedAt: l.updatedAt.toISOString(),
      })),
      transactions: txRows.map((t) => ({
        id: t.id,
        date: t.date,
        cycleKey: t.cycleKey,
        leaveType: t.leaveType,
        transactionKind: t.transactionKind,
        amount: t.amount,
        sourceType: t.sourceType,
        sourceKey: t.sourceKey,
        description: t.description,
        createdAt: t.createdAt.toISOString(),
      })),
      lateArrivals: lateRows.map((r) => ({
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
      halfDayDeductions: halfRows.map((d) => ({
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
      odApplications: odRows.map((o) => ({
        id: o.id,
        date: o.date,
        endDate: o.endDate,
        organization: o.organization,
        location: o.location,
        reason: o.reason,
        status: o.status as 'Pending' | 'Approved' | 'Rejected',
        approvalReference: o.approvalReference,
        proofFileName: o.proofFileName,
        proofMimeType: o.proofMimeType,
        hasProof: Boolean(o.proofFileName),
        createdAt: o.createdAt.toISOString(),
        updatedAt: o.updatedAt.toISOString(),
      })),
      compOffTransactions: compRows.map((c) => {
        const isExpired = c.transactionType === 'EARN' && (c.status === 'Confirmed' || c.status === 'Pending') && c.expiryDate ? c.expiryDate < today : false;
        return {
          id: c.id,
          transactionType: c.transactionType as 'EARN' | 'USE',
          workDate: c.workDate,
          linkedEarnId: c.linkedEarnId,
          days: c.days,
          status: (isExpired ? 'Expired' : c.status) as 'Pending' | 'Confirmed' | 'Used' | 'Expired' | 'Rejected',
          reason: c.reason,
          expiryDate: c.expiryDate,
          createdAt: c.createdAt.toISOString(),
          updatedAt: c.updatedAt.toISOString(),
        };
      }),
      holidays: holRows.map((h) => ({
        id: h.id,
        date: h.date,
        name: h.name,
        reason: h.reason,
        category: h.category as HolidayDTO['category'],
        isWorkingOverride: h.isWorkingOverride,
        createdAt: h.createdAt.toISOString(),
        updatedAt: h.updatedAt.toISOString(),
      })),
      auditLogs: auditRows.map((a) => ({
        id: a.id,
        entityType: a.entityType,
        entityId: a.entityId,
        action: a.action,
        summary: a.summary,
        previousState: a.previousState,
        newState: a.newState,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    sanitizeDbError('getBootstrapData', error);
  }
}

export { checkDayHoliday };
