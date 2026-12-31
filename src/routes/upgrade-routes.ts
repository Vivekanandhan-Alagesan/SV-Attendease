import type { Express, Request, Response, NextFunction } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  auditLogs,
  coordinatorVisibility,
  coordinators,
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
  policySettings,
  users,
} from '../db/schema.ts';
import { recomputeUserLedgerInTx } from '../db/service.ts';
import {
  assignInstitutionSubMaster,
  emitNotification,
  ensureDefaultInstitution,
  findApproverUserIds,
  getInstitutionGeofenceConfig,
  getLeaveApprovalHistoryMap,
  getLeaveRevocationMap,
  getOrComputeTodayPermissionSummary,
  getScopedAuditLogs,
  getUserNotifications,
  getVisibilityMatrix,
  listInstitutionsWithStats,
  listSubMasterAssignments,
  mapGeofenceEventDTO,
  mapPermissionDTO,
  recalculateDailyPermissionSummary,
  reconcileGeofenceEndOfDay,
  recordGeofenceEvent,
  resolveInstitutionId,
  validateDurationMinutes,
} from '../db/upgrade-service.ts';
import { getIstDateStr, getIstTimeHHmm } from '../shared/ist.ts';
import {
  PRIMARY_OWNER_EMAIL,
  canApprovePermissions,
  canManageGeofence,
  canManageInstitutions,
  canManageSubMasters,
  canManageVisibility,
  canViewAuditLogs,
  canViewLeaveApprovalsQueue,
  normalizeRole,
  type UserRole,
} from '../shared/rbac.ts';
import {
  LEAVE_STATUSES,
  SPECIAL_PERMISSION_CATEGORIES,
  canRevokeLeaveRecord,
  isVisibleToPrincipal,
  validateHodLeaveTransition,
  validatePrincipalLeaveTransition,
  type HodLeaveAction,
  type PrincipalLeaveAction,
} from '../shared/workflow.ts';

type AuthedRequest = Request & { dbUser?: typeof users.$inferSelect };
type RequireAuthMiddleware = (req: AuthedRequest, res: Response, next: NextFunction) => void;

const ALLOWED_PROOF_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

const institutionSchema = z.object({
  name: z.string().trim().min(2).max(200),
  code: z.string().trim().min(2).max(32),
  campusName: z.string().trim().min(2).max(120).optional(),
  campusLatitude: z.number().min(-90).max(90).nullable().optional(),
  campusLongitude: z.number().min(-180).max(180).nullable().optional(),
  geofenceRadiusMeters: z.number().int().min(20).max(5000).optional(),
  geofenceMaxAccuracyMeters: z.number().int().min(10).max(1000).optional(),
  geofenceHysteresisMeters: z.number().int().min(0).max(500).optional(),
  geofenceEnabled: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

const geofenceEventSchema = z.object({
  eventType: z.enum(['ENTER', 'EXIT', 'RE_ENTER', 'MANUAL_CORRECTION']),
  timestamp: z.string().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  accuracyM: z.number().min(0).max(50000).nullable().optional(),
  source: z.enum(['AUTO_GPS', 'MANUAL', 'ADMIN_CORRECTION']).optional(),
  reason: z.string().max(400).optional(),
  clientEventId: z.string().max(120).nullable().optional(),
});

const permissionCreateSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  permissionType: z.enum(['ORDINARY', 'SPECIAL']).default('ORDINARY'),
  expectedExitTime: z.string().regex(/^\d{1,2}:\d{2}$/),
  expectedReturnTime: z.string().regex(/^\d{1,2}:\d{2}$/),
  category: z.string().trim().min(2).max(80).default('Other'),
  description: z.string().trim().min(2).max(1000),
  proofFileName: z.string().max(200).nullable().optional(),
  proofMimeType: z.string().max(100).nullable().optional(),
  proofBase64: z.string().max(3_000_000).nullable().optional(),
});

export function registerUpgradeRoutes(app: Express, requireAuth: RequireAuthMiddleware) {
  /* ------------------------------------------------------------------------ */
  /*                      INSTITUTIONS & SUB MASTERS                          */
  /* ------------------------------------------------------------------------ */

  app.get('/api/institutions', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      const all = await listInstitutionsWithStats();
      if (role === 'master') {
        res.json({ institutions: all });
        return;
      }
      const myInstId = await resolveInstitutionId(user.institutionId);
      res.json({ institutions: all.filter((i) => i.id === myInstId) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load institutions.' });
    }
  });

  app.post('/api/institutions', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      if (!canManageInstitutions(normalizeRole(user.role))) {
        res.status(403).json({ error: 'Only Master can create institutions.' });
        return;
      }
      const parsed = institutionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid institution data.' });
        return;
      }
      const d = parsed.data;
      const [created] = await db
        .insert(institutions)
        .values({
          name: d.name,
          code: d.code.toUpperCase(),
          campusName: d.campusName ?? 'Main Campus',
          campusLatitude: d.campusLatitude ?? null,
          campusLongitude: d.campusLongitude ?? null,
          geofenceRadiusMeters: d.geofenceRadiusMeters ?? 200,
          geofenceMaxAccuracyMeters: d.geofenceMaxAccuracyMeters ?? 150,
          geofenceHysteresisMeters: d.geofenceHysteresisMeters ?? 25,
          geofenceEnabled: d.geofenceEnabled ?? false,
          timezone: 'Asia/Kolkata',
          isActive: d.isActive ?? true,
        })
        .returning();

      await db.insert(auditLogs).values({
        userId: user.id,
        actorUserId: user.id,
        actorRole: 'master',
        institutionId: created.id,
        department: user.department,
        entityType: 'INSTITUTION',
        entityId: String(created.id),
        action: 'CREATE',
        summary: `Created institution ${created.name} (${created.code}).`,
        newState: created,
      });

      res.status(201).json({ institution: created });
    } catch (err) {
      const msg = (err as Error).message || 'Failed to create institution.';
      res.status(msg.includes('unique') ? 409 : 500).json({ error: msg });
    }
  });

  app.put('/api/institutions/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      if (!canManageInstitutions(normalizeRole(user.role))) {
        res.status(403).json({ error: 'Only Master can update institutions.' });
        return;
      }
      const instId = Number(req.params.id);
      if (!Number.isInteger(instId)) {
        res.status(400).json({ error: 'Invalid institution ID.' });
        return;
      }
      const parsed = institutionSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update data.' });
        return;
      }
      const [prev] = await db.select().from(institutions).where(eq(institutions.id, instId)).limit(1);
      if (!prev) {
        res.status(404).json({ error: 'Institution not found.' });
        return;
      }
      const d = parsed.data;
      const [updated] = await db
        .update(institutions)
        .set({
          name: d.name ?? prev.name,
          code: d.code ? d.code.toUpperCase() : prev.code,
          campusName: d.campusName ?? prev.campusName,
          campusLatitude: d.campusLatitude !== undefined ? d.campusLatitude : prev.campusLatitude,
          campusLongitude: d.campusLongitude !== undefined ? d.campusLongitude : prev.campusLongitude,
          geofenceRadiusMeters: d.geofenceRadiusMeters ?? prev.geofenceRadiusMeters,
          geofenceMaxAccuracyMeters: d.geofenceMaxAccuracyMeters ?? prev.geofenceMaxAccuracyMeters,
          geofenceHysteresisMeters: d.geofenceHysteresisMeters ?? prev.geofenceHysteresisMeters,
          geofenceEnabled: d.geofenceEnabled ?? prev.geofenceEnabled,
          isActive: d.isActive ?? prev.isActive,
          updatedAt: new Date(),
        })
        .where(eq(institutions.id, instId))
        .returning();

      await db.insert(auditLogs).values({
        userId: user.id,
        actorUserId: user.id,
        actorRole: 'master',
        institutionId: updated.id,
        department: user.department,
        entityType: 'INSTITUTION',
        entityId: String(updated.id),
        action: 'UPDATE',
        summary: `Updated institution ${updated.name}.`,
        previousState: prev,
        newState: updated,
      });

      res.json({ institution: updated });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to update institution.' });
    }
  });

  app.get('/api/sub-masters', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      if (!canManageSubMasters(normalizeRole(user.role))) {
        res.status(403).json({ error: 'Only Master can view Sub Master assignments.' });
        return;
      }
      const [assignments, eligibleUsers] = await Promise.all([
        listSubMasterAssignments(),
        db
          .select({
            id: users.id,
            displayName: users.displayName,
            email: users.email,
            employeeId: users.employeeId,
            department: users.department,
            role: users.role,
            institutionId: users.institutionId,
          })
          .from(users)
          .where(and(eq(users.isActive, true), eq(users.approvalStatus, 'approved')))
          .orderBy(asc(users.displayName)),
      ]);
      res.json({ assignments, eligibleUsers: eligibleUsers.filter((u) => normalizeRole(u.role) !== 'master') });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load Sub Masters.' });
    }
  });

  app.post('/api/sub-masters', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      if (!canManageSubMasters(normalizeRole(user.role))) {
        res.status(403).json({ error: 'Only Master can assign Sub Masters.' });
        return;
      }
      const schema = z.object({
        institutionId: z.number().int().positive(),
        userId: z.number().int().positive(),
        replaceExisting: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid Sub Master assignment payload.' });
        return;
      }
      const assignment = await assignInstitutionSubMaster({
        ...parsed.data,
        actorUserId: user.id,
      });
      res.status(201).json({ assignment });
    } catch (err) {
      const msg = (err as Error).message || 'Failed to assign Sub Master.';
      res.status(msg.includes('already has an active') ? 409 : 400).json({ error: msg });
    }
  });

  app.patch('/api/sub-masters/:id/deactivate', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      if (!canManageSubMasters(normalizeRole(user.role))) {
        res.status(403).json({ error: 'Only Master can deactivate Sub Masters.' });
        return;
      }
      const assignmentId = Number(req.params.id);
      const [existing] = await db
        .select()
        .from(institutionSubMasters)
        .where(eq(institutionSubMasters.id, assignmentId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Sub Master assignment not found.' });
        return;
      }
      await db.transaction(async (tx) => {
        await tx
          .update(institutionSubMasters)
          .set({ isActive: false, deactivatedAt: new Date(), updatedAt: new Date() })
          .where(eq(institutionSubMasters.id, assignmentId));
        await tx
          .update(users)
          .set({ isSubMasterActive: false, role: 'admin', updatedAt: new Date() })
          .where(eq(users.id, existing.userId));
        await tx.insert(auditLogs).values({
          userId: existing.userId,
          actorUserId: user.id,
          actorRole: 'master',
          institutionId: existing.institutionId,
          entityType: 'SUB_MASTER',
          entityId: String(assignmentId),
          action: 'STATUS_CHANGE',
          summary: 'Deactivated Sub Master assignment.',
          previousState: existing,
          newState: { isActive: false },
        });
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to deactivate Sub Master.' });
    }
  });

  /* ------------------------------------------------------------------------ */
  /*                     GEOFENCE & AUTO-ATTENDANCE                           */
  /* ------------------------------------------------------------------------ */

  app.get('/api/geofence/config', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const requestedInst = req.query.institutionId ? Number(req.query.institutionId) : null;
      const instId =
        normalizeRole(user.role) === 'master' && requestedInst
          ? requestedInst
          : await resolveInstitutionId(user.institutionId);
      const config = await getInstitutionGeofenceConfig(instId);
      res.json({ config });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load geofence config.' });
    }
  });

  app.put('/api/geofence/config', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (!canManageGeofence(role)) {
        res.status(403).json({ error: 'Only Master or Sub Master can update institution geofence settings.' });
        return;
      }
      const requestedInst = req.body?.institutionId ? Number(req.body.institutionId) : null;
      const instId =
        role === 'master' && requestedInst
          ? requestedInst
          : await resolveInstitutionId(user.institutionId);

      const schema = z.object({
        geofenceEnabled: z.boolean(),
        campusName: z.string().trim().min(2).max(120),
        campusLatitude: z.number().min(-90).max(90).nullable(),
        campusLongitude: z.number().min(-180).max(180).nullable(),
        geofenceRadiusMeters: z.number().int().min(20).max(5000),
        geofenceMaxAccuracyMeters: z.number().int().min(10).max(1000),
        geofenceHysteresisMeters: z.number().int().min(0).max(500).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid geofence settings.' });
        return;
      }

      if (
        parsed.data.geofenceEnabled &&
        (parsed.data.campusLatitude === null || parsed.data.campusLongitude === null)
      ) {
        res.status(400).json({ error: 'Campus latitude and longitude are required before enabling GPS geofence.' });
        return;
      }

      const [prev] = await db.select().from(institutions).where(eq(institutions.id, instId)).limit(1);
      if (!prev) {
        await ensureDefaultInstitution();
      }
      const [updated] = await db
        .update(institutions)
        .set({
          geofenceEnabled: parsed.data.geofenceEnabled,
          campusName: parsed.data.campusName,
          campusLatitude: parsed.data.campusLatitude,
          campusLongitude: parsed.data.campusLongitude,
          geofenceRadiusMeters: parsed.data.geofenceRadiusMeters,
          geofenceMaxAccuracyMeters: parsed.data.geofenceMaxAccuracyMeters,
          geofenceHysteresisMeters: parsed.data.geofenceHysteresisMeters ?? 25,
          updatedAt: new Date(),
        })
        .where(eq(institutions.id, instId))
        .returning();

      // Keep canonical policy_settings geofence columns synced with institutions
      const syncFields = {
        geofenceEnabled: parsed.data.geofenceEnabled,
        campusName: parsed.data.campusName,
        campusLatitude: parsed.data.campusLatitude,
        campusLongitude: parsed.data.campusLongitude,
        geofenceRadiusMeters: parsed.data.geofenceRadiusMeters,
        geofenceMaxAccuracyMeters: parsed.data.geofenceMaxAccuracyMeters,
        updatedAt: new Date(),
      };
      const [primaryOwner] = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`LOWER(${users.email}) = ${PRIMARY_OWNER_EMAIL}`)
        .limit(1);
      const syncUserIds = Array.from(
        new Set([user.id, ...(primaryOwner ? [primaryOwner.id] : [])]),
      );
      await db
        .update(policySettings)
        .set(syncFields)
        .where(inArray(policySettings.userId, syncUserIds));

      await db.insert(auditLogs).values({
        userId: user.id,
        actorUserId: user.id,
        actorRole: role,
        institutionId: instId,
        department: user.department,
        entityType: 'GEOFENCE',
        entityId: String(instId),
        action: 'UPDATE',
        summary: `Updated geofence settings for ${updated.name} (enabled=${updated.geofenceEnabled}, radius=${updated.geofenceRadiusMeters}m).`,
        previousState: prev ?? null,
        newState: updated,
      });

      res.json({ config: await getInstitutionGeofenceConfig(instId) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to save geofence config.' });
    }
  });

  app.post('/api/geofence/events', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      // Support both single event and offline queue batch `{ events: [...] }`
      if (Array.isArray(req.body?.events)) {
        const batchSchema = z.object({ events: z.array(geofenceEventSchema).min(1).max(100) });
        const parsedBatch = batchSchema.safeParse(req.body);
        if (!parsedBatch.success) {
          res.status(400).json({ error: parsedBatch.error.issues[0]?.message || 'Invalid offline event batch.' });
          return;
        }
        const results = [];
        for (const ev of parsedBatch.data.events) {
          const r = await recordGeofenceEvent({ user, ...ev });
          if (r.autoPunchInApplied) {
            await db.transaction((tx) => recomputeUserLedgerInTx(tx, user.id, r.event.date));
          }
          results.push(r);
        }
        res.status(201).json({
          syncedCount: results.length,
          deduplicatedCount: results.filter((r) => r.deduplicated).length,
          results,
        });
        return;
      }

      const parsed = geofenceEventSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid geofence event.' });
        return;
      }
      const result = await recordGeofenceEvent({ user, ...parsed.data });
      if (result.autoPunchInApplied) {
        await db.transaction((tx) => recomputeUserLedgerInTx(tx, user.id, result.event.date));
      }
      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to record geofence event.' });
    }
  });

  app.get('/api/geofence/events', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      const date =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : getIstDateStr();
      const targetUserId = req.query.userId ? Number(req.query.userId) : user.id;

      const isSelf = targetUserId === user.id;
      const canViewOthers =
        role === 'master' ||
        role === 'sub_master' ||
        role === 'admin' ||
        role === 'hr' ||
        role === 'principal' ||
        role === 'hod';

      const rows = await db
        .select()
        .from(geofenceEvents)
        .where(
          isSelf || !canViewOthers
            ? and(eq(geofenceEvents.userId, user.id), eq(geofenceEvents.date, date))
            : eq(geofenceEvents.date, date),
        )
        .orderBy(asc(geofenceEvents.eventTimestamp), asc(geofenceEvents.id));

      const instId = await resolveInstitutionId(user.institutionId);
      const filtered = rows.filter((r) => {
        if (isSelf || !canViewOthers) return r.userId === user.id;
        if (role !== 'master' && r.institutionId && r.institutionId !== instId) return false;
        if (role === 'hod') {
          return r.department.trim().toLowerCase() === user.department.trim().toLowerCase();
        }
        return true;
      });

      const userRows = await db
        .select({ id: users.id, displayName: users.displayName, employeeId: users.employeeId })
        .from(users);
      const uMap = new Map(userRows.map((u) => [u.id, u]));

      const summary = await getOrComputeTodayPermissionSummary(user.id, instId, date);
      const config = await getInstitutionGeofenceConfig(instId);

      res.json({
        date,
        config,
        summary,
        events: filtered.map((r) =>
          mapGeofenceEventDTO(r, uMap.get(r.userId)?.displayName, uMap.get(r.userId)?.employeeId),
        ),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load geofence events.' });
    }
  });

  app.post('/api/geofence/reconcile', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (!canManageGeofence(role) && role !== 'admin' && role !== 'hr') {
        res.status(403).json({ error: 'Only Master, Sub Master, Admin, or HR can trigger EOD reconciliation.' });
        return;
      }
      const date =
        typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
          ? req.body.date
          : getIstDateStr();
      const instId =
        role === 'master' && req.body?.institutionId
          ? Number(req.body.institutionId)
          : await resolveInstitutionId(user.institutionId);

      const result = await reconcileGeofenceEndOfDay({
        institutionId: instId,
        date,
        actorUserId: user.id,
        actorRole: role,
      });
      for (const detail of result.details) {
        await db.transaction((tx) => recomputeUserLedgerInTx(tx, detail.userId, date));
      }
      res.json({ date, ...result });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to reconcile end-of-day exits.' });
    }
  });

  /* ------------------------------------------------------------------------ */
  /*                   PERMISSIONS & SPECIAL PERMISSIONS                      */
  /* ------------------------------------------------------------------------ */

  app.get('/api/permissions/summary', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const date =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : getIstDateStr();
      const instId = await resolveInstitutionId(user.institutionId);
      const summary = await db.transaction((tx) =>
        recalculateDailyPermissionSummary(tx, {
          userId: user.id,
          institutionId: instId,
          date,
        }),
      );
      res.json({ summary, categories: SPECIAL_PERMISSION_CATEGORIES });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to compute permission summary.' });
    }
  });

  app.get('/api/permissions', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const date =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : null;
      const rows = await db
        .select()
        .from(permissionApplications)
        .where(
          date
            ? and(eq(permissionApplications.userId, user.id), eq(permissionApplications.date, date))
            : eq(permissionApplications.userId, user.id),
        )
        .orderBy(desc(permissionApplications.date), desc(permissionApplications.createdAt));

      const reviewerIds = Array.from(
        new Set(rows.map((r) => r.reviewedByUserId).filter((id): id is number => Boolean(id))),
      );
      const reviewers = reviewerIds.length
        ? await db
            .select({ id: users.id, displayName: users.displayName, email: users.email })
            .from(users)
            .where(inArray(users.id, reviewerIds))
        : [];
      const rMap = new Map(reviewers.map((r) => [r.id, r.displayName || r.email]));

      res.json({
        permissions: rows.map((r) =>
          mapPermissionDTO(r, {
            memberName: user.displayName || user.email,
            employeeId: user.employeeId,
            reviewedByName: r.reviewedByUserId ? rMap.get(r.reviewedByUserId) ?? null : null,
          }),
        ),
        categories: SPECIAL_PERMISSION_CATEGORIES,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load permissions.' });
    }
  });

  app.post('/api/permissions', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const parsed = permissionCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid permission request.' });
        return;
      }
      const d = parsed.data;
      const dur = validateDurationMinutes(d.expectedExitTime, d.expectedReturnTime);
      if (dur === null) {
        res.status(400).json({ error: 'Expected return time must be after expected exit time.' });
        return;
      }

      if (d.proofBase64 && d.proofMimeType && !ALLOWED_PROOF_MIMES.has(d.proofMimeType.toLowerCase())) {
        res.status(400).json({ error: 'Unsupported proof file type. Allowed: PDF, PNG, JPEG, WebP.' });
        return;
      }

      const instId = await resolveInstitutionId(user.institutionId);
      const created = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(permissionApplications)
          .values({
            userId: user.id,
            institutionId: instId,
            department: user.department || '',
            date: d.date,
            permissionType: d.permissionType,
            expectedExitTime: d.expectedExitTime,
            expectedReturnTime: d.expectedReturnTime,
            category: d.category,
            description: d.description,
            proofFileName: d.proofFileName ?? null,
            proofMimeType: d.proofMimeType ?? null,
            proofBase64: d.proofBase64 ?? null,
            status: 'PENDING',
            approvedMinutes: 0,
            varianceMinutes: 0,
          })
          .returning();

        await recalculateDailyPermissionSummary(tx, {
          userId: user.id,
          institutionId: instId,
          date: d.date,
        });

        await tx.insert(auditLogs).values({
          userId: user.id,
          actorUserId: user.id,
          actorRole: normalizeRole(user.role),
          institutionId: instId,
          department: user.department || '',
          entityType: 'PERMISSION',
          entityId: String(row.id),
          action: 'CREATE',
          summary: `Submitted ${d.permissionType} permission for ${d.date} (${d.expectedExitTime}–${d.expectedReturnTime}, ${d.category}).`,
          remarks: d.description,
          newState: { date: d.date, permissionType: d.permissionType, status: 'PENDING', category: d.category },
        });

        const hodIds = await findApproverUserIds({
          institutionId: instId,
          department: user.department,
          roles: ['hod'],
        });
        await emitNotification(tx, {
          recipientUserIds: hodIds,
          institutionId: instId,
          department: user.department,
          eventType: 'PERMISSION_APPLIED',
          title: `New ${d.permissionType === 'SPECIAL' ? 'Special ' : ''}Permission Request`,
          message: `${user.displayName || user.email} requested ${d.category} permission on ${d.date} (${d.expectedExitTime}–${d.expectedReturnTime}).`,
          relatedEntityType: 'PERMISSION',
          relatedEntityId: row.id,
        });

        return row;
      });

      res.status(201).json({ permission: mapPermissionDTO(created) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to submit permission request.' });
    }
  });

  app.get('/api/permissions/:id/proof', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const id = Number(req.params.id);
      const [row] = await db
        .select()
        .from(permissionApplications)
        .where(eq(permissionApplications.id, id))
        .limit(1);
      if (!row || !row.proofBase64 || !row.proofMimeType) {
        res.status(404).json({ error: 'Supporting document not found.' });
        return;
      }
      const role = normalizeRole(user.role);
      const isOwner = row.userId === user.id;
      const sameDeptHod =
        role === 'hod' &&
        row.department.trim().toLowerCase() === user.department.trim().toLowerCase();
      if (!isOwner && !sameDeptHod && role !== 'master' && role !== 'sub_master' && role !== 'admin' && role !== 'principal' && role !== 'hr') {
        res.status(403).json({ error: 'Not authorized to view this document.' });
        return;
      }
      const buffer = Buffer.from(row.proofBase64, 'base64');
      res.setHeader('Content-Type', row.proofMimeType);
      res.setHeader('Content-Disposition', `inline; filename="${(row.proofFileName || 'proof').replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to download proof.' });
    }
  });

  app.get('/api/permissions/queue', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (!canApprovePermissions(role) && role !== 'principal' && role !== 'hr') {
        res.status(403).json({ error: 'Not authorized to view permission approval queue.' });
        return;
      }
      const instId = await resolveInstitutionId(user.institutionId);
      const rows = await db
        .select()
        .from(permissionApplications)
        .orderBy(desc(permissionApplications.createdAt));

      const filtered = rows.filter((r) => {
        if (role !== 'master' && r.institutionId && r.institutionId !== instId) return false;
        if (role === 'hod') {
          return r.department.trim().toLowerCase() === user.department.trim().toLowerCase();
        }
        return true;
      });

      const userRows = await db
        .select({ id: users.id, displayName: users.displayName, email: users.email, employeeId: users.employeeId })
        .from(users);
      const uMap = new Map(userRows.map((u) => [u.id, u]));

      res.json({
        queue: filtered.map((r) =>
          mapPermissionDTO(r, {
            memberName: uMap.get(r.userId)?.displayName || uMap.get(r.userId)?.email || 'Staff',
            employeeId: uMap.get(r.userId)?.employeeId || '',
            reviewedByName: r.reviewedByUserId
              ? uMap.get(r.reviewedByUserId)?.displayName || uMap.get(r.reviewedByUserId)?.email || null
              : null,
          }),
        ),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load permission queue.' });
    }
  });

  app.post('/api/permissions/:id/decision', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (!canApprovePermissions(role)) {
        res.status(403).json({ error: 'Only HoD (or authorized admin) can decide permission requests.' });
        return;
      }
      const id = Number(req.params.id);
      const schema = z.object({
        decision: z.enum(['GRANTED', 'REJECTED', 'SPECIAL_APPROVED']),
        remarks: z.string().trim().max(500).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid decision payload.' });
        return;
      }
      const [row] = await db
        .select()
        .from(permissionApplications)
        .where(eq(permissionApplications.id, id))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Permission request not found.' });
        return;
      }
      const instId = await resolveInstitutionId(user.institutionId);
      if (role !== 'master' && row.institutionId && row.institutionId !== instId) {
        res.status(403).json({ error: 'Cross-institution access denied.' });
        return;
      }
      if (role === 'hod' && row.department.trim().toLowerCase() !== user.department.trim().toLowerCase()) {
        res.status(403).json({ error: 'HoD can only review permission requests from their own department.' });
        return;
      }

      const dur = validateDurationMinutes(row.expectedExitTime, row.expectedReturnTime) ?? 0;
      const approvedMinutes =
        parsed.data.decision === 'REJECTED' ? 0 : dur;

      const updated = await db.transaction(async (tx) => {
        const [next] = await tx
          .update(permissionApplications)
          .set({
            status: parsed.data.decision,
            approvedMinutes,
            reviewedByUserId: user.id,
            reviewedByRole: role,
            reviewedAt: new Date(),
            remarks: parsed.data.remarks ?? '',
            updatedAt: new Date(),
          })
          .where(eq(permissionApplications.id, id))
          .returning();

        await recalculateDailyPermissionSummary(tx, {
          userId: row.userId,
          institutionId: row.institutionId,
          date: row.date,
        });

        await tx.insert(auditLogs).values({
          userId: row.userId,
          actorUserId: user.id,
          actorRole: role,
          institutionId: row.institutionId,
          department: row.department,
          entityType: 'PERMISSION',
          entityId: String(id),
          action: parsed.data.decision === 'REJECTED' ? 'REJECT' : 'APPROVE',
          summary: `Permission #${id} decided as ${parsed.data.decision} by ${role.toUpperCase()}.`,
          remarks: parsed.data.remarks ?? '',
          previousState: { status: row.status },
          newState: { status: parsed.data.decision, approvedMinutes },
        });

        const evtType =
          parsed.data.decision === 'GRANTED'
            ? 'PERMISSION_GRANTED'
            : parsed.data.decision === 'SPECIAL_APPROVED'
              ? 'SPECIAL_PERMISSION_APPROVED'
              : 'PERMISSION_REJECTED';

        await emitNotification(tx, {
          recipientUserIds: [row.userId],
          institutionId: row.institutionId,
          department: row.department,
          eventType: evtType,
          title:
            parsed.data.decision === 'SPECIAL_APPROVED'
              ? 'Special Permission Approved (Official Duty)'
              : parsed.data.decision === 'GRANTED'
                ? 'Ordinary Permission Granted'
                : 'Permission Request Rejected',
          message: `Your ${row.category} request for ${row.date} (${row.expectedExitTime}–${row.expectedReturnTime}) was marked ${parsed.data.decision.replace('_', ' ')}.${parsed.data.remarks ? ` Remarks: ${parsed.data.remarks}` : ''}`,
          relatedEntityType: 'PERMISSION',
          relatedEntityId: id,
        });

        return next;
      });

      res.json({ permission: mapPermissionDTO(updated) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to decide permission request.' });
    }
  });

  /* ------------------------------------------------------------------------ */
  /*               TWO-LEVEL LEAVE APPROVAL (HoD -> Principal)                */
  /* ------------------------------------------------------------------------ */

  app.get('/api/leaves/workflow', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (!canViewLeaveApprovalsQueue(role)) {
        res.status(403).json({ error: 'Not authorized to view leave approval queue.' });
        return;
      }
      const instId = await resolveInstitutionId(user.institutionId);
      const [allLeaves, allUsers] = await Promise.all([
        db.select().from(leaveApplications).orderBy(desc(leaveApplications.createdAt)),
        db
          .select({
            id: users.id,
            displayName: users.displayName,
            email: users.email,
            employeeId: users.employeeId,
            department: users.department,
            institutionId: users.institutionId,
          })
          .from(users),
      ]);
      const uMap = new Map(allUsers.map((u) => [u.id, u]));

      const filtered = allLeaves.filter((lv) => {
        const owner = uMap.get(lv.userId);
        const lvInst = lv.institutionId ?? owner?.institutionId ?? instId;
        const lvDept = (lv.department || owner?.department || '').trim().toLowerCase();
        if (role !== 'master' && lvInst !== instId) return false;
        if (role === 'hod') {
          return lvDept === user.department.trim().toLowerCase();
        }
        // CRITICAL: Principal NEVER sees leaves that have not been forwarded by HoD!
        if (role === 'principal') {
          return isVisibleToPrincipal(lv.status);
        }
        return true;
      });

      const ids = filtered.map((l) => l.id);
      const [histMap, revMap] = await Promise.all([
        getLeaveApprovalHistoryMap(ids),
        getLeaveRevocationMap(ids),
      ]);

      res.json({
        viewerRole: role,
        leaves: filtered.map((l) => {
          const owner = uMap.get(l.userId);
          return {
            id: l.id,
            userId: l.userId,
            memberName: owner?.displayName || owner?.email || 'Staff',
            employeeId: owner?.employeeId || '',
            department: l.department || owner?.department || '',
            institutionId: l.institutionId ?? owner?.institutionId ?? instId,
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
            history: histMap.get(l.id) ?? [],
            revocation: revMap.get(l.id) ?? null,
            createdAt: l.createdAt.toISOString(),
            updatedAt: l.updatedAt.toISOString(),
          };
        }),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load leave workflow queue.' });
    }
  });

  app.post('/api/leaves/:id/hod-decision', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (role !== 'hod') {
        res.status(403).json({ error: 'Only the department HoD can perform first-level leave decisions.' });
        return;
      }
      const id = Number(req.params.id);
      const schema = z.object({
        action: z.enum(['approve_forward', 'reject', 'hold', 'meeting_complete']),
        remarks: z.string().trim().max(600).default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid HoD decision payload.' });
        return;
      }

      const [lv] = await db.select().from(leaveApplications).where(eq(leaveApplications.id, id)).limit(1);
      if (!lv) {
        res.status(404).json({ error: 'Leave application not found.' });
        return;
      }
      const [owner] = await db.select().from(users).where(eq(users.id, lv.userId)).limit(1);
      const lvInst = lv.institutionId ?? owner?.institutionId ?? (await resolveInstitutionId(user.institutionId));
      const actorInst = await resolveInstitutionId(user.institutionId);
      if (lvInst !== actorInst) {
        res.status(403).json({ error: 'Cross-institution access denied.' });
        return;
      }
      const lvDept = (lv.department || owner?.department || '').trim().toLowerCase();
      if (lvDept !== user.department.trim().toLowerCase()) {
        res.status(403).json({ error: 'HoD can only decide leaves for their own department.' });
        return;
      }

      const check = validateHodLeaveTransition(
        lv.status,
        parsed.data.action as HodLeaveAction,
        lv.hodMeetingCompleted,
        parsed.data.remarks,
      );
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }

      await db.transaction(async (tx) => {
        const updateSet: Partial<typeof leaveApplications.$inferInsert> = {
          status: check.nextStatus,
          department: lv.department || owner?.department || '',
          institutionId: lvInst,
          hodDecisionBy: user.id,
          hodDecisionAt: new Date(),
          hodRemarks: parsed.data.remarks || lv.hodRemarks,
          updatedAt: new Date(),
        };
        if (parsed.data.action === 'meeting_complete') {
          updateSet.hodMeetingCompleted = true;
          updateSet.hodMeetingAt = new Date();
        }
        if (parsed.data.action === 'hold') {
          updateSet.hodMeetingCompleted = false;
          updateSet.hodMeetingAt = null;
        }

        await tx.update(leaveApplications).set(updateSet).where(eq(leaveApplications.id, id));
        await tx.insert(leaveApprovalHistory).values({
          leaveId: id,
          actorUserId: user.id,
          actorRole: role,
          fromStatus: lv.status,
          toStatus: check.nextStatus,
          action: `HOD_${parsed.data.action.toUpperCase()}`,
          remarks: parsed.data.remarks,
          meetingCompleted: parsed.data.action === 'meeting_complete',
        });

        await tx.insert(auditLogs).values({
          userId: lv.userId,
          actorUserId: user.id,
          actorRole: role,
          institutionId: lvInst,
          department: lv.department || owner?.department || '',
          entityType: 'LEAVE',
          entityId: String(id),
          action: parsed.data.action === 'hold' ? 'HOLD' : parsed.data.action === 'reject' ? 'REJECT' : 'STATUS_CHANGE',
          summary: `HoD transition: ${lv.status} → ${check.nextStatus}`,
          remarks: parsed.data.remarks,
          previousState: { status: lv.status },
          newState: { status: check.nextStatus },
        });

        await emitNotification(tx, {
          recipientUserIds: [lv.userId],
          institutionId: lvInst,
          department: lv.department || owner?.department || '',
          eventType: `LEAVE_HOD_${parsed.data.action.toUpperCase()}`,
          title: `Leave Update: ${check.nextStatus}`,
          message: `Your leave (${lv.startDate} to ${lv.endDate}) was updated by HoD to "${check.nextStatus}".${parsed.data.remarks ? ` Remarks: ${parsed.data.remarks}` : ''}`,
          relatedEntityType: 'LEAVE',
          relatedEntityId: id,
        });

        if (parsed.data.action === 'approve_forward') {
          const principalIds = await findApproverUserIds({
            institutionId: lvInst,
            roles: ['principal'],
          });
          await emitNotification(tx, {
            recipientUserIds: principalIds,
            institutionId: lvInst,
            department: lv.department || owner?.department || '',
            eventType: 'LEAVE_FORWARDED_TO_PRINCIPAL',
            title: 'Leave Forwarded for Principal Approval',
            message: `${owner?.displayName || owner?.email || 'Staff'} (${lv.department || owner?.department}) leave (${lv.startDate} to ${lv.endDate}) approved by HoD and forwarded to you.`,
            relatedEntityType: 'LEAVE',
            relatedEntityId: id,
          });
        }
      });

      res.json({ ok: true, status: check.nextStatus });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to apply HoD decision.' });
    }
  });

  app.post('/api/leaves/:id/principal-decision', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (role !== 'principal') {
        res.status(403).json({ error: 'Only Principal can perform final leave decisions.' });
        return;
      }
      const id = Number(req.params.id);
      const schema = z.object({
        action: z.enum(['approve', 'reject', 'hold', 'meeting_complete']),
        remarks: z.string().trim().max(600).default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid Principal decision payload.' });
        return;
      }

      const [lv] = await db.select().from(leaveApplications).where(eq(leaveApplications.id, id)).limit(1);
      if (!lv) {
        res.status(404).json({ error: 'Leave application not found.' });
        return;
      }
      const [owner] = await db.select().from(users).where(eq(users.id, lv.userId)).limit(1);
      const lvInst = lv.institutionId ?? owner?.institutionId ?? (await resolveInstitutionId(user.institutionId));
      const actorInst = await resolveInstitutionId(user.institutionId);
      if (lvInst !== actorInst) {
        res.status(403).json({ error: 'Cross-institution access denied.' });
        return;
      }

      const check = validatePrincipalLeaveTransition(
        lv.status,
        parsed.data.action as PrincipalLeaveAction,
        lv.principalMeetingCompleted,
        parsed.data.remarks,
      );
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }

      await db.transaction(async (tx) => {
        const updateSet: Partial<typeof leaveApplications.$inferInsert> = {
          status: check.nextStatus,
          principalDecisionBy: user.id,
          principalDecisionAt: new Date(),
          principalRemarks: parsed.data.remarks || lv.principalRemarks,
          updatedAt: new Date(),
        };
        if (parsed.data.action === 'meeting_complete') {
          updateSet.principalMeetingCompleted = true;
          updateSet.principalMeetingAt = new Date();
        }
        if (parsed.data.action === 'hold') {
          updateSet.principalMeetingCompleted = false;
          updateSet.principalMeetingAt = null;
        }

        await tx.update(leaveApplications).set(updateSet).where(eq(leaveApplications.id, id));
        await tx.insert(leaveApprovalHistory).values({
          leaveId: id,
          actorUserId: user.id,
          actorRole: role,
          fromStatus: lv.status,
          toStatus: check.nextStatus,
          action: `PRINCIPAL_${parsed.data.action.toUpperCase()}`,
          remarks: parsed.data.remarks,
          meetingCompleted: parsed.data.action === 'meeting_complete',
        });

        // Recalculate balance & calendar ONLY when Principal approves!
        if (parsed.data.action === 'approve') {
          await recomputeUserLedgerInTx(tx, lv.userId, getIstDateStr());
        }

        await tx.insert(auditLogs).values({
          userId: lv.userId,
          actorUserId: user.id,
          actorRole: role,
          institutionId: lvInst,
          department: lv.department || owner?.department || '',
          entityType: 'LEAVE',
          entityId: String(id),
          action:
            parsed.data.action === 'approve'
              ? 'APPROVE'
              : parsed.data.action === 'reject'
                ? 'REJECT'
                : parsed.data.action === 'hold'
                  ? 'HOLD'
                  : 'STATUS_CHANGE',
          summary: `Principal transition: ${lv.status} → ${check.nextStatus}`,
          remarks: parsed.data.remarks,
          previousState: { status: lv.status },
          newState: { status: check.nextStatus },
        });

        const hodIds = await findApproverUserIds({
          institutionId: lvInst,
          department: lv.department || owner?.department || '',
          roles: ['hod'],
        });
        await emitNotification(tx, {
          recipientUserIds: [lv.userId, ...hodIds],
          institutionId: lvInst,
          department: lv.department || owner?.department || '',
          eventType: `LEAVE_PRINCIPAL_${parsed.data.action.toUpperCase()}`,
          title: `Principal Decision: ${check.nextStatus}`,
          message: `Leave (${lv.startDate} to ${lv.endDate}) for ${owner?.displayName || owner?.email || 'Staff'} is now "${check.nextStatus}".${parsed.data.remarks ? ` Remarks: ${parsed.data.remarks}` : ''}`,
          relatedEntityType: 'LEAVE',
          relatedEntityId: id,
        });
      });

      res.json({ ok: true, status: check.nextStatus });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to apply Principal decision.' });
    }
  });

  app.post('/api/leaves/:id/revoke', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      const id = Number(req.params.id);
      const schema = z.object({ reason: z.string().trim().min(3, 'Revocation reason is mandatory.').max(600) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Revocation reason is required.' });
        return;
      }

      const [lv] = await db.select().from(leaveApplications).where(eq(leaveApplications.id, id)).limit(1);
      if (!lv) {
        res.status(404).json({ error: 'Leave application not found.' });
        return;
      }
      const [owner] = await db.select().from(users).where(eq(users.id, lv.userId)).limit(1);
      const lvInst = lv.institutionId ?? owner?.institutionId ?? (await resolveInstitutionId(user.institutionId));
      const actorInst = await resolveInstitutionId(user.institutionId);
      if (lvInst !== actorInst) {
        res.status(403).json({ error: 'Cross-institution access denied.' });
        return;
      }

      const check = canRevokeLeaveRecord(lv.status, lv.startDate, lv.revocationRestored, role);
      if (!check.allowed) {
        res.status(400).json({ error: check.reason || 'Revocation not allowed.' });
        return;
      }

      await db.transaction(async (tx) => {
        // Unique index on leave_revocation_history.leave_id guarantees AT MOST ONE restoration!
        await tx.insert(leaveRevocationHistory).values({
          leaveId: id,
          revokedByUserId: user.id,
          revokedByRole: role,
          reason: parsed.data.reason,
          restoredDays: lv.chargedDays,
          restoredLopDays: lv.lopDays,
        });

        await tx
          .update(leaveApplications)
          .set({
            status: LEAVE_STATUSES.REVOKED_PRINCIPAL,
            revokedByUserId: user.id,
            revokedAt: new Date(),
            revocationReason: parsed.data.reason,
            revocationRestored: true,
            updatedAt: new Date(),
          })
          .where(eq(leaveApplications.id, id));

        await tx.insert(leaveApprovalHistory).values({
          leaveId: id,
          actorUserId: user.id,
          actorRole: role,
          fromStatus: lv.status,
          toStatus: LEAVE_STATUSES.REVOKED_PRINCIPAL,
          action: 'PRINCIPAL_REVOKE',
          remarks: parsed.data.reason,
          meetingCompleted: false,
        });

        // Recalculate ledger now that status is Revoked -> balance is cleanly restored exactly once!
        await recomputeUserLedgerInTx(tx, lv.userId, getIstDateStr());

        await tx.insert(auditLogs).values({
          userId: lv.userId,
          actorUserId: user.id,
          actorRole: role,
          institutionId: lvInst,
          department: lv.department || owner?.department || '',
          entityType: 'LEAVE',
          entityId: String(id),
          action: 'REVOKE',
          summary: `Principal revoked approved leave (${lv.startDate} to ${lv.endDate}); balance restored once (${lv.chargedDays}d charged, ${lv.lopDays}d LOP).`,
          remarks: parsed.data.reason,
          previousState: { status: lv.status, chargedDays: lv.chargedDays, lopDays: lv.lopDays },
          newState: { status: LEAVE_STATUSES.REVOKED_PRINCIPAL, restored: true },
        });

        const hodIds = await findApproverUserIds({
          institutionId: lvInst,
          department: lv.department || owner?.department || '',
          roles: ['hod'],
        });
        await emitNotification(tx, {
          recipientUserIds: [lv.userId, ...hodIds],
          institutionId: lvInst,
          department: lv.department || owner?.department || '',
          eventType: 'LEAVE_REVOKED_BY_PRINCIPAL',
          title: 'Approved Leave Revoked by Principal',
          message: `Approved leave (${lv.startDate} to ${lv.endDate}) was revoked by Principal. Reason: ${parsed.data.reason}. Leave balance restored.`,
          relatedEntityType: 'LEAVE',
          relatedEntityId: id,
        });
      });

      res.json({ ok: true, status: LEAVE_STATUSES.REVOKED_PRINCIPAL });
    } catch (err) {
      const msg = (err as Error).message || 'Failed to revoke leave.';
      res.status(msg.includes('unique') ? 409 : 500).json({ error: msg });
    }
  });

  /* ------------------------------------------------------------------------ */
  /*                      VISIBILITY CONFIGURATION                            */
  /* ------------------------------------------------------------------------ */

  app.get('/api/visibility/matrix', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (!canManageVisibility(role)) {
        res.status(403).json({ error: 'Only Admin, Sub Master, or Master can configure visibility.' });
        return;
      }
      const requestedInst = req.query.institutionId ? Number(req.query.institutionId) : null;
      const instId = role === 'master' && requestedInst ? requestedInst : await resolveInstitutionId(user.institutionId);
      const matrix = await getVisibilityMatrix(instId);
      res.json(matrix);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load visibility matrix.' });
    }
  });

  app.put('/api/visibility/coordinators', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (!canManageVisibility(role)) {
        res.status(403).json({ error: 'Not authorized to change coordinator visibility.' });
        return;
      }
      const schema = z.object({
        coordinatorId: z.number().int().positive(),
        departmentName: z.string().trim().min(1).max(120),
        isVisible: z.boolean(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid visibility rule.' });
        return;
      }
      const instId = await resolveInstitutionId(user.institutionId);
      await db
        .insert(coordinatorVisibility)
        .values({
          institutionId: instId,
          coordinatorId: parsed.data.coordinatorId,
          departmentName: parsed.data.departmentName,
          isVisible: parsed.data.isVisible,
          updatedByUserId: user.id,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [coordinatorVisibility.coordinatorId, coordinatorVisibility.departmentName],
          set: {
            isVisible: parsed.data.isVisible,
            updatedByUserId: user.id,
            updatedAt: new Date(),
          },
        });
      await db.insert(auditLogs).values({
        userId: user.id,
        actorUserId: user.id,
        actorRole: role,
        institutionId: instId,
        department: parsed.data.departmentName,
        entityType: 'VISIBILITY',
        entityId: `coord:${parsed.data.coordinatorId}:${parsed.data.departmentName}`,
        action: 'UPDATE',
        summary: `Set coordinator #${parsed.data.coordinatorId} visibility for ${parsed.data.departmentName} to ${parsed.data.isVisible}.`,
        newState: parsed.data,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to update coordinator visibility.' });
    }
  });

  app.put('/api/visibility/designations', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (!canManageVisibility(role)) {
        res.status(403).json({ error: 'Not authorized to change designation visibility.' });
        return;
      }
      const schema = z.object({
        designationId: z.number().int().positive(),
        departmentName: z.string().trim().min(1).max(120),
        isVisible: z.boolean(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid visibility rule.' });
        return;
      }
      const instId = await resolveInstitutionId(user.institutionId);
      await db
        .insert(designationVisibility)
        .values({
          institutionId: instId,
          designationId: parsed.data.designationId,
          departmentName: parsed.data.departmentName,
          isVisible: parsed.data.isVisible,
          updatedByUserId: user.id,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [designationVisibility.designationId, designationVisibility.departmentName],
          set: {
            isVisible: parsed.data.isVisible,
            updatedByUserId: user.id,
            updatedAt: new Date(),
          },
        });
      await db.insert(auditLogs).values({
        userId: user.id,
        actorUserId: user.id,
        actorRole: role,
        institutionId: instId,
        department: parsed.data.departmentName,
        entityType: 'VISIBILITY',
        entityId: `desig:${parsed.data.designationId}:${parsed.data.departmentName}`,
        action: 'UPDATE',
        summary: `Set designation #${parsed.data.designationId} visibility for ${parsed.data.departmentName} to ${parsed.data.isVisible}.`,
        newState: parsed.data,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to update designation visibility.' });
    }
  });

  /* ------------------------------------------------------------------------ */
  /*                       NOTIFICATIONS & AUDIT LOGS                         */
  /* ------------------------------------------------------------------------ */

  app.get('/api/notifications', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const bundle = await getUserNotifications(user.id, 60);
      res.json(bundle);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load notifications.' });
    }
  });

  app.post('/api/notifications/:id/read', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const id = Number(req.params.id);
      await db
        .update(notificationRecords)
        .set({ isRead: true })
        .where(and(eq(notificationRecords.id, id), eq(notificationRecords.recipientUserId, user.id)));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to mark notification read.' });
    }
  });

  app.post('/api/notifications/read-all', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      await db
        .update(notificationRecords)
        .set({ isRead: true })
        .where(eq(notificationRecords.recipientUserId, user.id));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to mark notifications read.' });
    }
  });

  app.get('/api/audit-logs', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.dbUser!;
      const role = normalizeRole(user.role);
      if (!canViewAuditLogs(role)) {
        res.status(403).json({ error: 'Not authorized to view audit logs.' });
        return;
      }
      const logs = await getScopedAuditLogs({
        viewerRole: role,
        viewerUserId: user.id,
        viewerInstitutionId: user.institutionId ?? null,
        viewerDepartment: user.department || '',
        institutionIdFilter: req.query.institutionId ? Number(req.query.institutionId) : null,
        entityType: typeof req.query.entityType === 'string' && req.query.entityType ? req.query.entityType : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 120,
      });
      res.json({ logs });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load audit logs.' });
    }
  });
}
