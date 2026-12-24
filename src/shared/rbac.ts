export type UserRole =
  | 'master'
  | 'sub_master'
  | 'admin'
  | 'principal'
  | 'hr'
  | 'hod'
  | 'office_staff'
  | 'employee';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export const USER_ROLES: UserRole[] = [
  'master',
  'sub_master',
  'admin',
  'principal',
  'hr',
  'hod',
  'office_staff',
  'employee',
];

/**
 * Authoritative hierarchy:
 * Master (7) > Sub Master (6) > Admin (5) > Principal (4) > HR (3) > HoD (2) > Office Staff (1.5) > Staff/Employee (1)
 */
export const ROLE_RANK: Record<UserRole, number> = {
  employee: 1,
  office_staff: 1,
  hod: 2,
  hr: 3,
  principal: 4,
  admin: 5,
  sub_master: 6,
  master: 7,
};

export const ROLE_LABELS: Record<UserRole, string> = {
  master: 'Master',
  sub_master: 'Sub Master',
  admin: 'Admin',
  principal: 'Principal',
  hr: 'HR',
  hod: 'HoD',
  office_staff: 'Office Staff',
  employee: 'Staff / Employee',
};

export const PRIMARY_OWNER_EMAIL = 'vivekanandhanimportant@gmail.com';

export function isPrimaryOwnerEmail(email: string | null | undefined): boolean {
  return (email || '').trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
}

export function normalizeRole(raw: string | null | undefined): UserRole {
  if (!raw) return 'employee';
  const v = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (v === 'master' || v === 'owner' || v === 'super_admin') return 'master';
  if (v === 'sub_master' || v === 'submaster') return 'sub_master';
  if (v === 'admin' || v === 'administrator') return 'admin';
  if (v === 'principal') return 'principal';
  if (v === 'hr' || v === 'human_resources') return 'hr';
  if (v === 'hod' || v === 'head_of_department') return 'hod';
  if (v === 'office_staff' || v === 'office') return 'office_staff';
  return 'employee';
}

export function normalizeApprovalStatus(raw: string | null | undefined): ApprovalStatus {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'approved') return 'approved';
  if (v === 'rejected') return 'rejected';
  return 'pending';
}

export function isMaster(role: UserRole): boolean {
  return role === 'master';
}

export function canAccessAllInstitutions(role: UserRole): boolean {
  return role === 'master';
}

export function canAccessInstitution(
  actor: { role: UserRole; institutionId?: number | null },
  targetInstitutionId: number | null | undefined,
): boolean {
  if (actor.role === 'master') return true;
  if (!actor.institutionId || !targetInstitutionId) return true;
  return actor.institutionId === targetInstitutionId;
}

export function canManageInstitutions(role: UserRole): boolean {
  return role === 'master';
}

export function canManageSubMasters(role: UserRole): boolean {
  return role === 'master';
}

export function canViewTeamDashboard(role: UserRole): boolean {
  return (
    role === 'master' ||
    role === 'sub_master' ||
    role === 'admin' ||
    role === 'principal' ||
    role === 'hr' ||
    role === 'hod' ||
    role === 'office_staff'
  );
}

export function canViewAllDepartments(role: UserRole): boolean {
  return (
    role === 'master' ||
    role === 'sub_master' ||
    role === 'admin' ||
    role === 'principal' ||
    role === 'hr' ||
    role === 'office_staff'
  );
}

export function canManageCatalogs(role: UserRole): boolean {
  return role === 'master';
}

export function canManageInstitutionName(role: UserRole): boolean {
  return role === 'master';
}

export function canManageVisibility(role: UserRole): boolean {
  return role === 'master' || role === 'sub_master' || role === 'admin';
}

export function canManageCoordinators(role: UserRole): boolean {
  return (
    role === 'master' ||
    role === 'sub_master' ||
    role === 'admin' ||
    role === 'hr' ||
    role === 'hod'
  );
}

export function canCreateInstitutionWideCoordinator(role: UserRole): boolean {
  return role === 'master' || role === 'sub_master' || role === 'admin';
}

export function canCreateOfficeOnlyCoordinator(role: UserRole): boolean {
  return role === 'hr';
}

export function canManageCoordinatorForDepartment(
  actor: { role: UserRole; department: string },
  department: string,
): boolean {
  const deptNorm = department.trim().toLowerCase();
  if (actor.role === 'master' || actor.role === 'sub_master' || actor.role === 'admin') {
    return true;
  }
  if (actor.role === 'hr') {
    return deptNorm === 'office';
  }
  if (actor.role === 'hod') {
    return deptNorm === actor.department.trim().toLowerCase();
  }
  return false;
}

export function canManageGeofence(role: UserRole): boolean {
  return role === 'master' || role === 'sub_master';
}

export function canViewPendingApprovals(role: UserRole): boolean {
  return (
    role === 'master' ||
    role === 'sub_master' ||
    role === 'admin' ||
    role === 'hr' ||
    role === 'hod'
  );
}

export function canApprovePermissions(role: UserRole): boolean {
  return role === 'hod' || role === 'master' || role === 'sub_master' || role === 'admin';
}

export function canApproveLeaveAsHoD(role: UserRole): boolean {
  return role === 'hod';
}

export function canApproveLeaveAsPrincipal(role: UserRole): boolean {
  return role === 'principal';
}

export function canRevokeLeave(role: UserRole): boolean {
  return role === 'principal';
}

export function canViewLeaveApprovalsQueue(role: UserRole): boolean {
  return (
    role === 'hod' ||
    role === 'principal' ||
    role === 'admin' ||
    role === 'hr' ||
    role === 'sub_master' ||
    role === 'master'
  );
}

export function canViewAuditLogs(role: UserRole): boolean {
  return (
    role === 'master' ||
    role === 'sub_master' ||
    role === 'admin' ||
    role === 'principal' ||
    role === 'hr' ||
    role === 'hod'
  );
}

/**
 * Returns the roles that `actorRole` is allowed to assign to another account.
 * - Master: all roles except assigning another master without explicit check (Master only can assign master/sub_master/admin)
 * - Sub Master: admin, principal, hr, hod, office_staff, employee (cannot create/modify Master or Sub Master)
 * - Admin: principal, hr, hod, office_staff, employee (cannot assign master, sub_master, or admin)
 * - HR: hod, office_staff, employee (cannot create/modify master, sub_master, admin, or principal)
 */
export function getAssignableRoles(actorRole: UserRole): UserRole[] {
  if (actorRole === 'master') {
    return ['master', 'sub_master', 'admin', 'principal', 'hr', 'hod', 'office_staff', 'employee'];
  }
  if (actorRole === 'sub_master') {
    return ['admin', 'principal', 'hr', 'hod', 'office_staff', 'employee'];
  }
  if (actorRole === 'admin') {
    return ['principal', 'hr', 'hod', 'office_staff', 'employee'];
  }
  if (actorRole === 'hr') {
    return ['hod', 'office_staff', 'employee'];
  }
  return [];
}

export function getApprovalAssignableRoles(actorRole: UserRole): UserRole[] {
  if (actorRole === 'hod') return ['employee'];
  return getAssignableRoles(actorRole);
}

export function canEditMemberProfile(
  actor: { role: UserRole; department: string; institutionId?: number | null },
  target: { role: UserRole; department: string; institutionId?: number | null },
): boolean {
  if (!canAccessInstitution(actor, target.institutionId)) return false;
  if (actor.role === 'master') return true;
  if (actor.role === 'sub_master') {
    return target.role !== 'master' && target.role !== 'sub_master';
  }
  if (actor.role === 'admin') {
    return ROLE_RANK[target.role] < ROLE_RANK.admin;
  }
  if (actor.role === 'hr') {
    return target.role !== 'master' && target.role !== 'sub_master' && ROLE_RANK[target.role] < ROLE_RANK.hr;
  }
  if (actor.role === 'hod') {
    return (
      target.department.trim().toLowerCase() === actor.department.trim().toLowerCase() &&
      ROLE_RANK[target.role] < ROLE_RANK.hod
    );
  }
  return false;
}

export function canCorrectMemberAttendance(
  actor: { role: UserRole; department: string; institutionId?: number | null },
  target: { role: UserRole; department: string; institutionId?: number | null },
): boolean {
  if (!canAccessInstitution(actor, target.institutionId)) return false;
  if (actor.role === 'master') return true;
  if (actor.role === 'sub_master') {
    return target.role !== 'master' && target.role !== 'sub_master';
  }
  if (actor.role === 'admin') {
    return ROLE_RANK[target.role] < ROLE_RANK.admin;
  }
  if (actor.role === 'hr') {
    return target.role !== 'master' && target.role !== 'sub_master' && ROLE_RANK[target.role] < ROLE_RANK.hr;
  }
  if (actor.role === 'hod') {
    return (
      target.department.trim().toLowerCase() === actor.department.trim().toLowerCase() &&
      ROLE_RANK[target.role] < ROLE_RANK.admin
    );
  }
  return false;
}

export function canChangeMemberDepartment(actorRole: UserRole): boolean {
  return actorRole === 'master' || actorRole === 'sub_master' || actorRole === 'admin' || actorRole === 'hr';
}

export function canChangeMemberRole(
  actorRole: UserRole,
  targetRole: UserRole,
  nextRole: UserRole,
): boolean {
  if (actorRole === 'master') {
    return getAssignableRoles('master').includes(nextRole);
  }
  if (actorRole === 'sub_master') {
    return (
      targetRole !== 'master' &&
      targetRole !== 'sub_master' &&
      getAssignableRoles('sub_master').includes(nextRole)
    );
  }
  if (actorRole === 'admin') {
    return (
      ROLE_RANK[targetRole] < ROLE_RANK.admin &&
      getAssignableRoles('admin').includes(nextRole)
    );
  }
  if (actorRole === 'hr') {
    return (
      targetRole !== 'master' &&
      targetRole !== 'sub_master' &&
      ROLE_RANK[targetRole] < ROLE_RANK.hr &&
      getAssignableRoles('hr').includes(nextRole)
    );
  }
  return false;
}

export function canApprovePendingMember(
  actor: { role: UserRole; department: string; institutionId?: number | null },
  targetDepartment: string,
  targetInstitutionId?: number | null,
): boolean {
  if (!canAccessInstitution(actor, targetInstitutionId)) return false;
  if (
    actor.role === 'master' ||
    actor.role === 'sub_master' ||
    actor.role === 'admin' ||
    actor.role === 'hr'
  ) {
    return true;
  }
  if (actor.role === 'hod') {
    return targetDepartment.trim().toLowerCase() === actor.department.trim().toLowerCase();
  }
  return false;
}

export function getRoleBadgeClass(role: UserRole): string {
  switch (role) {
    case 'master':
      return 'text-violet-700 dark:text-violet-400';
    case 'sub_master':
      return 'text-indigo-700 dark:text-indigo-400';
    case 'admin':
      return 'text-blue-700 dark:text-blue-400';
    case 'principal':
      return 'text-rose-700 dark:text-rose-400';
    case 'hr':
      return 'text-cyan-700 dark:text-cyan-400';
    case 'hod':
      return 'text-teal-700 dark:text-teal-400';
    case 'office_staff':
      return 'text-amber-700 dark:text-amber-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}
