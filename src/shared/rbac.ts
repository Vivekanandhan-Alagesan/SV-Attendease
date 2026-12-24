export type UserRole = 'master' | 'admin' | 'hod' | 'office_staff' | 'employee';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export const USER_ROLES: UserRole[] = ['master', 'admin', 'hod', 'office_staff', 'employee'];

export const ROLE_RANK: Record<UserRole, number> = {
  employee: 1,
  office_staff: 2,
  hod: 3,
  admin: 4,
  master: 5,
};

export const ROLE_LABELS: Record<UserRole, string> = {
  master: 'Master',
  admin: 'Admin',
  hod: 'HoD',
  office_staff: 'Office Staff',
  employee: 'Employee',
};

export const PRIMARY_OWNER_EMAIL = 'vivekanandhanimportant@gmail.com';

export function isPrimaryOwnerEmail(email: string | null | undefined): boolean {
  return (email || '').trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
}

export function normalizeRole(raw: string | null | undefined): UserRole {
  if (!raw) return 'employee';
  const v = raw.trim().toLowerCase();
  if (v === 'master' || v === 'owner') return 'master';
  if (v === 'admin') return 'admin';
  if (v === 'hod') return 'hod';
  if (v === 'office_staff' || v === 'office') return 'office_staff';
  return 'employee';
}

export function normalizeApprovalStatus(raw: string | null | undefined): ApprovalStatus {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'approved') return 'approved';
  if (v === 'rejected') return 'rejected';
  return 'pending';
}

export function canViewTeamDashboard(role: UserRole): boolean {
  return role === 'master' || role === 'admin' || role === 'hod' || role === 'office_staff';
}

export function canViewAllDepartments(role: UserRole): boolean {
  return role === 'master' || role === 'admin' || role === 'office_staff';
}

export function canManageCatalogs(role: UserRole): boolean {
  return role === 'master';
}

export function canManageInstitutionName(role: UserRole): boolean {
  return role === 'master';
}

export function canManageCoordinators(role: UserRole): boolean {
  return role === 'master' || role === 'admin' || role === 'hod';
}

export function canManageCoordinatorForDepartment(
  actor: { role: UserRole; department: string },
  department: string,
): boolean {
  if (actor.role === 'master' || actor.role === 'admin') return true;
  if (actor.role === 'hod') {
    return department.trim().toLowerCase() === actor.department.trim().toLowerCase();
  }
  return false;
}

export function canManageGeofence(role: UserRole): boolean {
  return role === 'master';
}

export function canViewPendingApprovals(role: UserRole): boolean {
  return role === 'master' || role === 'admin' || role === 'hod';
}

/**
 * Returns the roles that `actorRole` is allowed to assign to another account.
 * - Master: master, admin, hod, office_staff, employee (only Master can assign master or admin)
 * - Admin: hod, office_staff, employee (MUST NOT assign admin or master)
 * - HoD: employee only (when approving pending members in own department)
 */
export function getAssignableRoles(actorRole: UserRole): UserRole[] {
  if (actorRole === 'master') return ['master', 'admin', 'hod', 'office_staff', 'employee'];
  if (actorRole === 'admin') return ['hod', 'office_staff', 'employee'];
  return [];
}

export function getApprovalAssignableRoles(actorRole: UserRole): UserRole[] {
  if (actorRole === 'master') return ['master', 'admin', 'hod', 'office_staff', 'employee'];
  if (actorRole === 'admin') return ['hod', 'office_staff', 'employee'];
  if (actorRole === 'hod') return ['employee'];
  return [];
}

export function canEditMemberProfile(
  actor: { role: UserRole; department: string },
  target: { role: UserRole; department: string },
): boolean {
  if (actor.role === 'master') return true;
  if (actor.role === 'admin') {
    return ROLE_RANK[target.role] < ROLE_RANK.admin;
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
  actor: { role: UserRole; department: string },
  target: { role: UserRole; department: string },
): boolean {
  if (actor.role === 'master') return true;
  if (actor.role === 'admin') {
    return ROLE_RANK[target.role] < ROLE_RANK.admin;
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
  return actorRole === 'master' || actorRole === 'admin';
}

export function canChangeMemberRole(
  actorRole: UserRole,
  targetRole: UserRole,
  nextRole: UserRole,
): boolean {
  if (actorRole === 'master') {
    return getAssignableRoles('master').includes(nextRole);
  }
  if (actorRole === 'admin') {
    return (
      ROLE_RANK[targetRole] < ROLE_RANK.admin &&
      getAssignableRoles('admin').includes(nextRole)
    );
  }
  return false;
}

export function canApprovePendingMember(
  actor: { role: UserRole; department: string },
  targetDepartment: string,
): boolean {
  if (actor.role === 'master' || actor.role === 'admin') return true;
  if (actor.role === 'hod') {
    return targetDepartment.trim().toLowerCase() === actor.department.trim().toLowerCase();
  }
  return false;
}

export function getRoleBadgeClass(role: UserRole): string {
  switch (role) {
    case 'master':
      return 'text-violet-700 dark:text-violet-400';
    case 'admin':
      return 'text-blue-700 dark:text-blue-400';
    case 'hod':
      return 'text-teal-700 dark:text-teal-400';
    case 'office_staff':
      return 'text-amber-700 dark:text-amber-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}
