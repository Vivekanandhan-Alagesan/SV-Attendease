import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, Mail, Phone, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { authFetch } from '../lib/firebase';
import { ROLE_LABELS, getRoleBadgeClass, type UserRole } from '../shared/rbac';
import type { StaffDirectoryMemberDTO, StaffDirectoryPayload } from '../shared/types';
import { Button, EmptyState, Modal, Panel, SectionHeader, Select } from './ui/Primitives';

function CopyButton({ value, label }: { value: string; label: string }) {
  if (!value) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(value).then(
          () => toast.success(`${label} copied`),
          () => toast.error(`Could not copy ${label.toLowerCase()}`),
        );
      }}
      title={`Copy ${label}`}
      className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
    >
      <Copy className="w-3 h-3" />
    </button>
  );
}

export function StaffDirectoryView() {
  const [payload, setPayload] = useState<StaffDirectoryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [coordFilter, setCoordFilter] = useState('');
  const [selected, setSelected] = useState<StaffDirectoryMemberDTO | null>(null);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/directory');
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Failed to load staff directory');
      }
      setPayload(json as StaffDirectoryPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff directory');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  const coordinatorOptions = useMemo(() => {
    if (!payload) return [];
    const list = deptFilter
      ? payload.coordinators.filter((c) => c.department.toLowerCase() === deptFilter.toLowerCase())
      : payload.coordinators;
    return Array.from(new Set(list.map((c) => c.name))).sort();
  }, [payload, deptFilter]);

  const filtered = useMemo(() => {
    if (!payload) return [];
    const q = search.trim().toLowerCase();
    return payload.members.filter((m) => {
      if (deptFilter && m.department.toLowerCase() !== deptFilter.toLowerCase()) return false;
      if (roleFilter && m.role !== roleFilter) return false;
      if (coordFilter && m.coordinator.toLowerCase() !== coordFilter.toLowerCase()) return false;
      if (q) {
        const haystack = [
          m.employeeId,
          m.displayName,
          m.mobileNumber,
          m.email,
          m.department,
          ROLE_LABELS[m.role] || m.role,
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
  }, [payload, search, deptFilter, roleFilter, coordFilter]);

  const hasFilters = Boolean(search.trim() || deptFilter || roleFilter || coordFilter);

  const clearFilters = () => {
    setSearch('');
    setDeptFilter('');
    setRoleFilter('');
    setCoordFilter('');
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Staff Directory"
        subtitle="Search and filter staff contact profiles by department, role, or co-ordinator."
        actions={
          payload ? (
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {filtered.length} of {payload.members.length} staff
            </span>
          ) : undefined
        }
      />

      <Panel className="p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ID no., mobile, mail, department, co-ordinator..."
              className="w-full pl-9 pr-8 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="md:col-span-2">
            <Select
              value={deptFilter}
              onChange={(e) => {
                setDeptFilter(e.target.value);
                setCoordFilter('');
              }}
              aria-label="Filter by department"
            >
              <option value="">All Departments</option>
              {(payload?.departments || []).map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </Select>
          </div>
          <div className="md:col-span-2">
            <Select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              aria-label="Filter by role"
            >
              <option value="">All Roles</option>
              {(payload?.roles || (['master', 'admin', 'hod', 'office_staff', 'employee'] as UserRole[])).map((r) => (
                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
              ))}
            </Select>
          </div>
          <div className="md:col-span-2">
            <Select
              value={coordFilter}
              onChange={(e) => setCoordFilter(e.target.value)}
              aria-label="Filter by co-ordinator"
            >
              <option value="">All Co-Ordinators</option>
              {coordinatorOptions.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
          </div>
          <div className="md:col-span-1 flex items-center">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-full"
              disabled={!hasFilters}
              onClick={clearFilters}
            >
              Reset
            </Button>
          </div>
        </div>
      </Panel>

      {error && (
        <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 flex items-center justify-between gap-4 text-xs text-rose-800 dark:text-rose-200">
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={loadDirectory}>Retry</Button>
        </div>
      )}

      {loading && !payload && (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-14 rounded-xl bg-slate-200/60 dark:bg-slate-800/60 animate-pulse" />
          ))}
        </div>
      )}

      {!loading && payload && filtered.length === 0 && (
        <Panel>
          <EmptyState
            title="No matching staff found"
            description="Try clearing your search or adjusting the department, role, or co-ordinator filter."
          />
        </Panel>
      )}

      {payload && filtered.length > 0 && (
        <>
          {/* Desktop Table: Strictly ID No., Name, Mobile No., Mail ID, Department, Role, Co-Ordinator, Official Mail, Personal Mail */}
          <Panel className="hidden lg:block overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">ID No.</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Name</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Mobile No.</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Mail ID</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Department</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Role</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Co-Ordinator</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Official Mail</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Personal Mail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((m) => (
                    <tr
                      key={m.id}
                      onClick={() => setSelected(m)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-3 font-mono font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {m.employeeId || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {m.displayName}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {m.mobileNumber || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {m.email}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {m.department || '—'}
                      </td>
                      <td className={`py-2.5 px-3 font-medium whitespace-nowrap ${getRoleBadgeClass(m.role)}`}>
                        {ROLE_LABELS[m.role]}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {m.coordinator || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {m.officialEmail || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {m.personalEmail || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          {/* Mobile / Tablet Card List */}
          <div className="lg:hidden grid grid-cols-1 sm:grid-cols-2 gap-3">
            {filtered.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelected(m)}
                className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-400 dark:hover:border-blue-600 transition-colors space-y-2.5 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {m.displayName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                      ID: {m.employeeId || '—'}
                    </div>
                  </div>
                  <span className={`text-[11px] font-semibold shrink-0 ${getRoleBadgeClass(m.role)}`}>
                    {ROLE_LABELS[m.role]}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                  <div>
                    <dt className="text-slate-400">Department</dt>
                    <dd className="font-medium text-slate-700 dark:text-slate-300 truncate">{m.department || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Co-Ordinator</dt>
                    <dd className="font-medium text-slate-700 dark:text-slate-300 truncate">{m.coordinator || '—'}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-slate-400">Mobile No.</dt>
                    <dd className="font-mono text-slate-700 dark:text-slate-300">{m.mobileNumber || '—'}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-slate-400">Mail ID</dt>
                    <dd className="text-slate-700 dark:text-slate-300 break-all">{m.email}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-slate-400">Official Mail</dt>
                    <dd className="text-slate-700 dark:text-slate-300 break-all">{m.officialEmail || '—'}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-slate-400">Personal Mail</dt>
                    <dd className="text-slate-700 dark:text-slate-300 break-all">{m.personalEmail || '—'}</dd>
                  </div>
                </dl>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Staff Profile Modal — Strictly shows the 9 requested fields only */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title="Staff Profile"
        maxWidth="max-w-lg"
      >
        {selected && (
          <div className="space-y-4">
            <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">ID No.</dt>
                <dd className="flex items-center gap-1.5 font-mono font-semibold text-slate-900 dark:text-slate-100 text-right">
                  <span>{selected.employeeId || '—'}</span>
                  <CopyButton value={selected.employeeId} label="ID No." />
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Name</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                  {selected.displayName}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Mobile No.</dt>
                <dd className="flex items-center gap-1.5 font-mono text-slate-900 dark:text-slate-100 text-right">
                  {selected.mobileNumber ? (
                    <a
                      href={`tel:${selected.mobileNumber}`}
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <Phone className="w-3 h-3" />
                      {selected.mobileNumber}
                    </a>
                  ) : (
                    <span>—</span>
                  )}
                  <CopyButton value={selected.mobileNumber} label="Mobile No." />
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Mail ID</dt>
                <dd className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100 text-right min-w-0">
                  <a
                    href={`mailto:${selected.email}`}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline break-all"
                  >
                    <Mail className="w-3 h-3 shrink-0" />
                    {selected.email}
                  </a>
                  <CopyButton value={selected.email} label="Mail ID" />
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Department</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100 text-right">
                  {selected.department || '—'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Role</dt>
                <dd className={`font-semibold text-right ${getRoleBadgeClass(selected.role)}`}>
                  {ROLE_LABELS[selected.role]}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Co-Ordinator</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100 text-right">
                  {selected.coordinator || '—'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Official Mail</dt>
                <dd className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100 text-right min-w-0">
                  {selected.officialEmail ? (
                    <a
                      href={`mailto:${selected.officialEmail}`}
                      className="text-blue-600 dark:text-blue-400 hover:underline break-all"
                    >
                      {selected.officialEmail}
                    </a>
                  ) : (
                    <span>—</span>
                  )}
                  <CopyButton value={selected.officialEmail} label="Official Mail" />
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400 shrink-0">Personal Mail</dt>
                <dd className="flex items-center gap-1.5 text-slate-900 dark:text-slate-100 text-right min-w-0">
                  {selected.personalEmail ? (
                    <a
                      href={`mailto:${selected.personalEmail}`}
                      className="text-blue-600 dark:text-blue-400 hover:underline break-all"
                    >
                      {selected.personalEmail}
                    </a>
                  ) : (
                    <span>—</span>
                  )}
                  <CopyButton value={selected.personalEmail} label="Personal Mail" />
                </dd>
              </div>
            </dl>
            <div className="flex justify-end">
              <Button type="button" variant="secondary" size="sm" onClick={() => setSelected(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
