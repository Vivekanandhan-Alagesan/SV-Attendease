import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  attendanceRecords,
  auditLogs,
  coordinatorVisibility,
  coordinators,
  dailyPermissionSummaries,
  departments,
  designationVisibility,
  designations,
  geofenceEvents,
  institutionSubMasters,
  institutions,
  leaveApprovalHistory,
  leaveApplications,
  leaveRevocationHistory,
  notificationRecords,
  permissionApplications,
  userCoordinators,
  users,
} from './schema.ts';
import {
  getIstDateStr,
  getIstTimeHHmm,
  parseHHmmToMinutes,
} from '../shared/ist.ts';
import {
  DEFAULT_INSTITUTION_NAME,
  type AuditLogDTO,
  type CampusGeofenceConfigDTO,
  type CoordinatorVisibilityRuleDTO,
  type DailyPermissionSummaryDTO,
  type DesignationVisibilityRuleDTO,
  type GeofenceEventDTO,
  type InstitutionDTO,
  type NotificationDTO,
  type PermissionApplicationDTO,
  type SubMasterAssignmentDTO,
  type UserCoordinatorDTO,
} from '../shared/types.ts';
import {
  ORDINARY_PERMISSION_DAILY_LIMIT_MIN,
  PERMISSION_WINDOW_END_HHMM,
  PERMISSION_WINDOW_START_HHMM,
  calculateDailyPermissionUsage,
  evaluateGeofenceReading,
} from '../shared/workflow.ts';
import { normalizeRole, type UserRole } from '../shared/rbac.ts';

type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/* -------------------------------------------------------------------------- */
/*                       DEFAULT INSTITUTION BOOTSTRAP                        */
/* -------------------------------------------------------------------------- */

export async function ensureDefaultInstitution(): Promise<typeof institutions.$inferSelect> {
  const existing = await db
    .select()
    .from(institutions)
    .where(eq(institutions.code, 'VTMT'))
    .limit(1);
  if (existing[0]) return existing[0];

  const byName = await db
    .select()
    .from(institutions)
    .where(eq(institutions.name, DEFAULT_INSTITUTION_NAME))
    .limit(1);
  if (byName[0]) return byName[0];

  const [created] = await db
    .insert(institutions)
    .values({
      name: DEFAULT_INSTITUTION_NAME,
      code: 'VTMT',
      campusName: 'Main Campus',
      geofenceRadiusMeters: 200,
      geofenceMaxAccuracyMeters: 150,
      geofenceHysteresisMeters: 25,
      geofenceEnabled: false,
      timezone: 'Asia/Kolkata',
      isActive: true,
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;
  const [fallback] = await db
    .select()
    .from(institutions)
    .where(eq(institutions.name, DEFAULT_INSTITUTION_NAME))
    .limit(1);
  return fallback;
}

export async function resolveInstitutionId(userInstitutionId?: number | null): Promise<number> {
  if (userInstitutionId && Number.isFinite(userInstitutionId)) return userInstitutionId;
  const def = await ensureDefaultInstitution();
  return def.id;
}

/* -------------------------------------------------------------------------- */
/*                       RELATIONAL USER COORDINATORS                         */
/* -------------------------------------------------------------------------- */

export async function getUserCoordinatorsMap(
  userIds: number[],
): Promise<Map<number, UserCoordinatorDTO[]>> {
  const map = new Map<number, UserCoordinatorDTO[]>();
  if (userIds.length === 0) return map;

  const rows = await db
    .select({
      userId: userCoordinators.userId,
      coordinatorId: coordinators.id,
      name: coordinators.name,
      department: coordinators.department,
      scope: coordinators.scope,
      isActive: coordinators.isActive,
      relActive: userCoordinators.isActive,
    })
    .from(userCoordinators)
    .innerJoin(coordinators, eq(userCoordinators.coordinatorId, coordinators.id))
    .where(and(inArray(userCoordinators.userId, userIds), eq(userCoordinators.isActive, true)));

  for (const r of rows) {
    const list = map.get(r.userId) ?? [];
    list.push({
      id: r.coordinatorId,
      name: r.name,
      department: r.department,
      scope: r.scope,
      isActive: r.isActive,
    });
    map.set(r.userId, list);
  }
  return map;
}

/**
 * Replaces a user's active coordinator assignments in `user_coordinators` join table
 * AND updates the display snapshot in `users.coordinator` for backward compatibility.
 * Never stores comma-separated IDs as source of truth.
 */
export async function syncUserCoordinators(
  tx: DbExecutor,
  params: {
    userId: number;
    coordinatorIds: number[];
    assignedByUserId?: number | null;
  },
): Promise<{ displaySnapshot: string; coordinatorIds: number[] }> {
  const uniqueIds = Array.from(
    new Set(params.coordinatorIds.filter((id) => Number.isInteger(id) && id > 0)),
  );

  // Soft-deactivate removed assignments to preserve historical integrity
  await tx
    .update(userCoordinators)
    .set({ isActive: false })
    .where(eq(userCoordinators.userId, params.userId));

  let validCoords: Array<{ id: number; name: string }> = [];
  if (uniqueIds.length > 0) {
    validCoords = await tx
      .select({ id: coordinators.id, name: coordinators.name })
      .from(coordinators)
      .where(inArray(coordinators.id, uniqueIds));

    for (const c of validCoords) {
      await tx
        .insert(userCoordinators)
        .values({
          userId: params.userId,
          coordinatorId: c.id,
          isActive: true,
          assignedByUserId: params.assignedByUserId ?? null,
        })
        .onConflictDoUpdate({
          target: [userCoordinators.userId, userCoordinators.coordinatorId],
          set: {
            isActive: true,
            assignedByUserId: params.assignedByUserId ?? null,
          },
        });
    }
  }

  const displaySnapshot = validCoords.map((c) => c.name).join(', ');
  await tx
    .update(users)
    .set({ coordinator: displaySnapshot, updatedAt: new Date() })
    .where(eq(users.id, params.userId));

  return {
    displaySnapshot,
    coordinatorIds: validCoords.map((c) => c.id),
  };
}

/* -------------------------------------------------------------------------- */
/*                              NOTIFICATIONS                                 */
/* -------------------------------------------------------------------------- */

export async function emitNotification(
  tx: DbExecutor,
  params: {
    recipientUserIds: number[];
    institutionId?: number | null;
    department?: string;
    eventType: string;
    title: string;
    message: string;
    relatedEntityType?: string;
    relatedEntityId?: string | number;
  },
) {
  const uniqueRecipients = Array.from(
    new Set(params.recipientUserIds.filter((id) => Number.isInteger(id) && id > 0)),
  );
  if (uniqueRecipients.length === 0) return;

  await tx.insert(notificationRecords).values(
    uniqueRecipients.map((recipientUserId) => ({
      recipientUserId,
      institutionId: params.institutionId ?? null,
      department: params.department ?? '',
      eventType: params.eventType,
      title: params.title,
      message: params.message,
      relatedEntityType: params.relatedEntityType ?? '',
      relatedEntityId: String(params.relatedEntityId ?? ''),
      isRead: false,
    })),
  );
}

export async function findApproverUserIds(params: {
  institutionId: number | null;
  department?: string;
  roles: UserRole[];
}): Promise<number[]> {
  if (params.roles.length === 0) return [];
  const rows = await db
    .select({
      id: users.id,
      role: users.role,
      department: users.department,
      institutionId: users.institutionId,
    })
    .from(users)
    .where(and(eq(users.isActive, true), eq(users.approvalStatus, 'approved')));

  const deptNorm = (params.department || '').trim().toLowerCase();
  return rows
    .filter((u) => {
      const r = normalizeRole(u.role);
      if (!params.roles.includes(r)) return false;
      if (r === 'master') return true;
      if (params.institutionId && u.institutionId && u.institutionId !== params.institutionId) {
        return false;
      }
      if (r === 'hod' && deptNorm) {
        return u.department.trim().toLowerCase() === deptNorm;
      }
      return true;
    })
    .map((u) => u.id);
}

export async function getUserNotifications(userId: number, limit = 50): Promise<{
  notifications: NotificationDTO[];
  unreadCount: number;
}> {
  const rows = await db
    .select()
    .from(notificationRecords)
    .where(eq(notificationRecords.recipientUserId, userId))
    .orderBy(desc(notificationRecords.createdAt))
    .limit(limit);

  const unreadCount = rows.filter((r) => !r.isRead).length;
  return {
    notifications: rows.map((r) => ({
      id: r.id,
      recipientUserId: r.recipientUserId,
      institutionId: r.institutionId,
      department: r.department,
      eventType: r.eventType,
      title: r.title,
      message: r.message,
      relatedEntityType: r.relatedEntityType,
      relatedEntityId: r.relatedEntityId,
      isRead: r.isRead,
      createdAt: r.createdAt.toISOString(),
    })),
    unreadCount,
  };
}

/* -------------------------------------------------------------------------- */
/*                       INSTITUTIONS & SUB MASTERS                           */
/* -------------------------------------------------------------------------- */

export async function listInstitutionsWithStats(): Promise<InstitutionDTO[]> {
  await ensureDefaultInstitution();
  const [instRows, subRows, userRows, deptRows] = await Promise.all([
    db.select().from(institutions).orderBy(asc(institutions.name)),
    db
      .select({
        assignmentId: institutionSubMasters.id,
        institutionId: institutionSubMasters.institutionId,
        userId: institutionSubMasters.userId,
        assignedAt: institutionSubMasters.assignedAt,
        displayName: users.displayName,
        email: users.email,
        employeeId: users.employeeId,
      })
      .from(institutionSubMasters)
      .innerJoin(users, eq(institutionSubMasters.userId, users.id))
      .where(eq(institutionSubMasters.isActive, true)),
    db.select({ institutionId: users.institutionId }).from(users),
    db.select({ institutionId: departments.institutionId }).from(departments),
  ]);

  const subByInst = new Map(subRows.map((s) => [s.institutionId, s]));
  const memberCounts = new Map<number, number>();
  for (const u of userRows) {
    if (u.institutionId) memberCounts.set(u.institutionId, (memberCounts.get(u.institutionId) ?? 0) + 1);
  }
  const deptCounts = new Map<number, number>();
  for (const d of deptRows) {
    if (d.institutionId) deptCounts.set(d.institutionId, (deptCounts.get(d.institutionId) ?? 0) + 1);
  }

  return instRows.map((inst) => {
    const sm = subByInst.get(inst.id);
    return {
      id: inst.id,
      name: inst.name,
      code: inst.code,
      campusName: inst.campusName,
      campusLatitude: inst.campusLatitude,
      campusLongitude: inst.campusLongitude,
      geofenceRadiusMeters: inst.geofenceRadiusMeters,
      geofenceMaxAccuracyMeters: inst.geofenceMaxAccuracyMeters,
      geofenceHysteresisMeters: inst.geofenceHysteresisMeters,
      geofenceEnabled: inst.geofenceEnabled,
      timezone: inst.timezone,
      isActive: inst.isActive,
      activeSubMaster: sm
        ? {
            assignmentId: sm.assignmentId,
            userId: sm.userId,
            displayName: sm.displayName || sm.email,
            email: sm.email,
            employeeId: sm.employeeId,
            assignedAt: sm.assignedAt.toISOString(),
          }
        : null,
      memberCount: memberCounts.get(inst.id) ?? 0,
      departmentCount: deptCounts.get(inst.id) ?? 0,
      createdAt: inst.createdAt.toISOString(),
      updatedAt: inst.updatedAt.toISOString(),
    };
  });
}

export async function listSubMasterAssignments(): Promise<SubMasterAssignmentDTO[]> {
  const rows = await db
    .select({
      id: institutionSubMasters.id,
      institutionId: institutionSubMasters.institutionId,
      institutionName: institutions.name,
      userId: institutionSubMasters.userId,
      displayName: users.displayName,
      email: users.email,
      employeeId: users.employeeId,
      isActive: institutionSubMasters.isActive,
      assignedByUserId: institutionSubMasters.assignedByUserId,
      assignedAt: institutionSubMasters.assignedAt,
      deactivatedAt: institutionSubMasters.deactivatedAt,
    })
    .from(institutionSubMasters)
    .innerJoin(institutions, eq(institutionSubMasters.institutionId, institutions.id))
    .innerJoin(users, eq(institutionSubMasters.userId, users.id))
    .orderBy(desc(institutionSubMasters.isActive), desc(institutionSubMasters.assignedAt));

  return rows.map((r) => ({
    ...r,
    displayName: r.displayName || r.email,
    assignedAt: r.assignedAt.toISOString(),
    deactivatedAt: r.deactivatedAt ? r.deactivatedAt.toISOString() : null,
  }));
}

/**
 * Transaction-safe single active Sub Master assignment per institution.
 * Uses advisory lock + DB partial unique index `one_active_sub_master_per_institution_idx`.
 */
export async function assignInstitutionSubMaster(params: {
  institutionId: number;
  userId: number;
  actorUserId: number;
  replaceExisting?: boolean;
}) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${params.institutionId + 900000})`);

    const [inst] = await tx
      .select()
      .from(institutions)
      .where(eq(institutions.id, params.institutionId))
      .limit(1);
    if (!inst) throw new Error('Institution not found.');

    const [target] = await tx
      .select()
      .from(users)
      .where(eq(users.id, params.userId))
      .limit(1);
    if (!target) throw new Error('User not found.');
    if (normalizeRole(target.role) === 'master') {
      throw new Error('Cannot demote a Master account to Sub Master through this action.');
    }

    const existingActive = await tx
      .select()
      .from(institutionSubMasters)
      .where(
        and(
          eq(institutionSubMasters.institutionId, params.institutionId),
          eq(institutionSubMasters.isActive, true),
        ),
      )
      .limit(1);

    if (existingActive[0] && existingActive[0].userId !== params.userId) {
      if (!params.replaceExisting) {
        throw new Error(
          'This institution already has an active Sub Master. Deactivate or choose replace before assigning a new one.',
        );
      }
      await tx
        .update(institutionSubMasters)
        .set({ isActive: false, deactivatedAt: new Date(), updatedAt: new Date() })
        .where(eq(institutionSubMasters.id, existingActive[0].id));
      await tx
        .update(users)
        .set({ isSubMasterActive: false, role: 'admin', updatedAt: new Date() })
        .where(eq(users.id, existingActive[0].userId));
    }

    if (existingActive[0] && existingActive[0].userId === params.userId) {
      return existingActive[0];
    }

    // Deactivate any previous assignment this user held elsewhere
    await tx
      .update(institutionSubMasters)
      .set({ isActive: false, deactivatedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(institutionSubMasters.userId, params.userId), eq(institutionSubMasters.isActive, true)));

    const [inserted] = await tx
      .insert(institutionSubMasters)
      .values({
        institutionId: params.institutionId,
        userId: params.userId,
        isActive: true,
        assignedByUserId: params.actorUserId,
        assignedAt: new Date(),
      })
      .returning();

    await tx
      .update(users)
      .set({
        role: 'sub_master',
        isSubMasterActive: true,
        institutionId: params.institutionId,
        institutionName: inst.name,
        approvalStatus: 'approved',
        updatedAt: new Date(),
      })
      .where(eq(users.id, params.userId));

    await tx.insert(auditLogs).values({
      userId: params.userId,
      actorUserId: params.actorUserId,
      actorRole: 'master',
      institutionId: params.institutionId,
      department: target.department,
      entityType: 'SUB_MASTER',
      entityId: String(inserted.id),
      action: 'ASSIGN',
      summary: `Assigned ${target.displayName || target.email} as active Sub Master for ${inst.name}.`,
      previousState: existingActive[0] ?? null,
      newState: inserted,
    });

    await emitNotification(tx, {
      recipientUserIds: [params.userId],
      institutionId: params.institutionId,
      department: target.department,
      eventType: 'SUB_MASTER_ASSIGNED',
      title: 'Sub Master Role Assigned',
      message: `You have been assigned as the active Sub Master for ${inst.name}.`,
      relatedEntityType: 'INSTITUTION',
      relatedEntityId: inst.id,
    });

    return inserted;
  });
}

/* -------------------------------------------------------------------------- */
/*                     GEOFENCE CONFIG & EVENT TRACKING                       */
/* -------------------------------------------------------------------------- */

export async function getInstitutionGeofenceConfig(
  institutionId: number,
): Promise<CampusGeofenceConfigDTO> {
  const [inst] = await db
    .select()
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);
  if (!inst) {
    const def = await ensureDefaultInstitution();
    return {
      institutionId: def.id,
      institutionName: def.name,
      geofenceEnabled: def.geofenceEnabled,
      campusName: def.campusName,
      campusLatitude: def.campusLatitude,
      campusLongitude: def.campusLongitude,
      geofenceRadiusMeters: def.geofenceRadiusMeters,
      geofenceMaxAccuracyMeters: def.geofenceMaxAccuracyMeters,
      geofenceHysteresisMeters: def.geofenceHysteresisMeters,
      timezone: def.timezone,
    };
  }
  return {
    institutionId: inst.id,
    institutionName: inst.name,
    geofenceEnabled: inst.geofenceEnabled,
    campusName: inst.campusName,
    campusLatitude: inst.campusLatitude,
    campusLongitude: inst.campusLongitude,
    geofenceRadiusMeters: inst.geofenceRadiusMeters,
    geofenceMaxAccuracyMeters: inst.geofenceMaxAccuracyMeters,
    geofenceHysteresisMeters: inst.geofenceHysteresisMeters,
    timezone: inst.timezone,
  };
}

export async function recalculateDailyPermissionSummary(
  tx: DbExecutor,
  params: { userId: number; institutionId: number | null; date: string; includeOpenExitUntilHHmm?: string | null },
): Promise<DailyPermissionSummaryDTO> {
  const [eventRows, requestRows] = await Promise.all([
    tx
      .select()
      .from(geofenceEvents)
      .where(and(eq(geofenceEvents.userId, params.userId), eq(geofenceEvents.date, params.date)))
      .orderBy(asc(geofenceEvents.eventTimestamp), asc(geofenceEvents.id)),
    tx
      .select()
      .from(permissionApplications)
      .where(
        and(
          eq(permissionApplications.userId, params.userId),
          eq(permissionApplications.date, params.date),
        ),
      )
      .orderBy(asc(permissionApplications.createdAt)),
  ]);

  const calc = calculateDailyPermissionUsage({
    events: eventRows.map((e) => ({
      eventType: e.eventType,
      hhmm: getIstTimeHHmm(e.eventTimestamp),
      status: e.status,
    })),
    requests: requestRows.map((r) => ({
      id: r.id,
      permissionType: r.permissionType === 'SPECIAL' ? 'SPECIAL' : 'ORDINARY',
      status: r.status,
      expectedExitTime: r.expectedExitTime,
      expectedReturnTime: r.expectedReturnTime,
    })),
    includeOpenExitUntilHHmm: params.includeOpenExitUntilHHmm ?? null,
    entitlementMinutes: ORDINARY_PERMISSION_DAILY_LIMIT_MIN,
  });

  // Update varianceMinutes on SPECIAL_APPROVED requests
  for (const [idStr, variance] of Object.entries(calc.varianceByPermissionId)) {
    const reqId = Number(idStr);
    if (Number.isInteger(reqId)) {
      await tx
        .update(permissionApplications)
        .set({ varianceMinutes: variance, updatedAt: new Date() })
        .where(eq(permissionApplications.id, reqId));
    }
  }

  const prev = await tx
    .select()
    .from(dailyPermissionSummaries)
    .where(
      and(
        eq(dailyPermissionSummaries.userId, params.userId),
        eq(dailyPermissionSummaries.date, params.date),
      ),
    )
    .limit(1);

  const [saved] = await tx
    .insert(dailyPermissionSummaries)
    .values({
      userId: params.userId,
      institutionId: params.institutionId,
      date: params.date,
      entitlementMinutes: calc.entitlementMinutes,
      totalExitMinutes: calc.totalExitMinutes,
      specialExemptMinutes: calc.specialExemptMinutes,
      ordinaryConsumedMinutes: calc.ordinaryConsumedMinutes,
      remainingMinutes: calc.remainingMinutes,
      exitCount: calc.exitCount,
      returnCount: calc.returnCount,
      classification: calc.classification,
      hasPendingExit: calc.hasPendingExit,
      hasPendingRequest: calc.hasPendingRequest,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [dailyPermissionSummaries.userId, dailyPermissionSummaries.date],
      set: {
        institutionId: params.institutionId,
        entitlementMinutes: calc.entitlementMinutes,
        totalExitMinutes: calc.totalExitMinutes,
        specialExemptMinutes: calc.specialExemptMinutes,
        ordinaryConsumedMinutes: calc.ordinaryConsumedMinutes,
        remainingMinutes: calc.remainingMinutes,
        exitCount: calc.exitCount,
        returnCount: calc.returnCount,
        classification: calc.classification,
        hasPendingExit: calc.hasPendingExit,
        hasPendingRequest: calc.hasPendingRequest,
        updatedAt: new Date(),
      },
    })
    .returning();

  // Notify staff if permission classification crossed into Half-Day or Full-Day
  const prevClass = prev[0]?.classification ?? 'Normal';
  if (prevClass !== saved.classification && saved.classification !== 'Normal') {
    await emitNotification(tx, {
      recipientUserIds: [params.userId],
      institutionId: params.institutionId,
      eventType:
        saved.classification === 'Half-Day Leave'
          ? 'HALF_DAY_CLASSIFICATION'
          : 'FULL_DAY_CLASSIFICATION',
      title: `Daily Permission Classification: ${saved.classification}`,
      message: `Unapproved permission duration on ${params.date} reached ${saved.ordinaryConsumedMinutes} min (${saved.classification}).`,
      relatedEntityType: 'PERMISSION_SUMMARY',
      relatedEntityId: saved.id,
    });
  }

  return {
    date: saved.date,
    entitlementMinutes: saved.entitlementMinutes,
    totalExitMinutes: saved.totalExitMinutes,
    specialExemptMinutes: saved.specialExemptMinutes,
    ordinaryConsumedMinutes: saved.ordinaryConsumedMinutes,
    remainingMinutes: saved.remainingMinutes,
    exitCount: saved.exitCount,
    returnCount: saved.returnCount,
    classification: saved.classification,
    hasPendingExit: saved.hasPendingExit,
    hasPendingRequest: saved.hasPendingRequest,
    autoPunchOutAt: saved.autoPunchOutAt ? saved.autoPunchOutAt.toISOString() : null,
    reconciledAt: saved.reconciledAt ? saved.reconciledAt.toISOString() : null,
    reconcileReason: saved.reconcileReason,
    windowStart: PERMISSION_WINDOW_START_HHMM,
    windowEnd: PERMISSION_WINDOW_END_HHMM,
  };
}

export async function recordGeofenceEvent(params: {
  user: typeof users.$inferSelect;
  eventType: 'ENTER' | 'EXIT' | 'RE_ENTER' | 'MANUAL_CORRECTION';
  timestamp?: string;
  latitude?: number | null;
  longitude?: number | null;
  accuracyM?: number | null;
  source?: 'AUTO_GPS' | 'MANUAL' | 'ADMIN_CORRECTION';
  reason?: string;
  clientEventId?: string | null;
}): Promise<{
  event: GeofenceEventDTO;
  summary: DailyPermissionSummaryDTO;
  deduplicated: boolean;
  autoPunchInApplied: boolean;
}> {
  const instId = await resolveInstitutionId(params.user.institutionId);
  const cfg = await getInstitutionGeofenceConfig(instId);

  // Offline queue idempotency
  if (params.clientEventId) {
    const [existing] = await db
      .select()
      .from(geofenceEvents)
      .where(eq(geofenceEvents.clientEventId, params.clientEventId))
      .limit(1);
    if (existing) {
      const summary = await db.transaction((tx) =>
        recalculateDailyPermissionSummary(tx, {
          userId: params.user.id,
          institutionId: instId,
          date: existing.date,
        }),
      );
      return {
        event: mapGeofenceEventDTO(existing),
        summary,
        deduplicated: true,
        autoPunchInApplied: false,
      };
    }
  }

  const eventDateObj = params.timestamp ? new Date(params.timestamp) : new Date();
  const safeTs = Number.isNaN(eventDateObj.getTime()) ? new Date() : eventDateObj;
  const dateStr = getIstDateStr(safeTs);
  const hhmm = getIstTimeHHmm(safeTs);

  let distanceM: number | null = null;
  let status: string = 'RECORDED';
  let noteReason = params.reason || '';

  const hasCampus = cfg.campusLatitude !== null && cfg.campusLongitude !== null;
  const hasCoords =
    params.latitude !== null &&
    params.latitude !== undefined &&
    params.longitude !== null &&
    params.longitude !== undefined;

  if (cfg.geofenceEnabled && hasCampus && !hasCoords && (params.source ?? 'AUTO_GPS') === 'AUTO_GPS') {
    status = 'LOW_ACCURACY';
    noteReason = noteReason || 'Live GPS coordinates are required for automatic geofence events.';
  } else if (cfg.geofenceEnabled && hasCampus && hasCoords) {
    const evalRes = evaluateGeofenceReading({
      campusLatitude: cfg.campusLatitude!,
      campusLongitude: cfg.campusLongitude!,
      radiusMeters: cfg.geofenceRadiusMeters,
      maxAccuracyMeters: cfg.geofenceMaxAccuracyMeters,
      hysteresisMeters: cfg.geofenceHysteresisMeters,
      latitude: params.latitude!,
      longitude: params.longitude!,
      accuracyMeters: params.accuracyM ?? 9999,
    });
    distanceM = evalRes.distanceMeters;
    if (!evalRes.isReliable) {
      status = 'LOW_ACCURACY';
      noteReason = noteReason || evalRes.reason;
    } else if (evalRes.insideState === 'BUFFER') {
      status = 'IGNORED_DUPLICATE';
      noteReason = noteReason || evalRes.reason;
    } else if (
      (params.eventType === 'ENTER' || params.eventType === 'RE_ENTER') &&
      evalRes.insideState === 'OUTSIDE'
    ) {
      status = 'OUTSIDE_GEOFENCE';
      noteReason = noteReason || evalRes.reason;
    } else if (params.eventType === 'EXIT' && evalRes.insideState === 'INSIDE') {
      status = 'IGNORED_DUPLICATE';
      noteReason = noteReason || 'Still inside campus boundary; exit event suppressed.';
    }
  }

  if (status === 'RECORDED' && params.eventType === 'EXIT') {
    status = 'PENDING_EXIT';
  }

  return db.transaction(async (tx) => {
    // Check last valid event today to prevent duplicate auto punch-in / repeated same-state triggers
    const todayEvents = await tx
      .select()
      .from(geofenceEvents)
      .where(and(eq(geofenceEvents.userId, params.user.id), eq(geofenceEvents.date, dateStr)))
      .orderBy(asc(geofenceEvents.eventTimestamp), asc(geofenceEvents.id));

    const validPrior = todayEvents.filter(
      (e) =>
        e.status !== 'IGNORED_DUPLICATE' &&
        e.status !== 'LOW_ACCURACY' &&
        e.status !== 'OUTSIDE_GEOFENCE',
    );
    const lastValid = validPrior[validPrior.length - 1];

    let resolvedType = params.eventType;
    if (status === 'RECORDED' && params.eventType === 'ENTER') {
      if (lastValid && (lastValid.eventType === 'ENTER' || lastValid.eventType === 'RE_ENTER')) {
        status = 'IGNORED_DUPLICATE';
        noteReason = noteReason || 'Duplicate campus entry suppressed.';
      } else if (lastValid && lastValid.eventType === 'EXIT') {
        resolvedType = 'RE_ENTER';
      }
    }
    if (status === 'PENDING_EXIT' && lastValid?.eventType === 'EXIT') {
      status = 'IGNORED_DUPLICATE';
      noteReason = noteReason || 'Duplicate campus exit suppressed while exit is already pending.';
    }

    const [inserted] = await tx
      .insert(geofenceEvents)
      .values({
        userId: params.user.id,
        institutionId: instId,
        department: params.user.department || '',
        date: dateStr,
        eventType: resolvedType,
        eventTimestamp: safeTs,
        latitude: params.latitude ?? null,
        longitude: params.longitude ?? null,
        accuracyM: params.accuracyM ?? null,
        distanceM,
        source: params.source ?? 'AUTO_GPS',
        status,
        reason: noteReason,
        clientEventId: params.clientEventId ?? null,
      })
      .returning();

    let autoPunchInApplied = false;

    // Auto Punch-In on FIRST valid entry of the day (no duplicate punch-ins)
    if (
      status !== 'IGNORED_DUPLICATE' &&
      status !== 'LOW_ACCURACY' &&
      status !== 'OUTSIDE_GEOFENCE' &&
      resolvedType === 'ENTER'
    ) {
      const [existingAtt] = await tx
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.userId, params.user.id), eq(attendanceRecords.date, dateStr)))
        .limit(1);

      if (!existingAtt) {
        await tx.insert(attendanceRecords).values({
          userId: params.user.id,
          date: dateStr,
          morningTime: hhmm,
          morningStatus: 'Normal',
          morningLat: params.latitude ?? null,
          morningLng: params.longitude ?? null,
          morningAccuracyM: params.accuracyM ?? null,
          morningDistanceM: distanceM,
          morningLocationStatus: distanceM !== null ? 'Verified' : 'Recorded',
          classification: 'Present',
          notes: `Auto punch-in on campus entry (${hhmm} IST).`,
        });
        autoPunchInApplied = true;
      } else if (!existingAtt.morningTime) {
        await tx
          .update(attendanceRecords)
          .set({
            morningTime: hhmm,
            morningStatus: existingAtt.morningStatus || 'Normal',
            morningLat: params.latitude ?? null,
            morningLng: params.longitude ?? null,
            morningAccuracyM: params.accuracyM ?? null,
            morningDistanceM: distanceM,
            morningLocationStatus: distanceM !== null ? 'Verified' : 'Recorded',
            updatedAt: new Date(),
          })
          .where(eq(attendanceRecords.id, existingAtt.id));
        autoPunchInApplied = true;
      }

      if (autoPunchInApplied) {
        await emitNotification(tx, {
          recipientUserIds: [params.user.id],
          institutionId: instId,
          department: params.user.department,
          eventType: 'AUTO_PUNCH_IN',
          title: 'Auto Punch-In Recorded',
          message: `Campus entry detected at ${hhmm} IST. Attendance punch-in saved.`,
          relatedEntityType: 'GEOFENCE_EVENT',
          relatedEntityId: inserted.id,
        });
      }
    } else if (status === 'PENDING_EXIT') {
      await emitNotification(tx, {
        recipientUserIds: [params.user.id],
        institutionId: instId,
        department: params.user.department,
        eventType: 'CAMPUS_EXIT',
        title: 'Campus Exit Recorded (Pending Return)',
        message: `Exit detected at ${hhmm} IST. Punch-out is NOT finalized immediately; return will close this exit interval.`,
        relatedEntityType: 'GEOFENCE_EVENT',
        relatedEntityId: inserted.id,
      });
    } else if (
      status !== 'IGNORED_DUPLICATE' &&
      status !== 'LOW_ACCURACY' &&
      status !== 'OUTSIDE_GEOFENCE' &&
      resolvedType === 'RE_ENTER'
    ) {
      await emitNotification(tx, {
        recipientUserIds: [params.user.id],
        institutionId: instId,
        department: params.user.department,
        eventType: 'CAMPUS_RE_ENTER',
        title: 'Campus Re-Entry Recorded',
        message: `Re-entry detected at ${hhmm} IST. Cumulative permission usage updated.`,
        relatedEntityType: 'GEOFENCE_EVENT',
        relatedEntityId: inserted.id,
      });
    }

    const summary = await recalculateDailyPermissionSummary(tx, {
      userId: params.user.id,
      institutionId: instId,
      date: dateStr,
    });

    await tx.insert(auditLogs).values({
      userId: params.user.id,
      actorUserId: params.user.id,
      actorRole: normalizeRole(params.user.role),
      institutionId: instId,
      department: params.user.department || '',
      entityType: 'GEOFENCE',
      entityId: String(inserted.id),
      action: 'CREATE',
      summary: `Geofence ${resolvedType} (${status}) at ${hhmm} IST`,
      remarks: noteReason,
      newState: { eventType: resolvedType, status, hhmm, distanceM, accuracyM: params.accuracyM, autoPunchInApplied },
    });

    return {
      event: mapGeofenceEventDTO(inserted),
      summary,
      deduplicated: false,
      autoPunchInApplied,
    };
  });
}

/**
 * End-of-Day Reconciliation (11:59 PM IST):
 * Any user with an unreturned EXIT on `date` gets:
 * - An `AUTO_PUNCH_OUT` event with reason `Auto Punch Out – No Return`
 * - Uses the ORIGINAL exit time as evening punch-out time (does NOT use 11:59 PM!)
 * - Stores reconciliation timestamp separately (`reconciledAt`)
 */
export async function reconcileGeofenceEndOfDay(params: {
  institutionId: number | null;
  date: string;
  actorUserId: number;
  actorRole: UserRole;
}): Promise<{ reconciledUsers: number; details: Array<{ userId: number; originalExitTime: string }> }> {
  const eventsQuery = await db
    .select()
    .from(geofenceEvents)
    .where(eq(geofenceEvents.date, params.date))
    .orderBy(asc(geofenceEvents.eventTimestamp), asc(geofenceEvents.id));

  const byUser = new Map<number, typeof eventsQuery>();
  for (const ev of eventsQuery) {
    if (params.institutionId && ev.institutionId && ev.institutionId !== params.institutionId) continue;
    const list = byUser.get(ev.userId) ?? [];
    list.push(ev);
    byUser.set(ev.userId, list);
  }

  const now = new Date();
  const details: Array<{ userId: number; originalExitTime: string }> = [];

  await db.transaction(async (tx) => {
    for (const [userId, evList] of byUser.entries()) {
      const valid = evList.filter(
        (e) =>
          e.status !== 'IGNORED_DUPLICATE' &&
          e.status !== 'LOW_ACCURACY' &&
          e.status !== 'OUTSIDE_GEOFENCE',
      );
      if (valid.length === 0) continue;
      const last = valid[valid.length - 1];
      if (last.eventType !== 'EXIT') continue; // returned or already reconciled

      const originalExitTime = getIstTimeHHmm(last.eventTimestamp);
      const instId = last.institutionId ?? params.institutionId;

      await tx
        .update(geofenceEvents)
        .set({ status: 'RECONCILED', reconciledAt: now })
        .where(eq(geofenceEvents.id, last.id));

      await tx.insert(geofenceEvents).values({
        userId,
        institutionId: instId,
        department: last.department,
        date: params.date,
        eventType: 'AUTO_PUNCH_OUT',
        eventTimestamp: last.eventTimestamp, // ORIGINAL exit time preserved!
        source: 'AUTO_GPS',
        status: 'RECONCILED',
        reconciledAt: now,
        reason: 'Auto Punch Out – No Return',
      });

      const [existingAtt] = await tx
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.userId, userId), eq(attendanceRecords.date, params.date)))
        .limit(1);

      if (existingAtt) {
        const noteAppend = `Auto Punch Out – No Return (original exit ${originalExitTime} IST, reconciled at ${getIstTimeHHmm(now)} IST).`;
        await tx
          .update(attendanceRecords)
          .set({
            eveningTime: originalExitTime,
            eveningStatus: 'Early Exit',
            notes: existingAtt.notes ? `${existingAtt.notes} | ${noteAppend}` : noteAppend,
            updatedAt: now,
          })
          .where(eq(attendanceRecords.id, existingAtt.id));
      }

      await tx
        .insert(dailyPermissionSummaries)
        .values({
          userId,
          institutionId: instId,
          date: params.date,
          autoPunchOutAt: last.eventTimestamp,
          reconciledAt: now,
          reconcileReason: 'Auto Punch Out – No Return',
          hasPendingExit: false,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [dailyPermissionSummaries.userId, dailyPermissionSummaries.date],
          set: {
            autoPunchOutAt: last.eventTimestamp,
            reconciledAt: now,
            reconcileReason: 'Auto Punch Out – No Return',
            hasPendingExit: false,
            updatedAt: now,
          },
        });

      await recalculateDailyPermissionSummary(tx, {
        userId,
        institutionId: instId,
        date: params.date,
      });

      await tx.insert(auditLogs).values({
        userId,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        institutionId: instId,
        department: last.department,
        entityType: 'GEOFENCE',
        entityId: String(last.id),
        action: 'RECALCULATE',
        summary: `EOD reconciliation: Auto Punch Out – No Return using original exit ${originalExitTime} IST`,
        remarks: 'Auto Punch Out – No Return',
        newState: { date: params.date, originalExitTime, reconciledAt: now.toISOString() },
      });

      details.push({ userId, originalExitTime });
    }
  });

  return { reconciledUsers: details.length, details };
}

export function mapGeofenceEventDTO(
  row: typeof geofenceEvents.$inferSelect,
  memberName?: string,
  employeeId?: string,
): GeofenceEventDTO {
  return {
    id: row.id,
    userId: row.userId,
    memberName,
    employeeId,
    institutionId: row.institutionId,
    department: row.department,
    date: row.date,
    eventType: row.eventType,
    eventTimestamp: row.eventTimestamp.toISOString(),
    eventTimeIst: getIstTimeHHmm(row.eventTimestamp),
    latitude: row.latitude,
    longitude: row.longitude,
    accuracyM: row.accuracyM,
    distanceM: row.distanceM,
    source: row.source,
    status: row.status,
    reconciledAt: row.reconciledAt ? row.reconciledAt.toISOString() : null,
    reason: row.reason,
    clientEventId: row.clientEventId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapPermissionDTO(
  row: typeof permissionApplications.$inferSelect,
  extra?: { memberName?: string; employeeId?: string; reviewedByName?: string | null },
): PermissionApplicationDTO {
  return {
    id: row.id,
    userId: row.userId,
    memberName: extra?.memberName,
    employeeId: extra?.employeeId,
    institutionId: row.institutionId,
    department: row.department,
    date: row.date,
    permissionType: row.permissionType,
    expectedExitTime: row.expectedExitTime,
    expectedReturnTime: row.expectedReturnTime,
    category: row.category,
    description: row.description,
    proofFileName: row.proofFileName,
    proofMimeType: row.proofMimeType,
    hasProof: Boolean(row.proofFileName && row.proofBase64),
    status: row.status,
    approvedMinutes: row.approvedMinutes,
    varianceMinutes: row.varianceMinutes,
    reviewedByUserId: row.reviewedByUserId,
    reviewedByName: extra?.reviewedByName ?? null,
    reviewedByRole: row.reviewedByRole,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    remarks: row.remarks,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/*                       VISIBILITY CONFIGURATION                             */
/* -------------------------------------------------------------------------- */

export async function getVisibilityMatrix(institutionId: number | null): Promise<{
  coordinatorRules: CoordinatorVisibilityRuleDTO[];
  designationRules: DesignationVisibilityRuleDTO[];
  departments: string[];
}> {
  const [coordRows, desigRows, deptRows, cVis, dVis] = await Promise.all([
    db.select().from(coordinators).where(eq(coordinators.isActive, true)).orderBy(asc(coordinators.name)),
    db.select().from(designations).where(eq(designations.isActive, true)).orderBy(asc(designations.name)),
    db.select().from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.name)),
    db.select().from(coordinatorVisibility),
    db.select().from(designationVisibility),
  ]);

  const deptNames = deptRows
    .filter((d) => !institutionId || !d.institutionId || d.institutionId === institutionId)
    .map((d) => d.name);

  const cVisMap = new Map(
    cVis.map((v) => [`${v.coordinatorId}::${v.departmentName.toLowerCase()}`, v.isVisible]),
  );
  const dVisMap = new Map(
    dVis.map((v) => [`${v.designationId}::${v.departmentName.toLowerCase()}`, v.isVisible]),
  );

  const coordinatorRules: CoordinatorVisibilityRuleDTO[] = [];
  for (const c of coordRows) {
    if (institutionId && c.institutionId && c.institutionId !== institutionId) continue;
    for (const deptName of deptNames) {
      const key = `${c.id}::${deptName.toLowerCase()}`;
      const isVisible = cVisMap.has(key)
        ? Boolean(cVisMap.get(key))
        : c.scope === 'office_only'
          ? deptName.toLowerCase() === 'office'
          : c.scope === 'institution' || c.scope === 'global' || c.department.toLowerCase() === deptName.toLowerCase();
      coordinatorRules.push({
        coordinatorId: c.id,
        coordinatorName: c.name,
        coordinatorDepartment: c.department,
        scope: c.scope,
        departmentName: deptName,
        isVisible,
      });
    }
  }

  const designationRules: DesignationVisibilityRuleDTO[] = [];
  for (const d of desigRows) {
    if (institutionId && d.institutionId && d.institutionId !== institutionId) continue;
    for (const deptName of deptNames) {
      const key = `${d.id}::${deptName.toLowerCase()}`;
      designationRules.push({
        designationId: d.id,
        designationName: d.name,
        departmentName: deptName,
        isVisible: dVisMap.has(key) ? Boolean(dVisMap.get(key)) : true,
      });
    }
  }

  return { coordinatorRules, designationRules, departments: deptNames };
}

/* -------------------------------------------------------------------------- */
/*                          SCOPED AUDIT LOG VIEWER                           */
/* -------------------------------------------------------------------------- */

export async function getScopedAuditLogs(params: {
  viewerRole: UserRole;
  viewerUserId: number;
  viewerInstitutionId: number | null;
  viewerDepartment: string;
  institutionIdFilter?: number | null;
  entityType?: string;
  limit?: number;
}): Promise<AuditLogDTO[]> {
  const rows = await db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(Math.min(250, params.limit ?? 100));

  const userRows = await db
    .select({ id: users.id, displayName: users.displayName, email: users.email })
    .from(users);
  const nameMap = new Map(userRows.map((u) => [u.id, u.displayName || u.email]));

  return rows
    .filter((row) => {
      if (params.entityType && row.entityType !== params.entityType) return false;
      if (params.viewerRole === 'master') {
        if (params.institutionIdFilter && row.institutionId !== params.institutionIdFilter) {
          return false;
        }
        return true;
      }
      if (
        params.viewerInstitutionId &&
        row.institutionId &&
        row.institutionId !== params.viewerInstitutionId
      ) {
        return false;
      }
      if (params.viewerRole === 'hod') {
        return (
          row.department.trim().toLowerCase() === params.viewerDepartment.trim().toLowerCase() ||
          row.userId === params.viewerUserId ||
          row.actorUserId === params.viewerUserId
        );
      }
      if (params.viewerRole === 'employee' || params.viewerRole === 'office_staff') {
        return row.userId === params.viewerUserId;
      }
      return true;
    })
    .map((r) => ({
      id: r.id,
      actorUserId: r.actorUserId,
      actorName: r.actorUserId ? nameMap.get(r.actorUserId) || `User #${r.actorUserId}` : nameMap.get(r.userId) || `User #${r.userId}`,
      actorRole: r.actorRole,
      institutionId: r.institutionId,
      department: r.department,
      entityType: r.entityType,
      entityId: r.entityId,
      action: r.action,
      summary: r.summary,
      remarks: r.remarks,
      previousState: r.previousState,
      newState: r.newState,
      createdAt: r.createdAt.toISOString(),
    }));
}

export async function getLeaveApprovalHistoryMap(leaveIds: number[]) {
  const map = new Map<
    number,
    Array<{
      id: number;
      leaveId: number;
      actorUserId: number | null;
      actorName: string;
      actorRole: string;
      fromStatus: string;
      toStatus: string;
      action: string;
      remarks: string;
      meetingCompleted: boolean;
      createdAt: string;
    }>
  >();
  if (leaveIds.length === 0) return map;

  const [histRows, userRows] = await Promise.all([
    db
      .select()
      .from(leaveApprovalHistory)
      .where(inArray(leaveApprovalHistory.leaveId, leaveIds))
      .orderBy(asc(leaveApprovalHistory.createdAt)),
    db.select({ id: users.id, displayName: users.displayName, email: users.email }).from(users),
  ]);
  const nameMap = new Map(userRows.map((u) => [u.id, u.displayName || u.email]));

  for (const h of histRows) {
    const list = map.get(h.leaveId) ?? [];
    list.push({
      id: h.id,
      leaveId: h.leaveId,
      actorUserId: h.actorUserId,
      actorName: h.actorUserId ? nameMap.get(h.actorUserId) || `User #${h.actorUserId}` : 'System',
      actorRole: h.actorRole,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      action: h.action,
      remarks: h.remarks,
      meetingCompleted: h.meetingCompleted,
      createdAt: h.createdAt.toISOString(),
    });
    map.set(h.leaveId, list);
  }
  return map;
}

export async function getLeaveRevocationMap(leaveIds: number[]) {
  const map = new Map<
    number,
    {
      id: number;
      leaveId: number;
      revokedByUserId: number | null;
      revokedByName: string;
      revokedByRole: string;
      reason: string;
      restoredDays: number;
      restoredLopDays: number;
      createdAt: string;
    }
  >();
  if (leaveIds.length === 0) return map;
  const [rows, userRows] = await Promise.all([
    db
      .select()
      .from(leaveRevocationHistory)
      .where(inArray(leaveRevocationHistory.leaveId, leaveIds)),
    db.select({ id: users.id, displayName: users.displayName, email: users.email }).from(users),
  ]);
  const nameMap = new Map(userRows.map((u) => [u.id, u.displayName || u.email]));
  for (const r of rows) {
    map.set(r.leaveId, {
      id: r.id,
      leaveId: r.leaveId,
      revokedByUserId: r.revokedByUserId,
      revokedByName: r.revokedByUserId ? nameMap.get(r.revokedByUserId) || `User #${r.revokedByUserId}` : 'Principal',
      revokedByRole: r.revokedByRole,
      reason: r.reason,
      restoredDays: r.restoredDays,
      restoredLopDays: r.restoredLopDays,
      createdAt: r.createdAt.toISOString(),
    });
  }
  return map;
}

export async function getOrComputeTodayPermissionSummary(
  userId: number,
  institutionId: number | null,
  date: string = getIstDateStr(),
): Promise<DailyPermissionSummaryDTO> {
  const [existing] = await db
    .select()
    .from(dailyPermissionSummaries)
    .where(and(eq(dailyPermissionSummaries.userId, userId), eq(dailyPermissionSummaries.date, date)))
    .limit(1);
  if (existing) {
    return {
      date: existing.date,
      entitlementMinutes: existing.entitlementMinutes,
      totalExitMinutes: existing.totalExitMinutes,
      specialExemptMinutes: existing.specialExemptMinutes,
      ordinaryConsumedMinutes: existing.ordinaryConsumedMinutes,
      remainingMinutes: existing.remainingMinutes,
      exitCount: existing.exitCount,
      returnCount: existing.returnCount,
      classification: existing.classification,
      hasPendingExit: existing.hasPendingExit,
      hasPendingRequest: existing.hasPendingRequest,
      autoPunchOutAt: existing.autoPunchOutAt ? existing.autoPunchOutAt.toISOString() : null,
      reconciledAt: existing.reconciledAt ? existing.reconciledAt.toISOString() : null,
      reconcileReason: existing.reconcileReason,
      windowStart: PERMISSION_WINDOW_START_HHMM,
      windowEnd: PERMISSION_WINDOW_END_HHMM,
    };
  }
  return {
    date,
    entitlementMinutes: ORDINARY_PERMISSION_DAILY_LIMIT_MIN,
    totalExitMinutes: 0,
    specialExemptMinutes: 0,
    ordinaryConsumedMinutes: 0,
    remainingMinutes: ORDINARY_PERMISSION_DAILY_LIMIT_MIN,
    exitCount: 0,
    returnCount: 0,
    classification: 'Normal',
    hasPendingExit: false,
    hasPendingRequest: false,
    autoPunchOutAt: null,
    reconciledAt: null,
    reconcileReason: '',
    windowStart: PERMISSION_WINDOW_START_HHMM,
    windowEnd: PERMISSION_WINDOW_END_HHMM,
  };
}

export function validateDurationMinutes(exitHHmm: string, returnHHmm: string): number | null {
  const s = parseHHmmToMinutes(exitHHmm);
  const e = parseHHmmToMinutes(returnHHmm);
  if (s === null || e === null || e <= s) return null;
  return e - s;
}
