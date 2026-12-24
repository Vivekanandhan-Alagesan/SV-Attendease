import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Eye, Plus, Shield, UserCheck } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type {
  AuditLogDTO,
  CoordinatorVisibilityRuleDTO,
  DesignationVisibilityRuleDTO,
  InstitutionDTO,
  SubMasterAssignmentDTO,
} from '../shared/types.ts';
import {
  canManageInstitutions,
  canManageVisibility,
  type UserRole,
} from '../shared/rbac.ts';
import { getIstDateTimeLabel } from '../shared/ist.ts';
import { Button, Card, Input, SectionHeader, Select } from './ui/Primitives.tsx';

export function AdminPlatformModule({
  mode,
  role,
  onToast,
}: {
  mode: 'institutions' | 'audit';
  role: UserRole;
  onToast?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [subTab, setSubTab] = useState<'institutions' | 'submasters' | 'visibility'>('institutions');
  const [institutions, setInstitutions] = useState<InstitutionDTO[]>([]);
  const [assignments, setAssignments] = useState<SubMasterAssignmentDTO[]>([]);
  const [eligibleUsers, setEligibleUsers] = useState<
    Array<{ id: number; displayName: string; email: string; employeeId: string; role: string }>
  >([]);
  const [coordRules, setCoordRules] = useState<CoordinatorVisibilityRuleDTO[]>([]);
  const [desigRules, setDesigRules] = useState<DesignationVisibilityRuleDTO[]>([]);
  const [logs, setLogs] = useState<AuditLogDTO[]>([]);
  const [entityFilter, setEntityFilter] = useState('');

  // Create institution form
  const [instName, setInstName] = useState('');
  const [instCode, setInstCode] = useState('');
  const [campusName, setCampusName] = useState('Main Campus');
  // Assign sub master form
  const [selInstId, setSelInstId] = useState('');
  const [selUserId, setSelUserId] = useState('');
  const [replaceExisting, setReplaceExisting] = useState(false);

  const isMaster = canManageInstitutions(role);
  const canVis = canManageVisibility(role);

  const loadInstitutions = useCallback(async () => {
    const res = await apiFetch<{ institutions: InstitutionDTO[] }>('/api/institutions');
    setInstitutions(res.institutions);
    if (!selInstId && res.institutions[0]) {
      setSelInstId(String(res.institutions[0].id));
    }
  }, [selInstId]);

  const loadSubMasters = useCallback(async () => {
    if (!isMaster) return;
    const res = await apiFetch<{
      assignments: SubMasterAssignmentDTO[];
      eligibleUsers: Array<{ id: number; displayName: string; email: string; employeeId: string; role: string }>;
    }>('/api/sub-masters');
    setAssignments(res.assignments);
    setEligibleUsers(res.eligibleUsers);
  }, [isMaster]);

  const loadVisibility = useCallback(async () => {
    if (!canVis) return;
    const res = await apiFetch<{
      coordinatorRules: CoordinatorVisibilityRuleDTO[];
      designationRules: DesignationVisibilityRuleDTO[];
    }>('/api/visibility/matrix');
    setCoordRules(res.coordinatorRules);
    setDesigRules(res.designationRules);
  }, [canVis]);

  const loadAudit = useCallback(async () => {
    const qs = entityFilter ? `?entityType=${encodeURIComponent(entityFilter)}` : '';
    const res = await apiFetch<{ logs: AuditLogDTO[] }>(`/api/audit-logs${qs}`);
    setLogs(res.logs);
  }, [entityFilter]);

  useEffect(() => {
    if (mode === 'audit') {
      loadAudit().catch((e) => onToast?.(e.message, 'error'));
      return;
    }
    loadInstitutions().catch((e) => onToast?.(e.message, 'error'));
    if (isMaster) loadSubMasters().catch(() => {});
    if (canVis) loadVisibility().catch(() => {});
  }, [mode, isMaster, canVis, loadAudit, loadInstitutions, loadSubMasters, loadVisibility, onToast]);

  const handleCreateInstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/institutions', {
        method: 'POST',
        body: JSON.stringify({ name: instName.trim(), code: instCode.trim(), campusName: campusName.trim() }),
      });
      setInstName('');
      setInstCode('');
      onToast?.('Institution created.', 'success');
      await loadInstitutions();
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    }
  };

  const handleAssignSubMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selInstId || !selUserId) return;
    try {
      await apiFetch('/api/sub-masters', {
        method: 'POST',
        body: JSON.stringify({
          institutionId: Number(selInstId),
          userId: Number(selUserId),
          replaceExisting,
        }),
      });
      onToast?.('Sub Master assigned successfully.', 'success');
      await Promise.all([loadInstitutions(), loadSubMasters()]);
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    }
  };

  const handleToggleCoordVis = async (rule: CoordinatorVisibilityRuleDTO) => {
    try {
      await apiFetch('/api/visibility/coordinators', {
        method: 'PUT',
        body: JSON.stringify({
          coordinatorId: rule.coordinatorId,
          departmentName: rule.departmentName,
          isVisible: !rule.isVisible,
        }),
      });
      setCoordRules((prev) =>
        prev.map((r) =>
          r.coordinatorId === rule.coordinatorId && r.departmentName === rule.departmentName
            ? { ...r, isVisible: !r.isVisible }
            : r,
        ),
      );
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    }
  };

  const handleToggleDesigVis = async (rule: DesignationVisibilityRuleDTO) => {
    try {
      await apiFetch('/api/visibility/designations', {
        method: 'PUT',
        body: JSON.stringify({
          designationId: rule.designationId,
          departmentName: rule.departmentName,
          isVisible: !rule.isVisible,
        }),
      });
      setDesigRules((prev) =>
        prev.map((r) =>
          r.designationId === rule.designationId && r.departmentName === rule.departmentName
            ? { ...r, isVisible: !r.isVisible }
            : r,
        ),
      );
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    }
  };

  if (mode === 'audit') {
    return (
      <Card className="p-4 sm:p-5 space-y-4">
        <SectionHeader
          title="Immutable Audit Logs"
          description="Chronological record of attendance, permission, leave, geofence, coordinator, visibility, institution, and Sub Master actions scoped to your role."
          actions={
            <Select value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)} className="w-44">
              <option value="">All Events</option>
              <option value="LEAVE">Leave</option>
              <option value="PERMISSION">Permission</option>
              <option value="GEOFENCE">Geofence</option>
              <option value="ATTENDANCE">Attendance</option>
              <option value="INSTITUTION">Institution</option>
              <option value="SUB_MASTER">Sub Master</option>
              <option value="VISIBILITY">Visibility</option>
              <option value="SETTINGS">Settings / Profile</option>
            </Select>
          }
        />

        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/60">
              <tr>
                <th className="px-3 py-2 font-medium">Timestamp (IST)</th>
                <th className="px-3 py-2 font-medium">Actor / Role</th>
                <th className="px-3 py-2 font-medium">Entity / Action</th>
                <th className="px-3 py-2 font-medium">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                    No audit records found.
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">{getIstDateTimeLabel(l.createdAt)}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{l.actorName || 'System'}</div>
                      <div className="text-[11px] text-slate-400">
                        {(l.actorRole || 'user').toUpperCase()}
                        {l.department ? ` · ${l.department}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2 font-semibold">
                      {l.entityType} · {l.action}
                    </td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                      {l.summary}
                      {l.remarks && <div className="text-[11px] text-slate-400">Note: {l.remarks}</div>}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={subTab === 'institutions' ? 'primary' : 'outline'} onClick={() => setSubTab('institutions')}>
          <Building2 className="mr-1.5 h-4 w-4" /> Institutions
        </Button>
        {isMaster && (
          <Button size="sm" variant={subTab === 'submasters' ? 'primary' : 'outline'} onClick={() => setSubTab('submasters')}>
            <UserCheck className="mr-1.5 h-4 w-4" /> Sub Masters
          </Button>
        )}
        {canVis && (
          <Button size="sm" variant={subTab === 'visibility' ? 'primary' : 'outline'} onClick={() => setSubTab('visibility')}>
            <Eye className="mr-1.5 h-4 w-4" /> Visibility Settings
          </Button>
        )}
      </div>

      {subTab === 'institutions' && (
        <div className="space-y-4">
          {isMaster && (
            <Card className="p-4 sm:p-5 space-y-3">
              <SectionHeader title="Add Institution" description="Only Master can create, edit, or deactivate institutions." />
              <form onSubmit={handleCreateInstitution} className="grid gap-3 sm:grid-cols-4">
                <Input value={instName} onChange={(e) => setInstName(e.target.value)} placeholder="Institution name" required className="sm:col-span-2" />
                <Input value={instCode} onChange={(e) => setInstCode(e.target.value)} placeholder="Code (e.g. VTMT2)" required />
                <Button type="submit">
                  <Plus className="mr-1.5 h-4 w-4" /> Create
                </Button>
              </form>
            </Card>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            {institutions.map((inst) => (
              <Card key={inst.id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm text-slate-800 dark:text-slate-100">{inst.name}</div>
                    <div className="text-xs text-slate-500">
                      Code: {inst.code} · {inst.campusName} · TZ: {inst.timezone}
                    </div>
                  </div>
                  <span className={`text-[11px] font-semibold ${inst.isActive ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {inst.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Members: <strong>{inst.memberCount ?? 0}</strong> · Geofence:{' '}
                  <strong>{inst.geofenceEnabled ? `${inst.geofenceRadiusMeters}m` : 'Off'}</strong>
                </div>
                <div className="text-xs text-slate-500">
                  Active Sub Master:{' '}
                  <strong>
                    {inst.activeSubMaster ? `${inst.activeSubMaster.displayName} (${inst.activeSubMaster.email})` : 'Unassigned'}
                  </strong>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {subTab === 'submasters' && isMaster && (
        <Card className="p-4 sm:p-5 space-y-4">
          <SectionHeader
            title="Sub Master Assignment (Strict 1 Active Per Institution)"
            description="Enforced in PostgreSQL with a partial unique index. Assigning a replacement automatically deactivates the previous Sub Master."
          />
          <form onSubmit={handleAssignSubMaster} className="grid gap-3 sm:grid-cols-4 items-end">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Institution</label>
              <Select value={selInstId} onChange={(e) => setSelInstId(e.target.value)}>
                {institutions.map((i) => (
                  <option key={i.id} value={i.id}>{i.code} — {i.name}</option>
                ))}
              </Select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-600">Staff Member</label>
              <Select value={selUserId} onChange={(e) => setSelUserId(e.target.value)}>
                <option value="">Select user…</option>
                {eligibleUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName || u.email} ({u.role}) — {u.email}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" disabled={!selInstId || !selUserId}>
              <Shield className="mr-1.5 h-4 w-4" /> Assign Sub Master
            </Button>
          </form>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
              className="rounded border-slate-300"
            />
            Replace existing active Sub Master if one is already assigned to this institution
          </label>

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/60">
                <tr>
                  <th className="px-3 py-2">Institution</th>
                  <th className="px-3 py-2">Sub Master</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Assigned</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {assignments.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-5 text-center text-slate-500">
                      No Sub Master assignments yet.
                    </td>
                  </tr>
                ) : (
                  assignments.map((a) => (
                    <tr key={a.id}>
                      <td className="px-3 py-2 font-medium">{a.institutionName}</td>
                      <td className="px-3 py-2">{a.displayName} ({a.email})</td>
                      <td className="px-3 py-2 font-semibold">{a.isActive ? 'Active' : 'Deactivated'}</td>
                      <td className="px-3 py-2 tabular-nums">{getIstDateTimeLabel(a.assignedAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {subTab === 'visibility' && canVis && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-4 space-y-3">
            <SectionHeader title="Coordinator Visibility per Department" description="Toggle which coordinators are visible to each department's HoD." />
            {coordRules.length === 0 ? (
              <p className="text-xs text-slate-500">Add coordinators first to manage department visibility.</p>
            ) : (
              <div className="max-h-96 space-y-1.5 overflow-y-auto">
                {coordRules.map((r) => (
                  <label
                    key={`${r.coordinatorId}-${r.departmentName}`}
                    className="flex cursor-pointer items-center justify-between rounded border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                  >
                    <span>
                      <strong>{r.coordinatorName}</strong> → {r.departmentName}
                      {r.scope === 'office_only' && ' (Office Only)'}
                    </span>
                    <input
                      type="checkbox"
                      checked={r.isVisible}
                      onChange={() => handleToggleCoordVis(r)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                  </label>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-4 space-y-3">
            <SectionHeader title="Designation Visibility per Department" description="Toggle which designations are visible to each department's HoD." />
            {desigRules.length === 0 ? (
              <p className="text-xs text-slate-500">No designations configured yet.</p>
            ) : (
              <div className="max-h-96 space-y-1.5 overflow-y-auto">
                {desigRules.map((r) => (
                  <label
                    key={`${r.designationId}-${r.departmentName}`}
                    className="flex cursor-pointer items-center justify-between rounded border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                  >
                    <span>
                      <strong>{r.designationName}</strong> → {r.departmentName}
                    </span>
                    <input
                      type="checkbox"
                      checked={r.isVisible}
                      onChange={() => handleToggleDesigVis(r)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                  </label>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
