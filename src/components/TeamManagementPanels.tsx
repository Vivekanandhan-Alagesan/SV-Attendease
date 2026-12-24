import React, { useEffect, useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { authFetch } from '../lib/firebase';
import {
  ROLE_LABELS,
  canChangeMemberDepartment,
  canChangeMemberRole,
  canCorrectMemberAttendance,
  canEditMemberProfile,
  canManageCatalogs,
  canManageCoordinatorForDepartment,
  getApprovalAssignableRoles,
  getAssignableRoles,
  isPrimaryOwnerEmail,
  type UserRole,
} from '../shared/rbac';
import {
  OFFICIAL_EMAIL_DOMAIN,
  extractOfficialEmailPrefix,
  formatOfficialEmail,
} from '../shared/contact';
import type {
  CoordinatorCatalogItemDTO,
  OrgCatalogItemDTO,
  PendingUserDTO,
  TeamMemberDetailPayload,
  TeamMemberRowDTO,
} from '../shared/types';
import { Button, EmptyState, Field, Input, Panel, Select } from './ui/Primitives';
import { ManagedSelectField } from './ManagedSelectField';
import { CoordinatorMultiSelect } from './CoordinatorMultiSelect';

export function PendingApprovalsPanel({
  pendingUsers,
  viewerRole,
  viewerDepartment,
  departmentCatalog,
  designationCatalog,
  coordinatorCatalog,
  onProcessed,
}: {
  pendingUsers: PendingUserDTO[];
  viewerRole: UserRole;
  viewerDepartment: string;
  departmentCatalog: OrgCatalogItemDTO[];
  designationCatalog: OrgCatalogItemDTO[];
  coordinatorCatalog: CoordinatorCatalogItemDTO[];
  onProcessed: () => Promise<void>;
}) {
  const allowedRoles = getApprovalAssignableRoles(viewerRole);
  const canPickDept = canChangeMemberDepartment(viewerRole);
  const [drafts, setDrafts] = useState<
    Record<
      number,
      {
        role: UserRole;
        department: string;
        designation: string;
        coordinator: string;
        employeeId: string;
        displayName: string;
        mobileNumber: string;
        officialEmail: string;
        personalEmail: string;
      }
    >
  >({});
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    setDrafts((prev) => {
      const next: typeof prev = {};
      for (const u of pendingUsers) {
        next[u.id] = prev[u.id] || {
          role: allowedRoles[0] || 'employee',
          department: u.department || viewerDepartment || '',
          designation: u.designation || '',
          coordinator: u.coordinator || '',
          employeeId: u.employeeId,
          displayName: u.displayName,
          mobileNumber: u.mobileNumber || '',
          officialEmail: u.officialEmail || '',
          personalEmail: u.personalEmail || '',
        };
      }
      return next;
    });
  }, [pendingUsers, viewerDepartment]);

  const deptOptions = Array.from(
    new Set([
      ...departmentCatalog.map((d) => d.name),
      ...pendingUsers.map((u) => u.department),
      viewerDepartment,
    ].filter(Boolean)),
  ).sort();

  const desigOptions = Array.from(
    new Set([
      ...designationCatalog.map((d) => d.name),
      ...pendingUsers.map((u) => u.designation),
    ].filter(Boolean)),
  ).sort();

  const handleAction = async (userId: number, action: 'approve' | 'reject') => {
    const d = drafts[userId];
    if (action === 'approve') {
      if (!d?.displayName?.trim() || !d?.employeeId?.trim() || !d?.department?.trim() || !d?.designation?.trim()) {
        toast.error('Name, Employee No., Department, and Designation are required to approve.');
        return;
      }
    }
    setBusyId(userId);
    try {
      const res = await authFetch(`/api/team/approvals/${userId}`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          ...(d
            ? {
                role: action === 'approve' ? d.role : undefined,
                department: canPickDept ? d.department : undefined,
                designation: d.designation,
                coordinator: d.coordinator,
                employeeId: d.employeeId,
                displayName: d.displayName,
                mobileNumber: d.mobileNumber,
                officialEmail: d.officialEmail,
                personalEmail: d.personalEmail,
              }
            : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || `Failed to ${action} account`);
        return;
      }
      toast.success(action === 'approve' ? 'Account approved and access granted.' : 'Account access request declined.');
      await onProcessed();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Panel className="overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
        <h3 className="text-sm font-semibold">Pending Login Approvals</h3>
        <span className="text-[11px] text-slate-500">
          {canPickDept ? 'All departments' : `Department: ${viewerDepartment}`}
        </span>
      </div>
      {pendingUsers.length === 0 ? (
        <EmptyState
          title="No pending login requests"
          description="New email logins requiring approval from an HoD, Admin, or Master will appear here."
        />
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {pendingUsers.map((u) => {
            const draft = drafts[u.id] || {
              role: 'employee' as UserRole,
              department: u.department,
              designation: u.designation,
              coordinator: u.coordinator || '',
              employeeId: u.employeeId,
              displayName: u.displayName,
              mobileNumber: u.mobileNumber || '',
              officialEmail: u.officialEmail || '',
              personalEmail: u.personalEmail || '',
            };
            const isBusy = busyId === u.id;
            const deptCoords = coordinatorCatalog.filter(
              (c) => c.department.trim().toLowerCase() === (draft.department || '').trim().toLowerCase(),
            );
            const coordOptions = Array.from(
              new Set([...deptCoords.map((c) => c.name), ...(draft.coordinator ? [draft.coordinator] : [])]),
            ).sort();
            return (
              <div key={u.id} className="p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {u.displayName || 'Unnamed Applicant'}{' '}
                      <span className="font-normal text-slate-500">({u.email})</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {u.profileSubmitted
                        ? `Verified & Locked · Dept: ${u.department} · Designation: ${u.designation} · ID: ${u.employeeId}`
                        : 'Waiting for user to fill and verify their profile details'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isBusy}
                      className="flex-1 sm:flex-initial"
                      onClick={() => handleAction(u.id, 'approve')}
                    >
                      <Check className="w-3.5 h-3.5" /> Approve
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isBusy}
                      className="flex-1 sm:flex-initial"
                      onClick={() => handleAction(u.id, 'reject')}
                    >
                      <X className="w-3.5 h-3.5" /> Reject
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                  <Field label="Name">
                    <Input
                      value={draft.displayName}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [u.id]: { ...draft, displayName: e.target.value } }))
                      }
                    />
                  </Field>
                  <Field label="Employee No.">
                    <Input
                      value={draft.employeeId}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [u.id]: { ...draft, employeeId: e.target.value } }))
                      }
                    />
                  </Field>
                  <ManagedSelectField
                    label="Department"
                    value={draft.department}
                    options={deptOptions}
                    emptyLabel="Select..."
                    disabled={!canPickDept}
                    canManage={canManageCatalogs(viewerRole)}
                    endpoint="/api/org/departments"
                    catalogItems={departmentCatalog}
                    placeholder="New department name"
                    onChange={(nextDept) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [u.id]: { ...draft, department: nextDept, coordinator: '' },
                      }))
                    }
                    onCatalogChanged={onProcessed}
                  />
                  <ManagedSelectField
                    label="Designation"
                    value={draft.designation}
                    options={desigOptions}
                    emptyLabel="Select..."
                    canManage={canManageCatalogs(viewerRole)}
                    endpoint="/api/org/designations"
                    catalogItems={designationCatalog}
                    placeholder="New designation name"
                    onChange={(nextDesig) =>
                      setDrafts((prev) => ({ ...prev, [u.id]: { ...draft, designation: nextDesig } }))
                    }
                    onCatalogChanged={onProcessed}
                  />
                  <ManagedSelectField
                    label="Co-Ordinator"
                    value={draft.coordinator}
                    options={coordOptions}
                    emptyLabel="Unassigned"
                    canManage={
                      Boolean(draft.department) &&
                      canManageCoordinatorForDepartment(
                        { role: viewerRole, department: viewerDepartment },
                        draft.department,
                      )
                    }
                    endpoint="/api/org/coordinators"
                    catalogItems={deptCoords}
                    extraBody={{ department: draft.department }}
                    placeholder="New co-ordinator name"
                    onChange={(nextCoord) =>
                      setDrafts((prev) => ({ ...prev, [u.id]: { ...draft, coordinator: nextCoord } }))
                    }
                    onCatalogChanged={onProcessed}
                  />
                  <Field label="Assign Role">
                    <Select
                      disabled={allowedRoles.length <= 1}
                      value={draft.role}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [u.id]: { ...draft, role: e.target.value as UserRole },
                        }))
                      }
                    >
                      {allowedRoles.map((r) => (
                        <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <Field label="Mobile No.">
                    <Input
                      type="tel"
                      value={draft.mobileNumber}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [u.id]: { ...draft, mobileNumber: e.target.value } }))
                      }
                      placeholder="e.g. 9876543210"
                    />
                  </Field>
                  <Field label="Official Mail ID">
                    <div className="flex items-stretch rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-blue-500/40 focus-within:border-blue-500">
                      <input
                        type="text"
                        value={extractOfficialEmailPrefix(draft.officialEmail)}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [u.id]: {
                              ...draft,
                              officialEmail: e.target.value.trim() ? formatOfficialEmail(e.target.value) : '',
                            },
                          }))
                        }
                        placeholder="username"
                        className="flex-1 min-w-0 px-2.5 py-2 min-h-[42px] sm:min-h-[36px] text-base sm:text-xs bg-transparent outline-none text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                      />
                      <span className="px-2 py-2 text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-l border-slate-300 dark:border-slate-700 flex items-center whitespace-nowrap">
                        {OFFICIAL_EMAIL_DOMAIN}
                      </span>
                    </div>
                  </Field>
                  <Field label="Personal Mail ID">
                    <Input
                      type="email"
                      value={draft.personalEmail}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [u.id]: { ...draft, personalEmail: e.target.value } }))
                      }
                      placeholder="name@gmail.com"
                    />
                  </Field>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

function CatalogCard({
  title,
  endpoint,
  items,
  placeholder,
  onChanged,
}: {
  title: string;
  endpoint: '/api/org/departments' | '/api/org/designations';
  items: OrgCatalogItemDTO[];
  placeholder: string;
  onChanged: () => Promise<void>;
}) {
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [busy, setBusy] = useState(false);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const res = await authFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ name: newName.trim(), description: newDesc.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || `Could not add ${title.toLowerCase()}`);
        return;
      }
      setNewName('');
      setNewDesc('');
      toast.success(`${title.slice(0, -1)} added.`);
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const handleUpdate = async (id: number) => {
    if (!editName.trim()) return;
    setBusy(true);
    try {
      const res = await authFetch(`${endpoint}/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ name: editName.trim(), description: editDesc.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Could not update item');
        return;
      }
      setEditingId(null);
      toast.success(`${title.slice(0, -1)} updated.`);
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: number, name: string) => {
    setBusy(true);
    try {
      const res = await authFetch(`${endpoint}/${id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || `Cannot delete "${name}"`);
        return;
      }
      toast.success(`Removed "${name}".`);
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-[11px] font-mono text-slate-500">{items.length} total</span>
      </div>

      <form onSubmit={handleAdd} className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row gap-2">
        <Input
          required
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder={placeholder}
          className="flex-1 text-xs"
        />
        <Input
          value={newDesc}
          onChange={(e) => setNewDesc(e.target.value)}
          placeholder="Description (optional)"
          className="flex-1 text-xs"
        />
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          <Plus className="w-3.5 h-3.5" /> Add
        </Button>
      </form>

      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {items.map((item) => {
          const isEditing = editingId === item.id;
          return (
            <div key={item.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              {isEditing ? (
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 flex-1 w-full">
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full sm:w-48 text-base sm:text-xs min-h-[40px] sm:min-h-[32px]"
                  />
                  <Input
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    placeholder="Description"
                    className="w-full sm:flex-1 sm:min-w-[140px] text-base sm:text-xs min-h-[40px] sm:min-h-[32px]"
                  />
                  <div className="flex items-center gap-2">
                    <Button variant="primary" size="sm" disabled={busy} className="flex-1 sm:flex-initial" onClick={() => handleUpdate(item.id)}>
                      Save
                    </Button>
                    <Button variant="secondary" size="sm" className="flex-1 sm:flex-initial" onClick={() => setEditingId(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {item.name}
                      <span className="ml-2 text-[11px] font-mono text-slate-400">
                        {item.memberCount ?? 0} staff
                      </span>
                    </div>
                    {item.description && (
                      <div className="text-[11px] text-slate-500 truncate">{item.description}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingId(item.id);
                        setEditName(item.name);
                        setEditDesc(item.description || '');
                      }}
                    >
                      <Pencil className="w-3.5 h-3.5" /> Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy || (item.memberCount ?? 0) > 0}
                      onClick={() => handleDelete(item.id, item.name)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

export function OrgCatalogsPanel({
  departmentCatalog,
  designationCatalog,
  onChanged,
}: {
  departmentCatalog: OrgCatalogItemDTO[];
  designationCatalog: OrgCatalogItemDTO[];
  onChanged: () => Promise<void>;
}) {
  return (
    <div className="space-y-5">
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Master-only directory management. Renaming a department or designation updates all assigned staff profiles automatically.
      </p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <CatalogCard
          title="Departments"
          endpoint="/api/org/departments"
          items={departmentCatalog}
          placeholder="e.g. Computer Science"
          onChanged={onChanged}
        />
        <CatalogCard
          title="Designations"
          endpoint="/api/org/designations"
          items={designationCatalog}
          placeholder="e.g. Senior Assistant Professor"
          onChanged={onChanged}
        />
      </div>
    </div>
  );
}

export function CoordinatorsCatalogPanel({
  viewerRole,
  viewerDepartment,
  departmentCatalog,
  coordinatorCatalog,
  onChanged,
}: {
  viewerRole: UserRole;
  viewerDepartment: string;
  departmentCatalog: OrgCatalogItemDTO[];
  coordinatorCatalog: CoordinatorCatalogItemDTO[];
  onChanged: () => Promise<void>;
}) {
  const canPickDept = canChangeMemberDepartment(viewerRole);
  const deptOptions = Array.from(
    new Set([...departmentCatalog.map((d) => d.name), viewerDepartment].filter(Boolean)),
  ).sort();

  const [newName, setNewName] = useState('');
  const [newDept, setNewDept] = useState(canPickDept ? (deptOptions[0] || viewerDepartment) : viewerDepartment);
  const [newDesc, setNewDesc] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editDept, setEditDept] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canPickDept) setNewDept(viewerDepartment);
    else if (!newDept && deptOptions.length > 0) setNewDept(deptOptions[0]);
  }, [canPickDept, viewerDepartment, deptOptions.length]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newDept.trim()) return;
    setBusy(true);
    try {
      const res = await authFetch('/api/org/coordinators', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          department: canPickDept ? newDept : viewerDepartment,
          description: newDesc.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Could not add Co-Ordinator');
        return;
      }
      setNewName('');
      setNewDesc('');
      toast.success('Co-Ordinator added.');
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const handleUpdate = async (id: number) => {
    if (!editName.trim()) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/org/coordinators/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editName.trim(),
          ...(canPickDept ? { department: editDept } : {}),
          description: editDesc.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Could not update Co-Ordinator');
        return;
      }
      setEditingId(null);
      toast.success('Co-Ordinator updated.');
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: number, name: string) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/org/coordinators/${id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || `Cannot remove "${name}"`);
        return;
      }
      toast.success(`Removed "${name}".`);
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {canPickDept
          ? 'Manage the Co-Ordinator dropdown options across all departments. Renaming updates all assigned staff automatically.'
          : `Manage Co-Ordinator dropdown options for your department (${viewerDepartment}).`}
      </p>
      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Co-Ordinators</h3>
          <span className="text-[11px] font-mono text-slate-500">{coordinatorCatalog.length} total</span>
        </div>

        <form onSubmit={handleAdd} className="p-4 border-b border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-2">
          <Input
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Dr. K. Ramesh / Year I"
            className="text-xs"
          />
          <Select
            disabled={!canPickDept}
            value={canPickDept ? newDept : viewerDepartment}
            onChange={(e) => setNewDept(e.target.value)}
            className="text-xs"
          >
            {deptOptions.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </Select>
          <Input
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Role / section note (optional)"
            className="text-xs"
          />
          <Button type="submit" variant="primary" size="sm" disabled={busy}>
            <Plus className="w-3.5 h-3.5" /> Add Co-Ordinator
          </Button>
        </form>

        {coordinatorCatalog.length === 0 ? (
          <EmptyState
            title="No Co-Ordinators added yet"
            description="Add Co-Ordinators above so HoDs, Admin, and Master can assign them from the staff profile dropdown."
          />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {coordinatorCatalog.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <div key={item.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  {isEditing ? (
                    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 flex-1 w-full">
                      <Input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-full sm:w-48 text-base sm:text-xs min-h-[40px] sm:min-h-[32px]"
                      />
                      <Select
                        disabled={!canPickDept}
                        value={editDept}
                        onChange={(e) => setEditDept(e.target.value)}
                        className="w-full sm:w-44 text-base sm:text-xs min-h-[40px] sm:min-h-[32px]"
                      >
                        {deptOptions.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </Select>
                      <Input
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        placeholder="Note"
                        className="w-full sm:flex-1 sm:min-w-[140px] text-base sm:text-xs min-h-[40px] sm:min-h-[32px]"
                      />
                      <div className="flex items-center gap-2">
                        <Button variant="primary" size="sm" disabled={busy} className="flex-1 sm:flex-initial" onClick={() => handleUpdate(item.id)}>
                          Save
                        </Button>
                        <Button variant="secondary" size="sm" className="flex-1 sm:flex-initial" onClick={() => setEditingId(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {item.name}
                          <span className="ml-2 text-[11px] text-slate-500">· {item.department}</span>
                          <span className="ml-2 text-[11px] font-mono text-slate-400">
                            {item.memberCount ?? 0} staff
                          </span>
                        </div>
                        {item.description && (
                          <div className="text-[11px] text-slate-500 truncate">{item.description}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingId(item.id);
                            setEditName(item.name);
                            setEditDept(item.department);
                            setEditDesc(item.description || '');
                          }}
                        >
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy || (item.memberCount ?? 0) > 0}
                          onClick={() => handleDelete(item.id, item.name)}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

export function MemberProfileEditBox({
  member,
  viewerRole,
  viewerDepartment,
  departmentCatalog,
  designationCatalog,
  coordinatorCatalog,
  onSaved,
  onCatalogChanged,
}: {
  member: TeamMemberRowDTO;
  viewerRole: UserRole;
  viewerDepartment: string;
  departmentCatalog: OrgCatalogItemDTO[];
  designationCatalog: OrgCatalogItemDTO[];
  coordinatorCatalog: CoordinatorCatalogItemDTO[];
  onSaved: () => Promise<void>;
  onCatalogChanged?: () => Promise<void>;
}) {
  const allowedEdit = canEditMemberProfile(
    { role: viewerRole, department: viewerDepartment },
    { role: member.role, department: member.department },
  );
  const canPickDept = canChangeMemberDepartment(viewerRole);
  const assignableRoles = getAssignableRoles(viewerRole);
  const isTargetPrimaryOwner = isPrimaryOwnerEmail(member.email);
  const canEditRole =
    !isTargetPrimaryOwner &&
    assignableRoles.length > 0 &&
    canChangeMemberRole(viewerRole, member.role, assignableRoles[0]);

  const [displayName, setDisplayName] = useState(member.displayName);
  const [employeeId, setEmployeeId] = useState(member.employeeId);
  const [department, setDepartment] = useState(member.department);
  const [designation, setDesignation] = useState(member.designation || '');
  const [coordinator, setCoordinator] = useState(member.coordinator || '');
  const [coordinatorIds, setCoordinatorIds] = useState<number[]>(
    member.coordinatorIds ??
      coordinatorCatalog
        .filter((c) => (member.coordinator || '').split(',').map((s) => s.trim().toLowerCase()).includes(c.name.trim().toLowerCase()))
        .map((c) => c.id),
  );
  const [mobileNumber, setMobileNumber] = useState(member.mobileNumber || '');
  const [officialEmail, setOfficialEmail] = useState(member.officialEmail || '');
  const [personalEmail, setPersonalEmail] = useState(member.personalEmail || '');
  const [role, setRole] = useState<UserRole>(member.role);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDisplayName(member.displayName);
    setEmployeeId(member.employeeId);
    setDepartment(member.department);
    setDesignation(member.designation || '');
    setCoordinator(member.coordinator || '');
    setCoordinatorIds(
      member.coordinatorIds ??
        coordinatorCatalog
          .filter((c) => (member.coordinator || '').split(',').map((s) => s.trim().toLowerCase()).includes(c.name.trim().toLowerCase()))
          .map((c) => c.id),
    );
    setMobileNumber(member.mobileNumber || '');
    setOfficialEmail(member.officialEmail || '');
    setPersonalEmail(member.personalEmail || '');
    setRole(member.role);
  }, [member, coordinatorCatalog]);

  if (!allowedEdit) return null;

  const canEditCoord = canManageCoordinatorForDepartment(
    { role: viewerRole, department: viewerDepartment },
    department,
  );

  const deptOptions = Array.from(
    new Set([...departmentCatalog.map((d) => d.name), member.department].filter(Boolean)),
  ).sort();
  const desigOptions = Array.from(
    new Set([...designationCatalog.map((d) => d.name), member.designation].filter(Boolean)),
  ).sort();
  const deptCoords = coordinatorCatalog.filter(
    (c) => c.department.trim().toLowerCase() === (department || '').trim().toLowerCase(),
  );
  const coordOptions = Array.from(
    new Set([...deptCoords.map((c) => c.name), ...(coordinator ? [coordinator] : [])]),
  ).sort();

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch(`/api/team/member/${member.id}/profile`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: displayName.trim(),
          employeeId: employeeId.trim(),
          ...(canPickDept ? { department } : {}),
          designation,
          ...(canEditCoord ? { coordinator, coordinatorIds } : {}),
          mobileNumber: mobileNumber.trim(),
          officialEmail: officialEmail.trim(),
          personalEmail: personalEmail.trim(),
          ...(canEditRole ? { role } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Could not update staff profile');
        return;
      }
      toast.success('Staff profile updated.');
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/35 space-y-3"
    >
      <div className="flex items-center justify-between">
        <h4 className="font-semibold text-slate-900 dark:text-slate-100">Edit Staff Profile</h4>
        <span className="text-[11px] text-slate-500">
          Current role: {ROLE_LABELS[member.role]}
        </span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        <Field label="Name">
          <Input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="Employee No.">
          <Input required value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} />
        </Field>
        <ManagedSelectField
          label="Department"
          value={department}
          options={deptOptions}
          disabled={!canPickDept}
          canManage={canManageCatalogs(viewerRole)}
          endpoint="/api/org/departments"
          catalogItems={departmentCatalog}
          placeholder="New department name"
          onChange={(nextDept) => {
            setDepartment(nextDept);
            setCoordinator('');
          }}
          onCatalogChanged={onCatalogChanged || onSaved}
        />
        <ManagedSelectField
          label="Designation"
          value={designation}
          options={desigOptions}
          emptyLabel="Select..."
          canManage={canManageCatalogs(viewerRole)}
          endpoint="/api/org/designations"
          catalogItems={designationCatalog}
          placeholder="New designation name"
          onChange={setDesignation}
          onCatalogChanged={onCatalogChanged || onSaved}
        />
        <div className="sm:col-span-2 lg:col-span-3">
          <CoordinatorMultiSelect
            label="Co-Ordinators (Multiple Choice)"
            options={coordinatorCatalog}
            selectedIds={coordinatorIds}
            departmentFilter={canEditCoord ? (viewerRole === 'hod' ? viewerDepartment : '') : department}
            disabled={!canEditCoord}
            canAdd={canEditCoord && Boolean(department)}
            addDepartmentDefault={viewerRole === 'hr' ? 'Office' : department}
            onChange={(nextIds, snapshot) => {
              setCoordinatorIds(nextIds);
              setCoordinator(snapshot);
            }}
            onAddCoordinator={async ({ name, department: d }) => {
              const res = await authFetch('/api/org/coordinators', {
                method: 'POST',
                body: JSON.stringify({ name, department: d }),
              });
              const json = await res.json().catch(() => ({}));
              if (!res.ok) {
                toast.error(json.error || 'Could not add co-ordinator');
                return;
              }
              toast.success(`Added co-ordinator "${name}"`);
              if (onCatalogChanged) await onCatalogChanged();
              else await onSaved();
            }}
          />
        </div>
        <Field label="Role">
          <Select
            disabled={!canEditRole}
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
          >
            {isTargetPrimaryOwner ? (
              <option value="master">Master (Primary)</option>
            ) : !canEditRole ? (
              <option value={member.role}>{ROLE_LABELS[member.role]}</option>
            ) : (
              assignableRoles.map((r) => (
                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
              ))
            )}
          </Select>
        </Field>
        <Field label="Mobile No.">
          <Input
            type="tel"
            value={mobileNumber}
            onChange={(e) => setMobileNumber(e.target.value)}
            placeholder="e.g. 9876543210"
          />
        </Field>
        <Field label="Personal Mail ID">
          <Input
            type="email"
            value={personalEmail}
            onChange={(e) => setPersonalEmail(e.target.value)}
            placeholder="name@gmail.com"
          />
        </Field>
        <Field label="Official Mail ID">
          <div className="flex items-stretch rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-blue-500/40 focus-within:border-blue-500">
            <input
              type="text"
              value={extractOfficialEmailPrefix(officialEmail)}
              onChange={(e) =>
                setOfficialEmail(e.target.value.trim() ? formatOfficialEmail(e.target.value) : '')
              }
              placeholder="username"
              className="flex-1 min-w-0 px-2.5 py-2 min-h-[42px] sm:min-h-[40px] text-base sm:text-xs bg-transparent outline-none text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
            <span className="px-2 py-2 text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-l border-slate-300 dark:border-slate-700 flex items-center whitespace-nowrap">
              {OFFICIAL_EMAIL_DOMAIN}
            </span>
          </div>
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" size="sm" disabled={saving} className="w-full sm:w-auto">
          {saving ? 'Saving...' : 'Save Staff Profile'}
        </Button>
      </div>
    </form>
  );
}

export function MemberAttendanceCorrectionForm({
  detail,
  viewerRole,
  viewerDepartment,
  referenceDate,
  prefill,
  onClearPrefill,
  onSaved,
}: {
  detail: TeamMemberDetailPayload;
  viewerRole: UserRole;
  viewerDepartment: string;
  referenceDate: string;
  prefill: { date: string; morningTime: string; eveningTime: string; notes: string } | null;
  onClearPrefill: () => void;
  onSaved: (updated: TeamMemberDetailPayload) => Promise<void>;
}) {
  const allowed = canCorrectMemberAttendance(
    { role: viewerRole, department: viewerDepartment },
    { role: detail.member.role, department: detail.member.department },
  );
  const [date, setDate] = useState(prefill?.date || referenceDate);
  const [morningTime, setMorningTime] = useState(prefill?.morningTime || '');
  const [eveningTime, setEveningTime] = useState(prefill?.eveningTime || '');
  const [notes, setNotes] = useState(prefill?.notes || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (prefill) {
      setDate(prefill.date);
      setMorningTime(prefill.morningTime);
      setEveningTime(prefill.eveningTime);
      setNotes(prefill.notes);
    }
  }, [prefill]);

  if (!allowed) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch(`/api/team/member/${detail.member.id}/attendance/${encodeURIComponent(date)}`, {
        method: 'PUT',
        body: JSON.stringify({
          morningTime: morningTime || null,
          eveningTime: eveningTime || null,
          notes: notes.trim(),
          referenceDate,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Could not save attendance correction');
        return;
      }
      toast.success(`Attendance updated for ${date}. Balances recalculated.`);
      onClearPrefill();
      await onSaved(json as TeamMemberDetailPayload);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/35 space-y-2.5"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          Attendance Data Correction
        </span>
        {prefill && (
          <button
            type="button"
            onClick={onClearPrefill}
            className="text-[11px] text-slate-500 hover:underline cursor-pointer"
          >
            Reset
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
        <Field label="Date">
          <Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Morning (24h)">
          <Input type="time" value={morningTime} onChange={(e) => setMorningTime(e.target.value)} />
        </Field>
        <Field label="Evening (24h)">
          <Input type="time" value={eveningTime} onChange={(e) => setEveningTime(e.target.value)} />
        </Field>
        <Field label="Correction Note">
          <Input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Reason for correction"
          />
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" size="sm" disabled={saving} className="w-full sm:w-auto">
          {saving ? 'Updating...' : 'Save Attendance Correction'}
        </Button>
      </div>
    </form>
  );
}
