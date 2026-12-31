import dotenv from 'dotenv';
dotenv.config();

import dayjs from 'dayjs';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
import {
  attendanceRecords,
  compOffTransactions,
  coordinators,
  departments,
  designations,
  holidayCalendar,
  institutions,
  leaveApplications,
  odApplications,
  policySettings,
  users,
} from './src/db/schema.ts';
import {
  getBootstrapData,
  getCampusGeofenceConfig,
  getCanonicalInstitutionName,
  getOrCreateUser,
  getOrgCatalogs,
  logAudit,
  recomputeUserLedgerInTx,
} from './src/db/service.ts';
import { getTeamMemberDetail, getTeamOverview } from './src/db/team-service.ts';
import {
  emitNotification,
  findApproverUserIds,
  getUserCoordinatorsMap,
  resolveInstitutionId,
  syncUserCoordinators,
} from './src/db/upgrade-service.ts';
import { leaveApprovalHistory } from './src/db/schema.ts';
import { registerUpgradeRoutes } from './src/routes/upgrade-routes.ts';
import {
  LEAVE_STATUSES,
  resolveCoordinatorScopeForCreator,
} from './src/shared/workflow.ts';
import {
  checkDayHoliday,
  evaluateGeofence,
  getCycleWindowForDate,
  getPayCycleKeyForDate,
  getWorkingDatesInRange,
  isValidDateStr,
  timeToMinutes,
  validateConsecutiveLeaveRule,
} from './src/lib/policy-engine.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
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
  canViewTeamDashboard,
  getApprovalAssignableRoles,
  isPrimaryOwnerEmail,
  normalizeApprovalStatus,
  normalizeRole,
  PRIMARY_OWNER_EMAIL,
  USER_ROLES,
  type UserRole,
} from './src/shared/rbac.ts';
import {
  formatOfficialEmail,
  isValidMobileNumber,
  isValidOfficialEmail,
  isValidPersonalEmail,
  normalizeMobileNumber,
} from './src/shared/contact.ts';
import { DEFAULT_POLICY_SETTINGS, type HolidayDTO, type PolicySettingsDTO } from './src/shared/types.ts';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));

// Security headers suitable for preview iframe
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const dateSchema = z.string().refine(isValidDateStr, 'Invalid date (expected YYYY-MM-DD)');
const timeSchema = z.string().regex(/^\d{2}:\d{2}$/, 'Invalid time format (expected HH:mm)');

const resolveUser = async (req: AuthRequest) => {
  const cached = (req as AuthRequest & { _dbUser?: Awaited<ReturnType<typeof getOrCreateUser>> })._dbUser;
  if (cached) return cached;
  const uid = req.user!.uid;
  const email = req.user!.email ?? '';
  const displayName = typeof req.user!.name === 'string' ? req.user!.name : '';
  const photoUrl = typeof req.user!.picture === 'string' ? req.user!.picture : null;
  const user = await getOrCreateUser({ uid, email, displayName, photoUrl });
  (req as AuthRequest & { _dbUser?: typeof user })._dbUser = user;
  return user;
};

const getTodayParam = (req: Request): string => {
  const raw = typeof req.query.today === 'string' ? req.query.today : '';
  return isValidDateStr(raw) ? raw : dayjs().format('YYYY-MM-DD');
};

async function loadSettingsAndHolidayMap(userId: number) {
  const [settingsRow] = await db
    .select()
    .from(policySettings)
    .where(eq(policySettings.userId, userId));
  const settings: PolicySettingsDTO = settingsRow
    ? {
        id: settingsRow.id,
        institutionName: settingsRow.institutionName,
        employeeName: settingsRow.employeeName,
        employeeId: settingsRow.employeeId,
        morningStandardTime: settingsRow.morningStandardTime,
        grace1EndTime: settingsRow.grace1EndTime,
        grace1MonthlyLimit: settingsRow.grace1MonthlyLimit,
        grace2EndTime: settingsRow.grace2EndTime,
        grace2MonthlyLimit: settingsRow.grace2MonthlyLimit,
        eveningStandardTime: settingsRow.eveningStandardTime,
        elAnnualEntitlement: settingsRow.elAnnualEntitlement,
        elCycleStartMonth: settingsRow.elCycleStartMonth,
        elCycleStartDay: settingsRow.elCycleStartDay,
        elCycleEndMonth: settingsRow.elCycleEndMonth,
        elCycleEndDay: settingsRow.elCycleEndDay,
        clAnnualEntitlement: settingsRow.clAnnualEntitlement,
        clCycleStartMonth: settingsRow.clCycleStartMonth,
        clCycleStartDay: settingsRow.clCycleStartDay,
        clCycleEndMonth: settingsRow.clCycleEndMonth,
        clCycleEndDay: settingsRow.clCycleEndDay,
        monthlyLeaveLimit: settingsRow.monthlyLeaveLimit,
        compOffExpiryDays: settingsRow.compOffExpiryDays,
        weeklyOffSundays: settingsRow.weeklyOffSundays,
        weeklyOffFirstSaturday: settingsRow.weeklyOffFirstSaturday,
        weeklyOffThirdSaturday: settingsRow.weeklyOffThirdSaturday,
        weeklyOffSecondSaturday: settingsRow.weeklyOffSecondSaturday,
        weeklyOffFourthSaturday: settingsRow.weeklyOffFourthSaturday,
        weeklyOffFifthSaturday: settingsRow.weeklyOffFifthSaturday,
        geofenceEnabled: settingsRow.geofenceEnabled,
        campusName: settingsRow.campusName,
        campusLatitude: settingsRow.campusLatitude,
        campusLongitude: settingsRow.campusLongitude,
        geofenceRadiusMeters: settingsRow.geofenceRadiusMeters,
        geofenceMaxAccuracyMeters: settingsRow.geofenceMaxAccuracyMeters,
      }
    : DEFAULT_POLICY_SETTINGS;

  const holRows = await db
    .select()
    .from(holidayCalendar)
    .where(eq(holidayCalendar.userId, userId));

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
  return { settings, holidayMap };
}

// Health check (public, no DB probe)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Check sign-in & approval status (accessible to pending/rejected signed-in accounts)
app.get('/api/auth/status', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    const [catalogs, canonicalInstitution] = await Promise.all([
      getOrgCatalogs(db),
      getCanonicalInstitutionName(db),
    ]);
    res.json({
      id: user.id,
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      photoUrl: user.photoUrl,
      employeeId: user.employeeId,
      department: user.department,
      designation: user.designation || '',
      coordinator: user.coordinator || '',
      mobileNumber: user.mobileNumber || '',
      officialEmail: user.officialEmail || '',
      personalEmail: user.personalEmail || '',
      institutionName: canonicalInstitution,
      profileSubmitted: Boolean(user.profileSubmitted),
      profileSubmittedAt: user.profileSubmittedAt ? user.profileSubmittedAt.toISOString() : null,
      role: normalizeRole(user.role),
      approvalStatus: normalizeApprovalStatus(user.approvalStatus),
      departments: catalogs.departments,
      designations: catalogs.designations,
    });
  } catch (error) {
    console.error('Auth status error:', error);
    res.status(500).json({ error: 'Unable to check account approval status' });
  }
});

const requestProfileSchema = z.object({
  displayName: z.string().trim().min(2, 'Please type your full name').max(150),
  employeeId: z.string().trim().min(1, 'Please type your employee number').max(50),
  department: z.string().trim().min(1, 'Please select your department').max(120),
  designation: z.string().trim().min(1, 'Please select your designation').max(120),
  mobileNumber: z.string().trim().min(1, 'Please enter your mobile number').max(25),
  officialEmail: z.string().trim().min(1, 'Please enter your official @veltechmultitech.org mail ID').max(180),
  personalEmail: z.string().trim().min(1, 'Please enter your personal mail ID').max(180),
  verified: z.literal(true, {
    message: 'Please verify your details before submitting.',
  }),
});

// One-time self-submission for new pending users; permanently locked once submitted.
// Only Department HoD, Admin, or Master can edit submitted details afterwards.
app.put('/api/auth/request-profile', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = requestProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile details' });
      return;
    }
    const mobileNormalized = normalizeMobileNumber(parsed.data.mobileNumber);
    if (!isValidMobileNumber(mobileNormalized)) {
      res.status(400).json({ error: 'Please enter a valid mobile number (10 digits, or with country code).' });
      return;
    }
    const officialNormalized = formatOfficialEmail(parsed.data.officialEmail);
    if (!isValidOfficialEmail(officialNormalized)) {
      res.status(400).json({ error: 'Official mail must be a valid @veltechmultitech.org address.' });
      return;
    }
    const personalNormalized = parsed.data.personalEmail.trim().toLowerCase();
    if (!isValidPersonalEmail(personalNormalized)) {
      res.status(400).json({ error: 'Please enter a valid personal mail ID.' });
      return;
    }

    const user = await resolveUser(req);
    if (normalizeApprovalStatus(user.approvalStatus) === 'approved' || user.profileSubmitted) {
      res.status(403).json({
        error: 'Your profile details have already been submitted and locked. Only your Department HoD, Admin, or Master can edit them.',
        code: 'PROFILE_LOCKED',
      });
      return;
    }

    const [catalogs, canonicalInstitution] = await Promise.all([
      getOrgCatalogs(db),
      getCanonicalInstitutionName(db),
    ]);
    const matchedDept = catalogs.departments.find(
      (d) => d.name.trim().toLowerCase() === parsed.data.department.trim().toLowerCase(),
    );
    if (!matchedDept) {
      res.status(400).json({ error: 'Please select a valid department from the dropdown list.' });
      return;
    }
    const matchedDesig = catalogs.designations.find(
      (d) => d.name.trim().toLowerCase() === parsed.data.designation.trim().toLowerCase(),
    );
    if (!matchedDesig) {
      res.status(400).json({ error: 'Please select a valid designation from the dropdown list.' });
      return;
    }

    const submittedAt = new Date();
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(users)
        .set({
          displayName: parsed.data.displayName,
          employeeId: parsed.data.employeeId,
          department: matchedDept.name,
          designation: matchedDesig.name,
          mobileNumber: mobileNormalized,
          officialEmail: officialNormalized,
          personalEmail: personalNormalized,
          institutionName: canonicalInstitution,
          profileSubmitted: true,
          profileSubmittedAt: submittedAt,
          updatedAt: submittedAt,
        })
        .where(and(eq(users.id, user.id), eq(users.profileSubmitted, false)))
        .returning();

      if (!row) {
        throw Object.assign(
          new Error('Your profile details have already been submitted and locked.'),
          { statusCode: 403, code: 'PROFILE_LOCKED' },
        );
      }

      await tx
        .update(policySettings)
        .set({
          employeeName: parsed.data.displayName,
          employeeId: parsed.data.employeeId,
          institutionName: canonicalInstitution,
          updatedAt: submittedAt,
        })
        .where(eq(policySettings.userId, user.id));

      await logAudit(tx, {
        userId: user.id,
        entityType: 'SETTINGS',
        entityId: user.id,
        action: 'UPDATE',
        summary: `New user verified and submitted locked onboarding profile: ${parsed.data.displayName}, ${parsed.data.employeeId}, ${matchedDept.name}, ${matchedDesig.name}.`,
      });
      return row;
    });

    res.json({
      id: updated.id,
      uid: updated.uid,
      email: updated.email,
      displayName: updated.displayName,
      photoUrl: updated.photoUrl,
      employeeId: updated.employeeId,
      department: updated.department,
      designation: updated.designation,
      coordinator: updated.coordinator || '',
      mobileNumber: updated.mobileNumber || '',
      officialEmail: updated.officialEmail || '',
      personalEmail: updated.personalEmail || '',
      institutionName: canonicalInstitution,
      profileSubmitted: Boolean(updated.profileSubmitted),
      profileSubmittedAt: updated.profileSubmittedAt ? updated.profileSubmittedAt.toISOString() : null,
      role: normalizeRole(updated.role),
      approvalStatus: normalizeApprovalStatus(updated.approvalStatus),
      departments: catalogs.departments,
      designations: catalogs.designations,
    });
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    const code = (error as { code?: string }).code;
    console.error('Request profile update error:', error);
    res.status(status).json({
      error: error instanceof Error ? error.message : 'Failed to submit profile details',
      ...(code ? { code } : {}),
    });
  }
});

// Enforce approval gate for all remaining /api/* operational endpoints
app.use('/api', (req, res, next) => {
  if (req.path === '/health' || req.path === '/auth/status' || req.path === '/auth/request-profile') {
    next();
    return;
  }
  requireAuth(req as AuthRequest, res, async () => {
    try {
      const user = await resolveUser(req as AuthRequest);
      const status = normalizeApprovalStatus(user.approvalStatus);
      if (status !== 'approved') {
        res.status(403).json({
          error:
            status === 'rejected'
              ? 'Your access request was declined. Please contact your HoD, Admin, or Master.'
              : 'Your account is waiting for approval from your HoD, Admin, or Master.',
          code: status === 'rejected' ? 'APPROVAL_REJECTED' : 'APPROVAL_PENDING',
          approvalStatus: status,
        });
        return;
      }
      next();
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Unable to verify account status' });
    }
  });
});

// Bootstrap entire authenticated workspace
app.get('/api/bootstrap', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    const data = await getBootstrapData(user.id, getTodayParam(req));
    res.json(data);
  } catch (error) {
    console.error('Bootstrap error:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load workspace data' });
  }
});

// --- ATTENDANCE ROUTES ---

const locationSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().min(0).max(10000),
});

const morningPunchSchema = z.object({
  date: dateSchema,
  morningTime: timeSchema,
  notes: z.string().max(400).optional(),
  referenceDate: dateSchema.optional(),
  location: locationSchema.optional(),
});

app.post('/api/attendance/morning', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = morningPunchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid attendance input' });
      return;
    }

    const user = await resolveUser(req);
    const { date, morningTime, notes = '', referenceDate, location } = parsed.data;
    const today = referenceDate || dayjs().format('YYYY-MM-DD');

    const geofenceConfig = await getCampusGeofenceConfig(db);
    const geoCheck = evaluateGeofence(location, geofenceConfig);
    if (!geoCheck.allowed) {
      const httpStatus = geoCheck.code === 'OUTSIDE_CAMPUS' ? 403 : 400;
      res.status(httpStatus).json({
        error: geoCheck.message || 'Location verification failed',
        code: geoCheck.code,
        distanceM: geoCheck.distanceM,
      });
      return;
    }

    const locAuditText =
      geoCheck.locationStatus && geoCheck.distanceM !== null
        ? ` [${geoCheck.locationStatus}, ${geoCheck.distanceM}m from campus]`
        : geoCheck.locationStatus
          ? ` [${geoCheck.locationStatus}]`
          : '';

    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.userId, user.id), eq(attendanceRecords.date, date)));

      if (existing?.morningTime) {
        throw Object.assign(
          new Error(`Morning attendance for ${date} is already marked (${existing.morningTime}). Use edit to update it.`),
          { statusCode: 409 },
        );
      }

      const morningGeoFields = {
        morningLat: location?.latitude ?? null,
        morningLng: location?.longitude ?? null,
        morningAccuracyM: location?.accuracy ?? null,
        morningDistanceM: geoCheck.distanceM,
        morningLocationStatus: geoCheck.locationStatus,
      };

      if (existing) {
        const [updated] = await tx
          .update(attendanceRecords)
          .set({ morningTime, notes: notes || existing.notes, ...morningGeoFields, updatedAt: new Date() })
          .where(and(eq(attendanceRecords.id, existing.id), eq(attendanceRecords.userId, user.id)))
          .returning();

        await logAudit(tx, {
          userId: user.id,
          entityType: 'ATTENDANCE',
          entityId: updated.id,
          action: 'UPDATE',
          summary: `Morning attendance marked at ${morningTime} for ${date}${locAuditText}`,
          previousState: existing,
          newState: updated,
        });
      } else {
        const [inserted] = await tx
          .insert(attendanceRecords)
          .values({
            userId: user.id,
            date,
            morningTime,
            notes,
            ...morningGeoFields,
            classification: 'Not Marked',
          })
          .returning();

        await logAudit(tx, {
          userId: user.id,
          entityType: 'ATTENDANCE',
          entityId: inserted.id,
          action: 'CREATE',
          summary: `Morning attendance marked at ${morningTime} for ${date}${locAuditText}`,
          newState: inserted,
        });
      }

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to mark morning attendance' });
  }
});

const eveningPunchSchema = z.object({
  date: dateSchema,
  eveningTime: timeSchema,
  allowEarlyExit: z.boolean().optional(),
  notes: z.string().max(400).optional(),
  referenceDate: dateSchema.optional(),
  location: locationSchema.optional(),
});

app.post('/api/attendance/evening', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = eveningPunchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid evening attendance input' });
      return;
    }

    const user = await resolveUser(req);
    const { date, eveningTime, allowEarlyExit = false, notes = '', referenceDate, location } = parsed.data;
    const today = referenceDate || dayjs().format('YYYY-MM-DD');

    const geofenceConfig = await getCampusGeofenceConfig(db);
    const geoCheck = evaluateGeofence(location, geofenceConfig);
    if (!geoCheck.allowed) {
      const httpStatus = geoCheck.code === 'OUTSIDE_CAMPUS' ? 403 : 400;
      res.status(httpStatus).json({
        error: geoCheck.message || 'Location verification failed',
        code: geoCheck.code,
        distanceM: geoCheck.distanceM,
      });
      return;
    }

    const locAuditText =
      geoCheck.locationStatus && geoCheck.distanceM !== null
        ? ` [${geoCheck.locationStatus}, ${geoCheck.distanceM}m from campus]`
        : geoCheck.locationStatus
          ? ` [${geoCheck.locationStatus}]`
          : '';

    const { settings } = await loadSettingsAndHolidayMap(user.id);
    const actualMins = timeToMinutes(eveningTime);
    const cutoffMins = timeToMinutes(settings.eveningStandardTime);

    // TEST 13: Evening attendance before 3:30 PM rejected as normal checkout unless explicitly confirmed as Early Exit
    if (actualMins < cutoffMins && !allowEarlyExit) {
      res.status(400).json({
        error: `Normal evening attendance opens at ${settings.eveningStandardTime}. Punching out at ${eveningTime} is classified as Half-Day Absent (0.5 CL deduction, or LOP if CL is unavailable). Confirm early exit to record it.`,
        code: 'EARLY_EXIT_CONFIRM_REQUIRED',
      });
      return;
    }

    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.userId, user.id), eq(attendanceRecords.date, date)));

      if (existing?.eveningTime) {
        throw Object.assign(
          new Error(`Evening attendance for ${date} is already marked (${existing.eveningTime}). Use edit to update it.`),
          { statusCode: 409 },
        );
      }

      const eveningGeoFields = {
        eveningLat: location?.latitude ?? null,
        eveningLng: location?.longitude ?? null,
        eveningAccuracyM: location?.accuracy ?? null,
        eveningDistanceM: geoCheck.distanceM,
        eveningLocationStatus: geoCheck.locationStatus,
      };

      if (existing) {
        const [updated] = await tx
          .update(attendanceRecords)
          .set({ eveningTime, notes: notes || existing.notes, ...eveningGeoFields, updatedAt: new Date() })
          .where(and(eq(attendanceRecords.id, existing.id), eq(attendanceRecords.userId, user.id)))
          .returning();

        await logAudit(tx, {
          userId: user.id,
          entityType: 'ATTENDANCE',
          entityId: updated.id,
          action: 'UPDATE',
          summary: `Evening attendance marked at ${eveningTime} for ${date}${actualMins < cutoffMins ? ' (Early Exit)' : ''}${locAuditText}`,
          previousState: existing,
          newState: updated,
        });
      } else {
        const [inserted] = await tx
          .insert(attendanceRecords)
          .values({
            userId: user.id,
            date,
            eveningTime,
            notes,
            ...eveningGeoFields,
            classification: 'Not Marked',
          })
          .returning();

        await logAudit(tx, {
          userId: user.id,
          entityType: 'ATTENDANCE',
          entityId: inserted.id,
          action: 'CREATE',
          summary: `Evening attendance marked at ${eveningTime} for ${date}${actualMins < cutoffMins ? ' (Early Exit)' : ''}${locAuditText}`,
          newState: inserted,
        });
      }

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to mark evening attendance' });
  }
});

// Edit or upsert historical attendance record (TEST 18: recalculates all dependent balances + logs audit trail)
const attendanceUpsertSchema = z.object({
  date: dateSchema,
  morningTime: timeSchema.nullable().optional(),
  eveningTime: timeSchema.nullable().optional(),
  notes: z.string().max(400).optional(),
  referenceDate: dateSchema.optional(),
});

app.put('/api/attendance/:date', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const date = String(req.params.date);
    if (!isValidDateStr(date)) {
      res.status(400).json({ error: 'Invalid date parameter' });
      return;
    }

    const parsed = attendanceUpsertSchema.safeParse({ ...req.body, date });
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid attendance update' });
      return;
    }

    const user = await resolveUser(req);
    const { morningTime = null, eveningTime = null, notes = '', referenceDate } = parsed.data;
    const today = referenceDate || dayjs().format('YYYY-MM-DD');

    const geofenceConfig = await getCampusGeofenceConfig(db);

    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.userId, user.id), eq(attendanceRecords.date, date)));

      const nextMorning = morningTime || null;
      const nextEvening = eveningTime || null;
      const morningChanged = nextMorning !== (existing?.morningTime ?? null);
      const eveningChanged = nextEvening !== (existing?.eveningTime ?? null);

      // Anti-bypass: non-master accounts cannot use manual edit to alter today's punch times while campus geofencing is enforced
      if (
        geofenceConfig.geofenceEnabled &&
        normalizeRole(user.role) !== 'master' &&
        date === today &&
        (morningChanged || eveningChanged)
      ) {
        throw Object.assign(
          new Error(
            `Campus geofencing is active at ${geofenceConfig.campusName}. Today's morning and evening punches must be recorded using live GPS instead of manual edit.`,
          ),
          { statusCode: 403, code: 'GEOFENCE_BYPASS_BLOCKED' },
        );
      }

      const morningGeoUpdate = morningChanged
        ? {
            morningLat: null,
            morningLng: null,
            morningAccuracyM: null,
            morningDistanceM: null,
            morningLocationStatus: nextMorning ? 'Manual Edit' : null,
          }
        : {};
      const eveningGeoUpdate = eveningChanged
        ? {
            eveningLat: null,
            eveningLng: null,
            eveningAccuracyM: null,
            eveningDistanceM: null,
            eveningLocationStatus: nextEvening ? 'Manual Edit' : null,
          }
        : {};

      if (existing) {
        const [updated] = await tx
          .update(attendanceRecords)
          .set({
            morningTime: nextMorning,
            eveningTime: nextEvening,
            ...morningGeoUpdate,
            ...eveningGeoUpdate,
            notes,
            updatedAt: new Date(),
          })
          .where(and(eq(attendanceRecords.id, existing.id), eq(attendanceRecords.userId, user.id)))
          .returning();

        await logAudit(tx, {
          userId: user.id,
          entityType: 'ATTENDANCE',
          entityId: updated.id,
          action: 'UPDATE',
          summary: `Updated attendance record for ${date} (Morning: ${nextMorning || '—'}, Evening: ${nextEvening || '—'}). Recalculated all dependent balances.`,
          previousState: existing,
          newState: updated,
        });
      } else {
        const [inserted] = await tx
          .insert(attendanceRecords)
          .values({
            userId: user.id,
            date,
            morningTime: nextMorning,
            eveningTime: nextEvening,
            morningLocationStatus: nextMorning ? 'Manual Edit' : null,
            eveningLocationStatus: nextEvening ? 'Manual Edit' : null,
            notes,
            classification: 'Not Marked',
          })
          .returning();

        await logAudit(tx, {
          userId: user.id,
          entityType: 'ATTENDANCE',
          entityId: inserted.id,
          action: 'CREATE',
          summary: `Created historical attendance for ${date} (Morning: ${nextMorning || '—'}, Evening: ${nextEvening || '—'}).`,
          newState: inserted,
        });
      }

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    const code = (error as { code?: string }).code;
    console.error('Update attendance error:', error);
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update attendance record', ...(code ? { code } : {}) });
  }
});

// --- LEAVE ROUTES ---

const leaveSchema = z.object({
  leaveType: z.enum(['EL', 'CL', 'COMP_OFF']),
  durationType: z.enum(['FULL', 'HALF']),
  halfDaySession: z.enum(['MORNING', 'AFTERNOON']).nullable().optional(),
  startDate: dateSchema,
  endDate: dateSchema,
  reason: z.string().min(2, 'Please provide a reason').max(400),
  referenceDate: dateSchema.optional(),
});

app.post('/api/leaves', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = leaveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid leave request' });
      return;
    }

    const user = await resolveUser(req);
    const { leaveType, durationType, halfDaySession = null, startDate, endDate, reason, referenceDate } = parsed.data;
    const today = referenceDate || dayjs().format('YYYY-MM-DD');

    if (endDate < startDate) {
      res.status(400).json({ error: 'End date cannot be earlier than start date.' });
      return;
    }
    if (durationType === 'HALF' && startDate !== endDate) {
      res.status(400).json({ error: 'Half-day leave must be for a single date.' });
      return;
    }
    if (leaveType === 'EL' && durationType === 'HALF') {
      res.status(400).json({ error: 'Earned Leave (EL) can only be used for full-day leave. Half-day leave must use Casual Leave (CL).' });
      return;
    }

    const { settings, holidayMap } = await loadSettingsAndHolidayMap(user.id);
    const workingDates = getWorkingDatesInRange(startDate, endDate, settings, holidayMap);
    if (workingDates.length === 0) {
      res.status(400).json({ error: 'The selected date range contains no scheduled working days.' });
      return;
    }

    const existingLeaves = await db
      .select()
      .from(leaveApplications)
      .where(and(eq(leaveApplications.userId, user.id), eq(leaveApplications.status, 'Approved')));

    const ruleCheck = validateConsecutiveLeaveRule(
      { leaveType, durationType, startDate, endDate },
      existingLeaves.map((l) => ({
        id: l.id,
        leaveType: l.leaveType as 'EL' | 'CL' | 'COMP_OFF',
        durationType: l.durationType as 'FULL' | 'HALF',
        startDate: l.startDate,
        endDate: l.endDate,
        status: l.status,
      })),
      settings,
      holidayMap,
    );

    if (!ruleCheck.valid) {
      res.status(400).json({ error: ruleCheck.message });
      return;
    }

    // Check duplicate leave on exact same date for same type
    for (const wd of workingDates) {
      const overlap = existingLeaves.find((lv) => {
        if (lv.leaveType !== leaveType) return false;
        const lvDates = getWorkingDatesInRange(lv.startDate, lv.endDate, settings, holidayMap);
        return lvDates.includes(wd);
      });
      if (overlap) {
        res.status(409).json({ error: `A ${leaveType} leave application already covers ${wd}.` });
        return;
      }
    }

    // Check Comp-Off balance if applying Comp-Off
    if (leaveType === 'COMP_OFF') {
      const compRows = await db
        .select()
        .from(compOffTransactions)
        .where(eq(compOffTransactions.userId, user.id));
      let confirmed = 0;
      let used = 0;
      for (const c of compRows) {
        if (c.transactionType === 'EARN' && (c.status === 'Confirmed' || c.status === 'Used')) {
          const expired = c.status === 'Confirmed' && c.expiryDate && c.expiryDate < today;
          if (!expired) confirmed += c.days;
        }
        if (c.transactionType === 'USE' && c.status !== 'Rejected') {
          used += c.days;
        }
      }
      const needed = durationType === 'HALF' ? 0.5 : workingDates.length;
      if (confirmed - used < needed) {
        res.status(400).json({ error: `Insufficient confirmed Comp-Off balance. Available: ${Math.max(0, confirmed - used)} day(s), needed: ${needed} day(s).` });
        return;
      }
    } else {
      // Check cycle balance is sufficient BEFORE allowing leave (unless excess is monthly-limit LOP)
      const currentBootstrap = await getBootstrapData(user.id, today);
      const reqDays = durationType === 'HALF' ? 0.5 : workingDates.length;
      const win = getCycleWindowForDate(leaveType, startDate, settings);
      const cycle = currentBootstrap.cycles.find((c) => c.cycleKey === win.cycleKey);
      const avail = cycle ? cycle.availableDays : (leaveType === 'EL' ? settings.elAnnualEntitlement : settings.clAnnualEntitlement);
      const monthKey = getPayCycleKeyForDate(startDate);
      const mSum = currentBootstrap.monthlySummaries.find((m) => m.monthKey === monthKey);
      const alreadyUsedInMonth = mSum ? mSum.totalEligibleUsed : 0;
      const monthRoom = Math.max(0, settings.monthlyLeaveLimit - alreadyUsedInMonth);

      // Note: If the user has NO cycle balance at all (0 remaining), block the application per rule
      // "Do not permit leave when the corresponding leave balance is insufficient."
      // However, if they DO have cycle balance and exceed the 4-day monthly limit, excess automatically becomes LOP!
      if (avail <= 0 && monthRoom > 0) {
        res.status(400).json({
          error: `Insufficient ${leaveType} balance for cycle ${win.cycleKey}. Available: 0 day(s).`,
        });
        return;
      }
      if (avail < Math.min(reqDays, monthRoom)) {
        res.status(400).json({
          error: `Insufficient ${leaveType} balance for cycle ${win.cycleKey}. Available: ${avail} day(s), eligible days requested: ${Math.min(reqDays, monthRoom)} day(s).`,
        });
        return;
      }
    }

    const instId = await resolveInstitutionId(user.institutionId);
    await db.transaction(async (tx) => {
      const totalDays = durationType === 'HALF' ? 0.5 : workingDates.length;
      const [inserted] = await tx
        .insert(leaveApplications)
        .values({
          userId: user.id,
          institutionId: instId,
          department: user.department || '',
          leaveType,
          durationType,
          halfDaySession: durationType === 'HALF' ? (halfDaySession || 'MORNING') : null,
          startDate,
          endDate,
          totalDays,
          reason,
          status: LEAVE_STATUSES.PENDING_HOD,
        })
        .returning();

      await tx.insert(leaveApprovalHistory).values({
        leaveId: inserted.id,
        actorUserId: user.id,
        actorRole: normalizeRole(user.role),
        fromStatus: 'Draft',
        toStatus: LEAVE_STATUSES.PENDING_HOD,
        action: 'STAFF_SUBMIT',
        remarks: reason,
        meetingCompleted: false,
      });

      await logAudit(tx, {
        userId: user.id,
        actorUserId: user.id,
        actorRole: normalizeRole(user.role),
        institutionId: instId,
        department: user.department || '',
        entityType: 'LEAVE',
        entityId: inserted.id,
        action: 'CREATE',
        summary: `Applied ${durationType === 'HALF' ? 'Half-Day ' : ''}${leaveType} leave (${startDate}${startDate !== endDate ? ` to ${endDate}` : ''}) — Pending with HoD`,
        remarks: reason,
        newState: inserted,
      });

      const hodIds = await findApproverUserIds({
        institutionId: instId,
        department: user.department || '',
        roles: ['hod'],
      });
      await emitNotification(tx, {
        recipientUserIds: hodIds,
        institutionId: instId,
        department: user.department || '',
        eventType: 'LEAVE_SUBMITTED',
        title: 'New Leave Application (Pending with HoD)',
        message: `${user.displayName || user.email} applied ${leaveType} (${startDate} to ${endDate}).`,
        relatedEntityType: 'LEAVE',
        relatedEntityId: inserted.id,
      });

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    console.error('Create leave error:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to submit leave application' });
  }
});

// Edit an existing leave application (re-validates consecutive rules & recalculates)
app.put('/api/leaves/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid leave ID' });
      return;
    }

    const parsed = leaveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid leave update' });
      return;
    }

    const user = await resolveUser(req);
    const { leaveType, durationType, halfDaySession = null, startDate, endDate, reason, referenceDate } = parsed.data;
    const today = referenceDate || dayjs().format('YYYY-MM-DD');

    const { settings, holidayMap } = await loadSettingsAndHolidayMap(user.id);
    const existingLeaves = await db
      .select()
      .from(leaveApplications)
      .where(and(eq(leaveApplications.userId, user.id), eq(leaveApplications.status, 'Approved')));

    const ruleCheck = validateConsecutiveLeaveRule(
      { id, leaveType, durationType, startDate, endDate },
      existingLeaves.map((l) => ({
        id: l.id,
        leaveType: l.leaveType as 'EL' | 'CL' | 'COMP_OFF',
        durationType: l.durationType as 'FULL' | 'HALF',
        startDate: l.startDate,
        endDate: l.endDate,
        status: l.status,
      })),
      settings,
      holidayMap,
    );

    if (!ruleCheck.valid) {
      res.status(400).json({ error: ruleCheck.message });
      return;
    }

    await db.transaction(async (tx) => {
      const [prev] = await tx
        .select()
        .from(leaveApplications)
        .where(and(eq(leaveApplications.id, id), eq(leaveApplications.userId, user.id)));

      if (!prev) {
        throw Object.assign(new Error('Leave application not found'), { statusCode: 404 });
      }

      const [updated] = await tx
        .update(leaveApplications)
        .set({
          leaveType,
          durationType,
          halfDaySession: durationType === 'HALF' ? (halfDaySession || 'MORNING') : null,
          startDate,
          endDate,
          reason,
          updatedAt: new Date(),
        })
        .where(and(eq(leaveApplications.id, id), eq(leaveApplications.userId, user.id)))
        .returning();

      await logAudit(tx, {
        userId: user.id,
        entityType: 'LEAVE',
        entityId: id,
        action: 'UPDATE',
        summary: `Updated leave #${id} to ${leaveType} (${startDate} to ${endDate}). Balances recalculated.`,
        previousState: prev,
        newState: updated,
      });

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update leave' });
  }
});

// Cancel leave (preserves audit trail — never hard-deletes!)
app.post('/api/leaves/:id/cancel', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid leave ID' });
      return;
    }

    const user = await resolveUser(req);
    const today = isValidDateStr(req.body?.referenceDate || '') ? req.body.referenceDate : dayjs().format('YYYY-MM-DD');

    await db.transaction(async (tx) => {
      const [prev] = await tx
        .select()
        .from(leaveApplications)
        .where(and(eq(leaveApplications.id, id), eq(leaveApplications.userId, user.id)));

      if (!prev) {
        throw Object.assign(new Error('Leave application not found'), { statusCode: 404 });
      }

      const [updated] = await tx
        .update(leaveApplications)
        .set({ status: 'Cancelled', updatedAt: new Date() })
        .where(and(eq(leaveApplications.id, id), eq(leaveApplications.userId, user.id)))
        .returning();

      await logAudit(tx, {
        userId: user.id,
        entityType: 'LEAVE',
        entityId: id,
        action: 'CANCEL',
        summary: `Cancelled ${prev.leaveType} leave (${prev.startDate} to ${prev.endDate}). Balances recalculated.`,
        previousState: prev,
        newState: updated,
      });

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to cancel leave' });
  }
});

// --- OD (ON DUTY) ROUTES ---

const ALLOWED_PROOF_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

const odSchema = z.object({
  date: dateSchema,
  endDate: dateSchema.optional(),
  organization: z.string().min(2, 'Enter institution or organization').max(200),
  location: z.string().max(200).optional(),
  reason: z.string().min(2, 'Enter OD reason').max(400),
  approvalReference: z.string().max(120).optional(),
  status: z.enum(['Pending', 'Approved', 'Rejected']).optional(),
  proofFileName: z.string().max(180).nullable().optional(),
  proofMimeType: z.string().max(80).nullable().optional(),
  proofBase64: z.string().max(2_800_000).nullable().optional(), // ~2MB binary limit
  referenceDate: dateSchema.optional(),
});

app.post('/api/od', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = odSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid OD request' });
      return;
    }

    const user = await resolveUser(req);
    const body = parsed.data;
    const endDate = body.endDate || body.date;
    const today = body.referenceDate || dayjs().format('YYYY-MM-DD');

    if (endDate < body.date) {
      res.status(400).json({ error: 'End date cannot be earlier than start date.' });
      return;
    }

    if (body.proofMimeType && !ALLOWED_PROOF_MIMES.has(body.proofMimeType)) {
      res.status(400).json({ error: 'Only PDF, PNG, JPEG, or WebP proof files are allowed.' });
      return;
    }

    const safeFileName = body.proofFileName ? path.basename(body.proofFileName).replace(/[^a-zA-Z0-9._-]/g, '_') : null;

    await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(odApplications)
        .values({
          userId: user.id,
          date: body.date,
          endDate,
          organization: body.organization,
          location: body.location || '',
          reason: body.reason,
          status: body.status || 'Pending',
          approvalReference: body.approvalReference || '',
          proofFileName: safeFileName,
          proofMimeType: body.proofMimeType || null,
          proofBase64: body.proofBase64 || null,
        })
        .returning({
          id: odApplications.id,
          date: odApplications.date,
          endDate: odApplications.endDate,
          organization: odApplications.organization,
          status: odApplications.status,
        });

      await logAudit(tx, {
        userId: user.id,
        entityType: 'OD',
        entityId: inserted.id,
        action: 'CREATE',
        summary: `Submitted OD application for ${body.date} at ${body.organization} (Status: ${inserted.status})`,
        newState: inserted,
      });

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    console.error('Create OD error:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create OD application' });
  }
});

app.patch('/api/od/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid OD ID' });
      return;
    }

    const statusSchema = z.object({
      status: z.enum(['Pending', 'Approved', 'Rejected']),
      approvalReference: z.string().max(120).optional(),
      referenceDate: dateSchema.optional(),
    });
    const parsed = statusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid status update' });
      return;
    }

    const user = await resolveUser(req);
    const today = parsed.data.referenceDate || dayjs().format('YYYY-MM-DD');

    await db.transaction(async (tx) => {
      const [prev] = await tx
        .select({
          id: odApplications.id,
          date: odApplications.date,
          organization: odApplications.organization,
          status: odApplications.status,
          approvalReference: odApplications.approvalReference,
        })
        .from(odApplications)
        .where(and(eq(odApplications.id, id), eq(odApplications.userId, user.id)));

      if (!prev) {
        throw Object.assign(new Error('OD application not found'), { statusCode: 404 });
      }

      const [updated] = await tx
        .update(odApplications)
        .set({
          status: parsed.data.status,
          approvalReference: parsed.data.approvalReference ?? prev.approvalReference,
          updatedAt: new Date(),
        })
        .where(and(eq(odApplications.id, id), eq(odApplications.userId, user.id)))
        .returning({
          id: odApplications.id,
          date: odApplications.date,
          status: odApplications.status,
          approvalReference: odApplications.approvalReference,
        });

      await logAudit(tx, {
        userId: user.id,
        entityType: 'OD',
        entityId: id,
        action: 'STATUS_CHANGE',
        summary: `OD #${id} (${prev.date}) status changed from ${prev.status} to ${updated.status}`,
        previousState: prev,
        newState: updated,
      });

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update OD status' });
  }
});

// Safe proof download (verified ownership + safe Content-Disposition)
app.get('/api/od/:id/proof', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid OD ID' });
      return;
    }

    const user = await resolveUser(req);
    const [row] = await db
      .select({
        proofFileName: odApplications.proofFileName,
        proofMimeType: odApplications.proofMimeType,
        proofBase64: odApplications.proofBase64,
      })
      .from(odApplications)
      .where(and(eq(odApplications.id, id), eq(odApplications.userId, user.id)));

    if (!row || !row.proofBase64 || !row.proofMimeType || !ALLOWED_PROOF_MIMES.has(row.proofMimeType)) {
      res.status(404).json({ error: 'Proof document not found' });
      return;
    }

    const safeName = path.basename(row.proofFileName || 'proof').replace(/[^a-zA-Z0-9._-]/g, '_');
    const raw = row.proofBase64.includes(',') ? row.proofBase64.split(',')[1] : row.proofBase64;
    const buffer = Buffer.from(raw, 'base64');

    res.setHeader('Content-Type', row.proofMimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(buffer);
  } catch (error) {
    console.error('OD proof download error:', error);
    res.status(500).json({ error: 'Failed to download proof document' });
  }
});

// --- COMP-OFF ROUTES ---

const compOffCreateSchema = z.object({
  transactionType: z.enum(['EARN', 'USE']),
  workDate: dateSchema,
  days: z.number().min(0.5).max(5).default(1),
  reason: z.string().min(2).max(400),
  status: z.enum(['Pending', 'Confirmed']).optional(),
  referenceDate: dateSchema.optional(),
});

app.post('/api/comp-off', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = compOffCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Comp-Off request' });
      return;
    }

    const user = await resolveUser(req);
    const body = parsed.data;
    const today = body.referenceDate || dayjs().format('YYYY-MM-DD');
    const { settings } = await loadSettingsAndHolidayMap(user.id);

    await db.transaction(async (tx) => {
      if (body.transactionType === 'USE') {
        const rows = await tx.select().from(compOffTransactions).where(eq(compOffTransactions.userId, user.id));
        let earned = 0;
        let used = 0;
        for (const r of rows) {
          if (r.transactionType === 'EARN' && (r.status === 'Confirmed' || r.status === 'Used')) {
            const expired = r.status === 'Confirmed' && r.expiryDate && r.expiryDate < today;
            if (!expired) earned += r.days;
          }
          if (r.transactionType === 'USE' && r.status !== 'Rejected') {
            used += r.days;
          }
        }
        if (earned - used < body.days) {
          throw Object.assign(
            new Error(`Insufficient confirmed Comp-Off balance. Available: ${Math.max(0, earned - used)} day(s).`),
            { statusCode: 400 },
          );
        }

        const [inserted] = await tx
          .insert(compOffTransactions)
          .values({
            userId: user.id,
            transactionType: 'USE',
            workDate: body.workDate,
            days: body.days,
            status: 'Used',
            reason: body.reason,
          })
          .returning();

        // Mark corresponding leave application so calendar displays teal Comp-Off
        await tx.insert(leaveApplications).values({
          userId: user.id,
          leaveType: 'COMP_OFF',
          durationType: body.days === 0.5 ? 'HALF' : 'FULL',
          startDate: body.workDate,
          endDate: body.workDate,
          totalDays: body.days,
          chargedDays: body.days,
          lopDays: 0,
          reason: body.reason,
          status: 'Approved',
        });

        await logAudit(tx, {
          userId: user.id,
          entityType: 'COMP_OFF',
          entityId: inserted.id,
          action: 'CREATE',
          summary: `Availed ${body.days} day Comp-Off on ${body.workDate}: ${body.reason}`,
          newState: inserted,
        });
      } else {
        const expiryDate = dayjs(body.workDate).add(settings.compOffExpiryDays, 'day').format('YYYY-MM-DD');
        const [inserted] = await tx
          .insert(compOffTransactions)
          .values({
            userId: user.id,
            transactionType: 'EARN',
            workDate: body.workDate,
            days: body.days,
            status: body.status || 'Pending',
            reason: body.reason,
            expiryDate,
            sourceKey: `MANUAL_EARN:${user.id}:${body.workDate}:${Date.now()}`,
          })
          .returning();

        await logAudit(tx, {
          userId: user.id,
          entityType: 'COMP_OFF',
          entityId: inserted.id,
          action: 'CREATE',
          summary: `Recorded ${inserted.status} Comp-Off credit for ${body.workDate} (${body.days} day, expires ${expiryDate})`,
          newState: inserted,
        });
      }

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to process Comp-Off transaction' });
  }
});

app.patch('/api/comp-off/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid Comp-Off ID' });
      return;
    }
    const parsed = z.object({
      status: z.enum(['Pending', 'Confirmed', 'Rejected']),
      referenceDate: dateSchema.optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }

    const user = await resolveUser(req);
    const today = parsed.data.referenceDate || dayjs().format('YYYY-MM-DD');

    await db.transaction(async (tx) => {
      const [prev] = await tx
        .select()
        .from(compOffTransactions)
        .where(and(eq(compOffTransactions.id, id), eq(compOffTransactions.userId, user.id)));

      if (!prev) {
        throw Object.assign(new Error('Comp-Off record not found'), { statusCode: 404 });
      }

      const [updated] = await tx
        .update(compOffTransactions)
        .set({ status: parsed.data.status, updatedAt: new Date() })
        .where(and(eq(compOffTransactions.id, id), eq(compOffTransactions.userId, user.id)))
        .returning();

      await logAudit(tx, {
        userId: user.id,
        entityType: 'COMP_OFF',
        entityId: id,
        action: 'STATUS_CHANGE',
        summary: `Comp-Off #${id} (${prev.workDate}) updated from ${prev.status} to ${updated.status}`,
        previousState: prev,
        newState: updated,
      });
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update Comp-Off status' });
  }
});

// --- HOLIDAY CALENDAR ROUTES ---

const holidaySchema = z.object({
  date: dateSchema,
  name: z.string().min(2, 'Enter holiday name').max(150),
  reason: z.string().max(400).default(''),
  category: z.enum([
    'Government Holiday',
    'Institutional Holiday',
    'Sudden Holiday',
    'Compensatory Holiday',
    'Weekly Off',
    'Other',
  ]),
  isWorkingOverride: z.boolean().default(false),
  referenceDate: dateSchema.optional(),
});

app.post('/api/holidays', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = holidaySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid holiday data' });
      return;
    }

    const user = await resolveUser(req);
    const body = parsed.data;
    const today = body.referenceDate || dayjs().format('YYYY-MM-DD');

    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(holidayCalendar)
        .where(and(eq(holidayCalendar.userId, user.id), eq(holidayCalendar.date, body.date)));

      const [saved] = await tx
        .insert(holidayCalendar)
        .values({
          userId: user.id,
          date: body.date,
          name: body.name,
          reason: body.reason,
          category: body.category,
          isWorkingOverride: body.isWorkingOverride,
        })
        .onConflictDoUpdate({
          target: [holidayCalendar.userId, holidayCalendar.date],
          set: {
            name: body.name,
            reason: body.reason,
            category: body.category,
            isWorkingOverride: body.isWorkingOverride,
            updatedAt: new Date(),
          },
        })
        .returning();

      await logAudit(tx, {
        userId: user.id,
        entityType: 'HOLIDAY',
        entityId: saved.id,
        action: existing ? 'UPDATE' : 'CREATE',
        summary: `${existing ? 'Updated' : 'Added'} ${body.isWorkingOverride ? 'working-day override' : 'holiday'} on ${body.date}: ${body.name}`,
        previousState: existing ?? null,
        newState: saved,
      });

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    console.error('Save holiday error:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save holiday' });
  }
});

app.put('/api/holidays/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid holiday ID' });
      return;
    }

    const parsed = holidaySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid holiday update' });
      return;
    }

    const user = await resolveUser(req);
    const body = parsed.data;
    const today = body.referenceDate || dayjs().format('YYYY-MM-DD');

    await db.transaction(async (tx) => {
      const [prev] = await tx
        .select()
        .from(holidayCalendar)
        .where(and(eq(holidayCalendar.id, id), eq(holidayCalendar.userId, user.id)));

      if (!prev) {
        throw Object.assign(new Error('Holiday record not found'), { statusCode: 404 });
      }

      const [updated] = await tx
        .update(holidayCalendar)
        .set({
          date: body.date,
          name: body.name,
          reason: body.reason,
          category: body.category,
          isWorkingOverride: body.isWorkingOverride,
          updatedAt: new Date(),
        })
        .where(and(eq(holidayCalendar.id, id), eq(holidayCalendar.userId, user.id)))
        .returning();

      await logAudit(tx, {
        userId: user.id,
        entityType: 'HOLIDAY',
        entityId: id,
        action: 'UPDATE',
        summary: `Updated holiday on ${body.date}: ${body.name} (Reason: ${body.reason || '—'})`,
        previousState: prev,
        newState: updated,
      });

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update holiday' });
  }
});

app.delete('/api/holidays/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid holiday ID' });
      return;
    }

    const user = await resolveUser(req);
    const today = getTodayParam(req);

    await db.transaction(async (tx) => {
      const [prev] = await tx
        .select()
        .from(holidayCalendar)
        .where(and(eq(holidayCalendar.id, id), eq(holidayCalendar.userId, user.id)));

      if (!prev) {
        throw Object.assign(new Error('Holiday not found'), { statusCode: 404 });
      }

      await tx
        .delete(holidayCalendar)
        .where(and(eq(holidayCalendar.id, id), eq(holidayCalendar.userId, user.id)));

      await logAudit(tx, {
        userId: user.id,
        entityType: 'HOLIDAY',
        entityId: id,
        action: 'DELETE',
        summary: `Removed holiday declaration on ${prev.date} (${prev.name}). Preserved in audit trail.`,
        previousState: prev,
      });

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to delete holiday' });
  }
});

// --- POLICY SETTINGS ROUTE ---

const settingsSchema = z.object({
  institutionName: z.string().trim().min(1).max(200),
  employeeName: z.string().max(150),
  employeeId: z.string().max(50),
  department: z.string().max(120).optional(),
  designation: z.string().max(120).optional(),
  coordinator: z.string().max(120).optional(),
  mobileNumber: z.string().max(25).optional(),
  officialEmail: z.string().max(180).optional(),
  personalEmail: z.string().max(180).optional(),
  morningStandardTime: timeSchema,
  grace1EndTime: timeSchema,
  grace1MonthlyLimit: z.number().int().min(0).max(31),
  grace2EndTime: timeSchema,
  grace2MonthlyLimit: z.number().int().min(0).max(31),
  eveningStandardTime: timeSchema,
  elAnnualEntitlement: z.number().min(0).max(60),
  elCycleStartMonth: z.number().int().min(1).max(12),
  elCycleStartDay: z.number().int().min(1).max(31),
  elCycleEndMonth: z.number().int().min(1).max(12),
  elCycleEndDay: z.number().int().min(1).max(31),
  clAnnualEntitlement: z.number().min(0).max(60),
  clCycleStartMonth: z.number().int().min(1).max(12),
  clCycleStartDay: z.number().int().min(1).max(31),
  clCycleEndMonth: z.number().int().min(1).max(12),
  clCycleEndDay: z.number().int().min(1).max(31),
  monthlyLeaveLimit: z.number().min(0).max(31),
  compOffExpiryDays: z.number().int().min(1).max(365),
  weeklyOffSundays: z.boolean(),
  weeklyOffFirstSaturday: z.boolean(),
  weeklyOffThirdSaturday: z.boolean(),
  weeklyOffSecondSaturday: z.boolean(),
  weeklyOffFourthSaturday: z.boolean(),
  weeklyOffFifthSaturday: z.boolean(),
  geofenceEnabled: z.boolean().optional(),
  campusName: z.string().min(1).max(120).optional(),
  campusLatitude: z.number().finite().min(-90).max(90).nullable().optional(),
  campusLongitude: z.number().finite().min(-180).max(180).nullable().optional(),
  geofenceRadiusMeters: z.number().int().min(20).max(5000).optional(),
  geofenceMaxAccuracyMeters: z.number().int().min(10).max(1000).optional(),
  referenceDate: dateSchema.optional(),
});

app.put('/api/settings', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid policy configuration' });
      return;
    }

    const user = await resolveUser(req);
    const {
      referenceDate,
      department,
      designation,
      coordinator,
      mobileNumber: rawMobile,
      officialEmail: rawOfficial,
      personalEmail: rawPersonal,
      geofenceEnabled,
      campusName,
      campusLatitude,
      campusLongitude,
      geofenceRadiusMeters,
      geofenceMaxAccuracyMeters,
      ...cfg
    } = parsed.data;
    const today = referenceDate || dayjs().format('YYYY-MM-DD');

    if (timeToMinutes(cfg.grace1EndTime) < timeToMinutes(cfg.morningStandardTime)) {
      res.status(400).json({ error: 'Grace Period 1 end time cannot be earlier than morning standard time.' });
      return;
    }
    if (timeToMinutes(cfg.grace2EndTime) < timeToMinutes(cfg.grace1EndTime)) {
      res.status(400).json({ error: 'Grace Period 2 end time cannot be earlier than Grace Period 1 end time.' });
      return;
    }

    const callerRole = normalizeRole(user.role);
    const isMaster = canManageInstitutionName(callerRole);
    const canonicalInstitution = await getCanonicalInstitutionName(db);
    const effectiveInstitutionName = isMaster
      ? (cfg.institutionName.trim() || canonicalInstitution)
      : canonicalInstitution;
    const effectiveEmployeeName = isMaster ? (cfg.employeeName.trim() || user.displayName) : user.displayName;
    const effectiveEmployeeId = isMaster ? (cfg.employeeId.trim() || user.employeeId) : user.employeeId;

    let geofenceUpdate: {
      geofenceEnabled?: boolean;
      campusName?: string;
      campusLatitude?: number | null;
      campusLongitude?: number | null;
      geofenceRadiusMeters?: number;
      geofenceMaxAccuracyMeters?: number;
    } = {};

    if (canManageGeofence(callerRole)) {
      const nextEnabled = geofenceEnabled ?? undefined;
      if (nextEnabled === true) {
        if (campusLatitude === null || campusLatitude === undefined || campusLongitude === null || campusLongitude === undefined) {
          res.status(400).json({ error: 'Campus latitude and longitude are required before enabling GPS geofence verification.' });
          return;
        }
      }
      geofenceUpdate = {
        ...(geofenceEnabled !== undefined ? { geofenceEnabled } : {}),
        ...(campusName !== undefined ? { campusName: campusName.trim() || 'Main Campus' } : {}),
        ...(campusLatitude !== undefined ? { campusLatitude } : {}),
        ...(campusLongitude !== undefined ? { campusLongitude } : {}),
        ...(geofenceRadiusMeters !== undefined ? { geofenceRadiusMeters } : {}),
        ...(geofenceMaxAccuracyMeters !== undefined ? { geofenceMaxAccuracyMeters } : {}),
      };
    }

    await db.transaction(async (tx) => {
      const [prev] = await tx
        .select()
        .from(policySettings)
        .where(eq(policySettings.userId, user.id));

      const safeCfg = {
        ...cfg,
        institutionName: effectiveInstitutionName,
        employeeName: effectiveEmployeeName,
        employeeId: effectiveEmployeeId,
      };

      const [updated] = await tx
        .insert(policySettings)
        .values({ userId: user.id, ...safeCfg, ...geofenceUpdate })
        .onConflictDoUpdate({
          target: policySettings.userId,
          set: { ...safeCfg, ...geofenceUpdate, updatedAt: new Date() },
        })
        .returning();

      // Keep canonical campus geofence synced on primary owner's policy_settings AND institutions table
      // whenever any Master or Sub Master updates geofence settings.
      if (Object.keys(geofenceUpdate).length > 0) {
        if (!isPrimaryOwnerEmail(user.email)) {
          const [primaryOwner] = await tx
            .select({ id: users.id })
            .from(users)
            .where(sql`LOWER(${users.email}) = ${PRIMARY_OWNER_EMAIL}`)
            .limit(1);
          if (primaryOwner) {
            await tx
              .update(policySettings)
              .set({ ...geofenceUpdate, updatedAt: new Date() })
              .where(eq(policySettings.userId, primaryOwner.id));
          }
        }
        const instId = await resolveInstitutionId(user.institutionId);
        await tx
          .update(institutions)
          .set({ ...geofenceUpdate, updatedAt: new Date() })
          .where(eq(institutions.id, instId));
      }

      if (isMaster) {
        // Propagate canonical institution name globally across all accounts & policy settings
        await tx
          .update(users)
          .set({ institutionName: effectiveInstitutionName, updatedAt: new Date() });
        await tx
          .update(policySettings)
          .set({ institutionName: effectiveInstitutionName, updatedAt: new Date() });

        let masterContactUpdate: { mobileNumber?: string; officialEmail?: string; personalEmail?: string } = {};
        if (rawMobile !== undefined) {
          const m = normalizeMobileNumber(rawMobile);
          if (m && !isValidMobileNumber(m)) {
            throw Object.assign(new Error('Please enter a valid mobile number.'), { statusCode: 400 });
          }
          masterContactUpdate.mobileNumber = m;
        }
        if (rawOfficial !== undefined) {
          const o = formatOfficialEmail(rawOfficial);
          if (o && !isValidOfficialEmail(o)) {
            throw Object.assign(new Error('Official mail must be a valid @veltechmultitech.org address.'), { statusCode: 400 });
          }
          masterContactUpdate.officialEmail = o;
        }
        if (rawPersonal !== undefined) {
          const p = rawPersonal.trim().toLowerCase();
          if (p && !isValidPersonalEmail(p)) {
            throw Object.assign(new Error('Please enter a valid personal mail ID.'), { statusCode: 400 });
          }
          masterContactUpdate.personalEmail = p;
        }

        await tx
          .update(users)
          .set({
            displayName: effectiveEmployeeName,
            employeeId: effectiveEmployeeId,
            institutionName: effectiveInstitutionName,
            ...(department !== undefined && department.trim() ? { department: department.trim() } : {}),
            ...(designation !== undefined ? { designation: designation.trim() } : {}),
            ...(coordinator !== undefined ? { coordinator: coordinator.trim() } : {}),
            ...masterContactUpdate,
            updatedAt: new Date(),
          })
          .where(eq(users.id, user.id));
      }

      await logAudit(tx, {
        userId: user.id,
        entityType: 'SETTINGS',
        entityId: updated.id,
        action: 'UPDATE',
        summary: 'Updated HR policy settings and recalculated attendance/leave ledger.',
        previousState: prev ?? null,
        newState: updated,
      });

      await recomputeUserLedgerInTx(tx, user.id, today);
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    console.error('Update settings error:', error);
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to save policy settings' });
  }
});

// Force ledger recalculation endpoint (audited)
app.post('/api/recalculate', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    const today = isValidDateStr(req.body?.referenceDate || '') ? req.body.referenceDate : dayjs().format('YYYY-MM-DD');

    await db.transaction(async (tx) => {
      await recomputeUserLedgerInTx(tx, user.id, today);
      await logAudit(tx, {
        userId: user.id,
        entityType: 'CYCLE',
        entityId: user.id,
        action: 'RECALCULATE',
        summary: `Manual full policy recalculation triggered for reference date ${today}`,
      });
    });

    const data = await getBootstrapData(user.id, today, { skipRecompute: true });
    res.json(data);
  } catch (error) {
    console.error('Recalculate error:', error);
    res.status(500).json({ error: 'Failed to recalculate ledger' });
  }
});

// --- ORGANIZATION CATALOG ROUTES (MASTER ACCOUNT MANAGES DEPARTMENTS & DESIGNATIONS) ---

const catalogItemSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  description: z.string().trim().max(250).optional(),
});

app.get('/api/org/catalogs', requireAuth, async (_req: AuthRequest, res: Response) => {
  try {
    const catalogs = await getOrgCatalogs(db);
    res.json(catalogs);
  } catch (error) {
    console.error('Load catalogs error:', error);
    res.status(500).json({ error: 'Failed to load departments and designations' });
  }
});

app.post('/api/org/departments', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    if (!canManageCatalogs(normalizeRole(user.role))) {
      res.status(403).json({ error: 'Only the Master account can add departments.' });
      return;
    }
    const parsed = catalogItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid department name' });
      return;
    }
    const [existing] = await db
      .select()
      .from(departments)
      .where(sql`LOWER(${departments.name}) = LOWER(${parsed.data.name})`);
    if (existing) {
      res.status(409).json({ error: 'A department with that name already exists.' });
      return;
    }
    await db.insert(departments).values({
      name: parsed.data.name,
      description: parsed.data.description || '',
    });
    res.status(201).json(await getOrgCatalogs(db));
  } catch (error) {
    console.error('Create department error:', error);
    res.status(500).json({ error: 'Failed to add department' });
  }
});

app.put('/api/org/departments/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    if (!canManageCatalogs(normalizeRole(user.role))) {
      res.status(403).json({ error: 'Only the Master account can edit departments.' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid department ID' });
      return;
    }
    const parsed = catalogItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid department name' });
      return;
    }
    await db.transaction(async (tx) => {
      const [prev] = await tx.select().from(departments).where(eq(departments.id, id));
      if (!prev) {
        throw Object.assign(new Error('Department not found'), { statusCode: 404 });
      }
      const [dupe] = await tx
        .select()
        .from(departments)
        .where(sql`LOWER(${departments.name}) = LOWER(${parsed.data.name}) AND ${departments.id} <> ${id}`);
      if (dupe) {
        throw Object.assign(new Error('Another department already uses that name.'), { statusCode: 409 });
      }
      await tx
        .update(departments)
        .set({
          name: parsed.data.name,
          description: parsed.data.description ?? prev.description,
          updatedAt: new Date(),
        })
        .where(eq(departments.id, id));
      if (prev.name !== parsed.data.name) {
        await tx
          .update(users)
          .set({ department: parsed.data.name, updatedAt: new Date() })
          .where(sql`LOWER(${users.department}) = LOWER(${prev.name})`);
      }
    });
    res.json(await getOrgCatalogs(db));
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update department' });
  }
});

app.delete('/api/org/departments/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    if (!canManageCatalogs(normalizeRole(user.role))) {
      res.status(403).json({ error: 'Only the Master account can delete departments.' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid department ID' });
      return;
    }
    const [existing] = await db.select().from(departments).where(eq(departments.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Department not found' });
      return;
    }
    const assigned = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`LOWER(${users.department}) = LOWER(${existing.name})`);
    if (assigned.length > 0) {
      res.status(409).json({
        error: `Cannot delete "${existing.name}" because ${assigned.length} staff member(s) are assigned to it. Reassign them first.`,
      });
      return;
    }
    await db.delete(departments).where(eq(departments.id, id));
    res.json(await getOrgCatalogs(db));
  } catch (error) {
    console.error('Delete department error:', error);
    res.status(500).json({ error: 'Failed to delete department' });
  }
});

app.post('/api/org/designations', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    if (!canManageCatalogs(normalizeRole(user.role))) {
      res.status(403).json({ error: 'Only the Master account can add designations.' });
      return;
    }
    const parsed = catalogItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid designation name' });
      return;
    }
    const [existing] = await db
      .select()
      .from(designations)
      .where(sql`LOWER(${designations.name}) = LOWER(${parsed.data.name})`);
    if (existing) {
      res.status(409).json({ error: 'A designation with that name already exists.' });
      return;
    }
    await db.insert(designations).values({
      name: parsed.data.name,
      description: parsed.data.description || '',
    });
    res.status(201).json(await getOrgCatalogs(db));
  } catch (error) {
    console.error('Create designation error:', error);
    res.status(500).json({ error: 'Failed to add designation' });
  }
});

app.put('/api/org/designations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    if (!canManageCatalogs(normalizeRole(user.role))) {
      res.status(403).json({ error: 'Only the Master account can edit designations.' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid designation ID' });
      return;
    }
    const parsed = catalogItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid designation name' });
      return;
    }
    await db.transaction(async (tx) => {
      const [prev] = await tx.select().from(designations).where(eq(designations.id, id));
      if (!prev) {
        throw Object.assign(new Error('Designation not found'), { statusCode: 404 });
      }
      const [dupe] = await tx
        .select()
        .from(designations)
        .where(sql`LOWER(${designations.name}) = LOWER(${parsed.data.name}) AND ${designations.id} <> ${id}`);
      if (dupe) {
        throw Object.assign(new Error('Another designation already uses that name.'), { statusCode: 409 });
      }
      await tx
        .update(designations)
        .set({
          name: parsed.data.name,
          description: parsed.data.description ?? prev.description,
          updatedAt: new Date(),
        })
        .where(eq(designations.id, id));
      if (prev.name !== parsed.data.name) {
        await tx
          .update(users)
          .set({ designation: parsed.data.name, updatedAt: new Date() })
          .where(sql`LOWER(${users.designation}) = LOWER(${prev.name})`);
      }
    });
    res.json(await getOrgCatalogs(db));
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update designation' });
  }
});

app.delete('/api/org/designations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    if (!canManageCatalogs(normalizeRole(user.role))) {
      res.status(403).json({ error: 'Only the Master account can delete designations.' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid designation ID' });
      return;
    }
    const [existing] = await db.select().from(designations).where(eq(designations.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Designation not found' });
      return;
    }
    const assigned = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`LOWER(${users.designation}) = LOWER(${existing.name})`);
    if (assigned.length > 0) {
      res.status(409).json({
        error: `Cannot delete "${existing.name}" because ${assigned.length} staff member(s) use it. Reassign them first.`,
      });
      return;
    }
    await db.delete(designations).where(eq(designations.id, id));
    res.json(await getOrgCatalogs(db));
  } catch (error) {
    console.error('Delete designation error:', error);
    res.status(500).json({ error: 'Failed to delete designation' });
  }
});

// --- CO-ORDINATOR CATALOG ROUTES (HOD FOR OWN DEPT, ADMIN, MASTER) ---

const coordinatorItemSchema = z.object({
  name: z.string().trim().min(1, 'Co-Ordinator name is required').max(120),
  department: z.string().trim().min(1, 'Department is required').max(120).optional(),
  description: z.string().trim().max(250).optional(),
});

app.post('/api/org/coordinators', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const actor = await resolveUser(req);
    const actorRole = normalizeRole(actor.role);
    if (!canManageCoordinators(actorRole)) {
      res.status(403).json({ error: 'Only HoDs, Admin, or Master can manage Co-Ordinators.' });
      return;
    }
    const parsed = coordinatorItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Co-Ordinator details' });
      return;
    }
    // HR can ONLY create coordinators inside the Office department!
    const targetDept =
      actorRole === 'hod'
        ? actor.department
        : actorRole === 'hr'
          ? 'Office'
          : (parsed.data.department || actor.department);
    if (!targetDept?.trim()) {
      res.status(400).json({ error: 'Department is required for a Co-Ordinator.' });
      return;
    }
    if (!canManageCoordinatorForDepartment({ role: actorRole, department: actor.department }, targetDept)) {
      res.status(403).json({
        error:
          actorRole === 'hr'
            ? 'HR can only create Co-Ordinators under the Office department.'
            : 'HoDs can only manage Co-Ordinators in their own department.',
      });
      return;
    }
    const instId = await resolveInstitutionId(actor.institutionId);
    const scope = resolveCoordinatorScopeForCreator(actorRole, (req.body as { scope?: string })?.scope);
    const [existing] = await db
      .select()
      .from(coordinators)
      .where(sql`LOWER(${coordinators.department}) = LOWER(${targetDept}) AND LOWER(${coordinators.name}) = LOWER(${parsed.data.name})`);
    if (existing) {
      res.status(409).json({ error: 'A Co-Ordinator with that name already exists in this department.' });
      return;
    }
    await db.insert(coordinators).values({
      institutionId: instId,
      name: parsed.data.name,
      department: targetDept.trim(),
      scope,
      createdByUserId: actor.id,
      createdByRole: actorRole,
      description: parsed.data.description || '',
    });
    res.status(201).json(await getOrgCatalogs(db));
  } catch (error) {
    console.error('Create coordinator error:', error);
    res.status(500).json({ error: 'Failed to add Co-Ordinator' });
  }
});

app.put('/api/org/coordinators/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const actor = await resolveUser(req);
    const actorRole = normalizeRole(actor.role);
    if (!canManageCoordinators(actorRole)) {
      res.status(403).json({ error: 'Only HoDs, Admin, or Master can edit Co-Ordinators.' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid Co-Ordinator ID' });
      return;
    }
    const parsed = coordinatorItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Co-Ordinator details' });
      return;
    }
    await db.transaction(async (tx) => {
      const [prev] = await tx.select().from(coordinators).where(eq(coordinators.id, id));
      if (!prev) {
        throw Object.assign(new Error('Co-Ordinator not found'), { statusCode: 404 });
      }
      if (!canManageCoordinatorForDepartment({ role: actorRole, department: actor.department }, prev.department)) {
        throw Object.assign(new Error('HoDs can only edit Co-Ordinators in their own department.'), { statusCode: 403 });
      }
      const nextDept =
        actorRole === 'hod' ? prev.department : (parsed.data.department?.trim() || prev.department);
      const [dupe] = await tx
        .select()
        .from(coordinators)
        .where(
          sql`LOWER(${coordinators.department}) = LOWER(${nextDept}) AND LOWER(${coordinators.name}) = LOWER(${parsed.data.name}) AND ${coordinators.id} <> ${id}`,
        );
      if (dupe) {
        throw Object.assign(new Error('Another Co-Ordinator already uses that name in this department.'), { statusCode: 409 });
      }
      await tx
        .update(coordinators)
        .set({
          name: parsed.data.name,
          department: nextDept,
          description: parsed.data.description ?? prev.description,
          updatedAt: new Date(),
        })
        .where(eq(coordinators.id, id));
      if (prev.name !== parsed.data.name || prev.department !== nextDept) {
        await tx
          .update(users)
          .set({ coordinator: parsed.data.name, updatedAt: new Date() })
          .where(
            sql`LOWER(${users.department}) = LOWER(${prev.department}) AND LOWER(${users.coordinator}) = LOWER(${prev.name})`,
          );
      }
    });
    res.json(await getOrgCatalogs(db));
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update Co-Ordinator' });
  }
});

app.delete('/api/org/coordinators/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const actor = await resolveUser(req);
    const actorRole = normalizeRole(actor.role);
    if (!canManageCoordinators(actorRole)) {
      res.status(403).json({ error: 'Only HoDs, Admin, or Master can delete Co-Ordinators.' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid Co-Ordinator ID' });
      return;
    }
    const [existing] = await db.select().from(coordinators).where(eq(coordinators.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Co-Ordinator not found' });
      return;
    }
    if (!canManageCoordinatorForDepartment({ role: actorRole, department: actor.department }, existing.department)) {
      res.status(403).json({ error: 'HoDs can only delete Co-Ordinators in their own department.' });
      return;
    }
    const assigned = await db
      .select({ id: users.id })
      .from(users)
      .where(
        sql`LOWER(${users.department}) = LOWER(${existing.department}) AND LOWER(${users.coordinator}) = LOWER(${existing.name})`,
      );
    if (assigned.length > 0) {
      res.status(409).json({
        error: `Cannot delete "${existing.name}" because ${assigned.length} staff member(s) are assigned to this Co-Ordinator. Reassign them first.`,
      });
      return;
    }
    await db.delete(coordinators).where(eq(coordinators.id, id));
    res.json(await getOrgCatalogs(db));
  } catch (error) {
    console.error('Delete coordinator error:', error);
    res.status(500).json({ error: 'Failed to delete Co-Ordinator' });
  }
});

// --- TEAM MONITORING & STAFF MANAGEMENT ROUTES (STRICT SERVER-SIDE RBAC) ---
// Leave approval/rejection endpoints remain intentionally absent (leaves are view-only for monitors).

app.get('/api/team/overview', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    const viewerRole = normalizeRole(user.role);
    if (!canViewTeamDashboard(viewerRole)) {
      res.status(403).json({ error: 'Team attendance dashboard is not accessible for your role.' });
      return;
    }

    const selectedDate = getTodayParam(req);
    const rawMonth = typeof req.query.month === 'string' ? req.query.month : '';
    const selectedMonth = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : getPayCycleKeyForDate(selectedDate);

    const instFilter = req.query.institutionId ? Number(req.query.institutionId) : null;
    const overview = await getTeamOverview({
      selectedDate,
      selectedMonth,
      viewerRole,
      viewerDepartment: user.department,
      viewerInstitutionId: user.institutionId ?? null,
      institutionIdFilter: viewerRole === 'master' && instFilter ? instFilter : null,
    });
    res.json(overview);
  } catch (error) {
    console.error('Team overview error:', error);
    res.status(500).json({ error: 'Failed to load team attendance overview' });
  }
});

app.get('/api/team/member/:memberId/detail', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    const viewerRole = normalizeRole(user.role);
    if (!canViewTeamDashboard(viewerRole)) {
      res.status(403).json({ error: 'Team member details are not accessible for your role.' });
      return;
    }

    const memberId = Number(req.params.memberId);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      res.status(400).json({ error: 'Invalid teammate ID' });
      return;
    }

    const today = getTodayParam(req);
    const rawMonth = typeof req.query.month === 'string' ? req.query.month : '';
    const monthKey = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : getPayCycleKeyForDate(today);

    const detail = await getTeamMemberDetail(
      memberId,
      monthKey,
      today,
      viewerRole,
      user.department,
      user.institutionId ?? null,
    );
    if (!detail) {
      res.status(404).json({ error: 'Teammate not found or outside your department scope' });
      return;
    }
    res.json(detail);
  } catch (error) {
    console.error('Team member detail error:', error);
    res.status(500).json({ error: 'Failed to load teammate details' });
  }
});

const memberProfilePatchSchema = z.object({
  displayName: z.string().trim().min(1, 'Name is required').max(150).optional(),
  employeeId: z.string().trim().min(1, 'Employee number is required').max(50).optional(),
  department: z.string().trim().min(1).max(120).optional(),
  designation: z.string().trim().min(1).max(120).optional(),
  coordinator: z.string().trim().max(500).optional(),
  coordinatorIds: z.array(z.number().int().positive()).optional(),
  mobileNumber: z.string().trim().max(25).optional(),
  officialEmail: z.string().trim().max(180).optional(),
  personalEmail: z.string().trim().max(180).optional(),
  role: z.enum(USER_ROLES as [UserRole, ...UserRole[]]).optional(),
});

app.patch('/api/team/member/:memberId/profile', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const actor = await resolveUser(req);
    const actorRole = normalizeRole(actor.role);

    const memberId = Number(req.params.memberId);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      res.status(400).json({ error: 'Invalid staff ID' });
      return;
    }
    const parsed = memberProfilePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update' });
      return;
    }

    const [target] = await db.select().from(users).where(eq(users.id, memberId));
    if (!target) {
      res.status(404).json({ error: 'Staff member not found' });
      return;
    }
    const targetRole = normalizeRole(target.role);

    if (!canEditMemberProfile({ role: actorRole, department: actor.department }, { role: targetRole, department: target.department })) {
      res.status(403).json({ error: 'You do not have permission to edit this staff profile.' });
      return;
    }

    const nextDisplayName = parsed.data.displayName ?? target.displayName;
    const nextEmployeeId = parsed.data.employeeId ?? target.employeeId;
    const nextDesignation = parsed.data.designation ?? target.designation;
    const nextCoordinator = parsed.data.coordinator !== undefined ? parsed.data.coordinator : (target.coordinator || '');
    let nextMobileNumber = target.mobileNumber || '';
    if (parsed.data.mobileNumber !== undefined) {
      const m = normalizeMobileNumber(parsed.data.mobileNumber);
      if (m && !isValidMobileNumber(m)) {
        res.status(400).json({ error: 'Please enter a valid mobile number.' });
        return;
      }
      nextMobileNumber = m;
    }
    let nextOfficialEmail = target.officialEmail || '';
    if (parsed.data.officialEmail !== undefined) {
      const o = formatOfficialEmail(parsed.data.officialEmail);
      if (o && !isValidOfficialEmail(o)) {
        res.status(400).json({ error: 'Official mail must be a valid @veltechmultitech.org address.' });
        return;
      }
      nextOfficialEmail = o;
    }
    let nextPersonalEmail = target.personalEmail || '';
    if (parsed.data.personalEmail !== undefined) {
      const p = parsed.data.personalEmail.trim().toLowerCase();
      if (p && !isValidPersonalEmail(p)) {
        res.status(400).json({ error: 'Please enter a valid personal mail ID.' });
        return;
      }
      nextPersonalEmail = p;
    }
    let nextDepartment = target.department;
    let nextRole = targetRole;

    if (parsed.data.department !== undefined && parsed.data.department !== target.department) {
      if (!canChangeMemberDepartment(actorRole)) {
        res.status(403).json({ error: 'Only Master or Admin can transfer staff between departments.' });
        return;
      }
      nextDepartment = parsed.data.department;
    }

    if (
      (parsed.data.coordinator !== undefined || parsed.data.coordinatorIds !== undefined) &&
      !canManageCoordinatorForDepartment({ role: actorRole, department: actor.department }, nextDepartment)
    ) {
      res.status(403).json({ error: 'You do not have permission to allocate Co-Ordinator for this department.' });
      return;
    }

    if (parsed.data.role !== undefined && parsed.data.role !== targetRole) {
      if (isPrimaryOwnerEmail(target.email) && parsed.data.role !== 'master') {
        res.status(403).json({
          error: 'The primary owner account must remain Master.',
        });
        return;
      }
      if (actor.id === target.id && targetRole === 'master' && parsed.data.role !== 'master') {
        res.status(403).json({
          error: 'You cannot remove your own Master role. Ask another Master or use the primary owner account.',
        });
        return;
      }
      if (!canChangeMemberRole(actorRole, targetRole, parsed.data.role)) {
        res.status(403).json({
          error:
            actorRole === 'admin'
              ? 'Only the Master role can assign or modify Master and Admin accounts.'
              : 'You do not have permission to assign that role.',
        });
        return;
      }
      nextRole = parsed.data.role;
    }

    const updated = await db.transaction(async (tx) => {
      let resolvedCoordDisplay = nextCoordinator;
      if (parsed.data.coordinatorIds !== undefined) {
        const synced = await syncUserCoordinators(tx, {
          userId: memberId,
          coordinatorIds: parsed.data.coordinatorIds,
          assignedByUserId: actor.id,
        });
        resolvedCoordDisplay = synced.displaySnapshot;
      }

      const [row] = await tx
        .update(users)
        .set({
          displayName: nextDisplayName,
          employeeId: nextEmployeeId,
          department: nextDepartment,
          designation: nextDesignation,
          coordinator: resolvedCoordDisplay,
          mobileNumber: nextMobileNumber,
          officialEmail: nextOfficialEmail,
          personalEmail: nextPersonalEmail,
          role: nextRole,
          updatedAt: new Date(),
        })
        .where(eq(users.id, memberId))
        .returning();

      await tx
        .update(policySettings)
        .set({
          employeeName: nextDisplayName,
          employeeId: nextEmployeeId,
          updatedAt: new Date(),
        })
        .where(eq(policySettings.userId, memberId));

      await logAudit(tx, {
        userId: memberId,
        actorUserId: actor.id,
        actorRole,
        institutionId: target.institutionId ?? actor.institutionId ?? null,
        department: nextDepartment,
        entityType: 'SETTINGS',
        entityId: memberId,
        action: 'UPDATE',
        summary: `Profile updated by ${actor.displayName} (${actorRole.toUpperCase()}): ${nextDisplayName}, ${nextEmployeeId}, ${nextDepartment}, ${nextDesignation}, Co-Ordinator: ${resolvedCoordDisplay || 'Unassigned'}, role ${nextRole}.`,
        previousState: {
          displayName: target.displayName,
          employeeId: target.employeeId,
          department: target.department,
          designation: target.designation,
          coordinator: target.coordinator || '',
          mobileNumber: target.mobileNumber || '',
          officialEmail: target.officialEmail || '',
          personalEmail: target.personalEmail || '',
          role: targetRole,
        },
        newState: {
          displayName: nextDisplayName,
          employeeId: nextEmployeeId,
          department: nextDepartment,
          designation: nextDesignation,
          coordinator: nextCoordinator,
          mobileNumber: nextMobileNumber,
          officialEmail: nextOfficialEmail,
          personalEmail: nextPersonalEmail,
          role: nextRole,
        },
      });
      return row;
    });

    res.json({
      id: updated.id,
      displayName: updated.displayName,
      employeeId: updated.employeeId,
      department: updated.department,
      designation: updated.designation,
      coordinator: updated.coordinator || '',
      mobileNumber: updated.mobileNumber || '',
      officialEmail: updated.officialEmail || '',
      personalEmail: updated.personalEmail || '',
      role: normalizeRole(updated.role),
    });
  } catch (error) {
    console.error('Update member profile error:', error);
    res.status(500).json({ error: 'Failed to update staff profile' });
  }
});

const staffAttendanceCorrectionSchema = z.object({
  morningTime: timeSchema.nullable().optional(),
  eveningTime: timeSchema.nullable().optional(),
  notes: z.string().max(400).optional(),
  referenceDate: dateSchema.optional(),
});

app.put('/api/team/member/:memberId/attendance/:date', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const actor = await resolveUser(req);
    const actorRole = normalizeRole(actor.role);
    const memberId = Number(req.params.memberId);
    const date = String(req.params.date);
    if (!Number.isInteger(memberId) || memberId <= 0 || !isValidDateStr(date)) {
      res.status(400).json({ error: 'Invalid staff ID or date' });
      return;
    }

    const parsed = staffAttendanceCorrectionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid attendance correction' });
      return;
    }

    const [target] = await db.select().from(users).where(eq(users.id, memberId));
    if (!target) {
      res.status(404).json({ error: 'Staff member not found' });
      return;
    }
    const targetRole = normalizeRole(target.role);

    if (!canCorrectMemberAttendance({ role: actorRole, department: actor.department }, { role: targetRole, department: target.department })) {
      res.status(403).json({ error: 'You do not have permission to correct attendance for this staff member.' });
      return;
    }

    const today = parsed.data.referenceDate || dayjs().format('YYYY-MM-DD');
    const nextMorning = parsed.data.morningTime || null;
    const nextEvening = parsed.data.eveningTime || null;
    const notes = parsed.data.notes ?? '';

    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.userId, memberId), eq(attendanceRecords.date, date)));

      const morningChanged = nextMorning !== (existing?.morningTime ?? null);
      const eveningChanged = nextEvening !== (existing?.eveningTime ?? null);

      if (existing) {
        const [updated] = await tx
          .update(attendanceRecords)
          .set({
            morningTime: nextMorning,
            eveningTime: nextEvening,
            ...(morningChanged
              ? {
                  morningLat: null,
                  morningLng: null,
                  morningAccuracyM: null,
                  morningDistanceM: null,
                  morningLocationStatus: nextMorning ? 'Manual Edit' : null,
                }
              : {}),
            ...(eveningChanged
              ? {
                  eveningLat: null,
                  eveningLng: null,
                  eveningAccuracyM: null,
                  eveningDistanceM: null,
                  eveningLocationStatus: nextEvening ? 'Manual Edit' : null,
                }
              : {}),
            notes: notes || existing.notes,
            updatedAt: new Date(),
          })
          .where(and(eq(attendanceRecords.id, existing.id), eq(attendanceRecords.userId, memberId)))
          .returning();

        await logAudit(tx, {
          userId: memberId,
          entityType: 'ATTENDANCE',
          entityId: updated.id,
          action: 'UPDATE',
          summary: `Attendance corrected for ${date} by ${actor.displayName} (${actorRole.toUpperCase()}): Morning ${nextMorning || '—'}, Evening ${nextEvening || '—'}.`,
          previousState: existing,
          newState: updated,
        });
      } else {
        const [inserted] = await tx
          .insert(attendanceRecords)
          .values({
            userId: memberId,
            date,
            morningTime: nextMorning,
            eveningTime: nextEvening,
            morningLocationStatus: nextMorning ? 'Manual Edit' : null,
            eveningLocationStatus: nextEvening ? 'Manual Edit' : null,
            notes,
            classification: 'Not Marked',
          })
          .returning();

        await logAudit(tx, {
          userId: memberId,
          entityType: 'ATTENDANCE',
          entityId: inserted.id,
          action: 'CREATE',
          summary: `Attendance added for ${date} by ${actor.displayName} (${actorRole.toUpperCase()}): Morning ${nextMorning || '—'}, Evening ${nextEvening || '—'}.`,
          newState: inserted,
        });
      }

      await recomputeUserLedgerInTx(tx, memberId, today);
    });

    const monthKey = getPayCycleKeyForDate(date);
    const detail = await getTeamMemberDetail(memberId, monthKey, today, actorRole, actor.department);
    res.json(detail);
  } catch (error) {
    console.error('Staff attendance correction error:', error);
    res.status(500).json({ error: 'Failed to save attendance correction' });
  }
});

const approvalActionSchema = z.object({
  action: z.enum(['approve', 'reject']),
  role: z.enum(USER_ROLES as [UserRole, ...UserRole[]]).optional(),
  department: z.string().trim().min(1).max(120).optional(),
  designation: z.string().trim().min(1).max(120).optional(),
  coordinator: z.string().trim().max(120).optional(),
  employeeId: z.string().trim().min(1).max(50).optional(),
  displayName: z.string().trim().min(1).max(150).optional(),
  mobileNumber: z.string().trim().max(25).optional(),
  officialEmail: z.string().trim().max(180).optional(),
  personalEmail: z.string().trim().max(180).optional(),
});

app.post('/api/team/approvals/:memberId', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const actor = await resolveUser(req);
    const actorRole = normalizeRole(actor.role);
    const memberId = Number(req.params.memberId);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      res.status(400).json({ error: 'Invalid user ID' });
      return;
    }

    const parsed = approvalActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid approval action' });
      return;
    }

    const [target] = await db.select().from(users).where(eq(users.id, memberId));
    if (!target) {
      res.status(404).json({ error: 'Pending user not found' });
      return;
    }

    if (!canApprovePendingMember({ role: actorRole, department: actor.department }, target.department)) {
      res.status(403).json({ error: 'You do not have permission to approve or reject users outside your department.' });
      return;
    }

    if (normalizeApprovalStatus(target.approvalStatus) === 'approved') {
      res.status(409).json({ error: 'This user is already approved.' });
      return;
    }

    const allowedRoles = getApprovalAssignableRoles(actorRole);
    const chosenRole: UserRole = parsed.data.role || 'employee';
    if (parsed.data.action === 'approve' && !allowedRoles.includes(chosenRole)) {
      res.status(403).json({ error: `Your role (${actorRole}) cannot assign the "${chosenRole}" role during approval.` });
      return;
    }

    const nextDepartment =
      canChangeMemberDepartment(actorRole) && parsed.data.department
        ? parsed.data.department
        : target.department;
    const nextDesignation = parsed.data.designation || target.designation || 'Staff';
    const nextCoordinator = parsed.data.coordinator !== undefined ? parsed.data.coordinator : (target.coordinator || '');
    const nextEmployeeId = parsed.data.employeeId || target.employeeId;
    const nextDisplayName = parsed.data.displayName || target.displayName;
    let nextMobileNumber = target.mobileNumber || '';
    if (parsed.data.mobileNumber !== undefined) {
      const m = normalizeMobileNumber(parsed.data.mobileNumber);
      if (m && !isValidMobileNumber(m)) {
        res.status(400).json({ error: 'Please enter a valid mobile number.' });
        return;
      }
      nextMobileNumber = m;
    }
    let nextOfficialEmail = target.officialEmail || '';
    if (parsed.data.officialEmail !== undefined) {
      const o = formatOfficialEmail(parsed.data.officialEmail);
      if (o && !isValidOfficialEmail(o)) {
        res.status(400).json({ error: 'Official mail must be a valid @veltechmultitech.org address.' });
        return;
      }
      nextOfficialEmail = o;
    }
    let nextPersonalEmail = target.personalEmail || '';
    if (parsed.data.personalEmail !== undefined) {
      const p = parsed.data.personalEmail.trim().toLowerCase();
      if (p && !isValidPersonalEmail(p)) {
        res.status(400).json({ error: 'Please enter a valid personal mail ID.' });
        return;
      }
      nextPersonalEmail = p;
    }
    const nextStatus = parsed.data.action === 'approve' ? 'approved' : 'rejected';

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          approvalStatus: nextStatus,
          role: parsed.data.action === 'approve' ? chosenRole : 'employee',
          department: nextDepartment,
          designation: nextDesignation,
          coordinator: nextCoordinator,
          employeeId: nextEmployeeId,
          displayName: nextDisplayName,
          mobileNumber: nextMobileNumber,
          officialEmail: nextOfficialEmail,
          personalEmail: nextPersonalEmail,
          profileSubmitted: true,
          profileSubmittedAt: target.profileSubmittedAt || new Date(),
          approvedByUserId: actor.id,
          approvedByName: actor.displayName || actor.email,
          approvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, memberId));

      await tx
        .update(policySettings)
        .set({
          employeeName: nextDisplayName,
          employeeId: nextEmployeeId,
          updatedAt: new Date(),
        })
        .where(eq(policySettings.userId, memberId));

      await logAudit(tx, {
        userId: memberId,
        entityType: 'SETTINGS',
        entityId: memberId,
        action: 'STATUS_CHANGE',
        summary: `Account ${nextStatus} by ${actor.displayName || actor.email} (${actorRole.toUpperCase()})${parsed.data.action === 'approve' ? ` as ${chosenRole} in ${nextDepartment}${nextCoordinator ? `, Co-Ordinator: ${nextCoordinator}` : ''}` : ''}.`,
      });
    });

    res.json({ ok: true, id: memberId, approvalStatus: nextStatus });
  } catch (error) {
    console.error('Approval action error:', error);
    res.status(500).json({ error: 'Failed to process account approval' });
  }
});

// --- STAFF DIRECTORY ROUTE (ACCESSIBLE TO ALL APPROVED ROLES) ---
// Strictly projects ONLY: ID no, Name, Mobile no, Mail ID, Department, Role, Co-Ordinator, Official Mail, Personal Mail.
app.get('/api/directory', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const viewer = await resolveUser(req);
    const viewerRole = normalizeRole(viewer.role);
    const viewerInstId = await resolveInstitutionId(viewer.institutionId);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const deptFilter = typeof req.query.department === 'string' ? req.query.department.trim().toLowerCase() : '';
    const roleFilter = typeof req.query.role === 'string' ? req.query.role.trim().toLowerCase() : '';
    const coordFilter = typeof req.query.coordinator === 'string' ? req.query.coordinator.trim().toLowerCase() : '';

    const rows = await db
      .select({
        id: users.id,
        employeeId: users.employeeId,
        displayName: users.displayName,
        mobileNumber: users.mobileNumber,
        email: users.email,
        department: users.department,
        role: users.role,
        coordinator: users.coordinator,
        officialEmail: users.officialEmail,
        personalEmail: users.personalEmail,
        approvalStatus: users.approvalStatus,
        institutionId: users.institutionId,
      })
      .from(users)
      .where(eq(users.isActive, true));

    const userCoordsMap = await getUserCoordinatorsMap(rows.map((r) => r.id));

    const approved = rows
      .filter((r) => normalizeApprovalStatus(r.approvalStatus) === 'approved')
      .filter((r) => viewerRole === 'master' || !r.institutionId || r.institutionId === viewerInstId)
      .map((r) => {
        const assigned = userCoordsMap.get(r.id) ?? [];
        return {
          id: r.id,
          employeeId: r.employeeId || '',
          displayName: r.displayName || r.email.split('@')[0] || '',
          mobileNumber: r.mobileNumber || '',
          email: r.email,
          department: r.department || '',
          role: normalizeRole(r.role),
          coordinator: assigned.length > 0 ? assigned.map((c) => c.name).join(', ') : (r.coordinator || ''),
          coordinatorIds: assigned.map((c) => c.id),
          officialEmail: r.officialEmail || '',
          personalEmail: r.personalEmail || '',
        };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.employeeId.localeCompare(b.employeeId));

    const departmentsSet = new Set<string>();
    const coordMap = new Map<string, { id?: number; name: string; department: string }>();
    for (const m of approved) {
      if (m.department) departmentsSet.add(m.department);
      if (m.coordinator) {
        for (const part of m.coordinator.split(',').map((s) => s.trim()).filter(Boolean)) {
          const key = `${m.department.toLowerCase()}::${part.toLowerCase()}`;
          if (!coordMap.has(key)) coordMap.set(key, { name: part, department: m.department });
        }
      }
    }

    const filtered = approved.filter((m) => {
      if (deptFilter && m.department.toLowerCase() !== deptFilter) return false;
      if (roleFilter && m.role !== roleFilter) return false;
      if (coordFilter) {
        const parts = m.coordinator.split(',').map((s) => s.trim().toLowerCase());
        if (!parts.includes(coordFilter) && !m.coordinator.toLowerCase().includes(coordFilter)) return false;
      }
      if (q) {
        const haystack = [
          m.employeeId,
          m.displayName,
          m.mobileNumber,
          m.email,
          m.department,
          m.role,
          m.coordinator,
          m.officialEmail,
          m.personalEmail,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    res.json({
      members: filtered,
      departments: Array.from(departmentsSet).sort(),
      coordinators: Array.from(coordMap.values()).sort(
        (a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name),
      ),
      roles: USER_ROLES,
    });
  } catch (error) {
    console.error('Staff directory error:', error);
    res.status(500).json({ error: 'Failed to load staff directory' });
  }
});

// Check a single date's holiday info (convenience endpoint)
app.get('/api/holiday-check', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const date = typeof req.query.date === 'string' ? req.query.date : dayjs().format('YYYY-MM-DD');
    if (!isValidDateStr(date)) {
      res.status(400).json({ error: 'Invalid date' });
      return;
    }
    const user = await resolveUser(req);
    const { settings, holidayMap } = await loadSettingsAndHolidayMap(user.id);
    res.json(checkDayHoliday(date, settings, holidayMap));
  } catch (error) {
    res.status(500).json({ error: 'Failed to evaluate holiday status' });
  }
});

// Mount Master Upgrade routes (Institutions, Sub Masters, Geofence Events, Permissions, Two-Level Leave Workflow, Visibility, Notifications, Audit Logs)
registerUpgradeRoutes(app, (req, res, next) => {
  requireAuth(req as AuthRequest, res, async () => {
    try {
      (req as Request & { dbUser?: typeof users.$inferSelect }).dbUser = await resolveUser(
        req as AuthRequest,
      );
      next();
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to resolve authenticated user.' });
    }
  });
});

// Start Vite dev middleware or serve static production build
async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const enableHmr = process.env.DISABLE_HMR === 'false';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr,
        ws: enableHmr ? undefined : false,
        watch: enableHmr ? {} : null,
      },
      appType: 'spa',
    });
    if (!enableHmr) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result?.code) {
            next();
            return;
          }
          const patched = result.code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              'void 0;',
            )
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return;',
            )
            .replace(
              'else throw new SendBeforeConnectError("invoke was called before connect");',
              'else return;',
            );
          res.type('application/javascript').send(patched);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SV AttendEase server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
