import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { Download, Eye, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { authFetch } from '../lib/firebase';
import { exportToCsv, exportToExcel, exportToPdf, type ExportTablePayload } from '../lib/export-utils';
import {
  cn,
  formatDateShort,
  formatMonthLabel,
  formatNumber,
  formatPayCycleRange,
  formatTimeDisplay,
  getClassificationColorClass,
  getPayCycleKeyForDate,
} from '../lib/utils';
import type {
  TeamMemberDetailPayload,
  TeamMemberRowDTO,
  TeamOverviewPayload,
} from '../shared/types';
import {
  ROLE_LABELS,
  canCorrectMemberAttendance,
  canManageCatalogs,
  canManageCoordinators,
  canViewAllDepartments,
  canViewPendingApprovals,
  getRoleBadgeClass,
  type UserRole,
} from '../shared/rbac';
import { formatPunchLocationLabel, getLocationStatusColorClass } from './LocationCapture';
import {
  CoordinatorsCatalogPanel,
  MemberAttendanceCorrectionForm,
  MemberProfileEditBox,
  OrgCatalogsPanel,
  PendingApprovalsPanel,
} from './TeamManagementPanels';
import {
  Button,
  EmptyState,
  Input,
  MetricTile,
  Modal,
  Panel,
  SectionHeader,
  Select,
} from './ui/Primitives';

type StatusFilter = 'all' | 'present' | 'grace' | 'leave' | 'od' | 'halfday' | 'unmarked';

function matchesStatusFilter(m: TeamMemberRowDTO, filter: StatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'od') return m.onOdToday || m.todayClassification === 'OD';
  if (filter === 'leave') {
    return (
      m.onLeaveToday ||
      m.todayClassification.startsWith('Leave') ||
      m.todayClassification === 'LOP' ||
      m.todayClassification === 'Comp-Off'
    );
  }
  if (filter === 'present') {
    return m.todayClassification === 'Present' || m.todayClassification === 'Comp-Off Worked';
  }
  if (filter === 'grace') {
    return m.todayClassification === 'Present with Grace' || m.todayClassification === 'Late Arrival';
  }
  if (filter === 'halfday') {
    return m.todayClassification === 'Half-Day Present' || m.todayClassification === 'Half-Day Absent';
  }
  return m.todayClassification === 'Not Marked';
}

export function TeamDashboardView({
  currentDate,
  institutionName,
  viewerRole,
  viewerDepartment,
  onWorkspaceRefresh,
}: {
  currentDate: string;
  institutionName: string;
  viewerRole: UserRole;
  viewerDepartment: string;
  onWorkspaceRefresh?: () => Promise<void>;
}) {
  const [selectedDate, setSelectedDate] = useState(currentDate);
  const [selectedMonth, setSelectedMonth] = useState(() => getPayCycleKeyForDate(currentDate));
  const [overview, setOverview] = useState<TeamOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'roster' | 'punches' | 'leaves' | 'approvals' | 'coordinators' | 'catalogs'>('roster');
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<TeamMemberDetailPayload | null>(null);
  const [attPrefill, setAttPrefill] = useState<{
    date: string;
    morningTime: string;
    eveningTime: string;
    notes: string;
  } | null>(null);

  const showAllDepts = canViewAllDepartments(viewerRole);
  const showApprovalsTab = canViewPendingApprovals(viewerRole);
  const showCoordinatorsTab = canManageCoordinators(viewerRole);
  const showCatalogsTab = canManageCatalogs(viewerRole);

  const fetchOverview = useCallback(async (dateVal: string, monthVal: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(
        `/api/team/overview?today=${encodeURIComponent(dateVal)}&month=${encodeURIComponent(monthVal)}`,
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Failed to load team overview');
      }
      setOverview(json as TeamOverviewPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load team overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOverview(selectedDate, selectedMonth);
  }, [fetchOverview, selectedDate, selectedMonth]);

  const openMemberDetail = async (memberId: number) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetail(null);
    setAttPrefill(null);
    try {
      const res = await authFetch(
        `/api/team/member/${memberId}/detail?today=${encodeURIComponent(selectedDate)}&month=${encodeURIComponent(selectedMonth)}`,
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to load teammate details');
      setDetail(json as TeamMemberDetailPayload);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load teammate details');
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshAll = async () => {
    await fetchOverview(selectedDate, selectedMonth);
    if (onWorkspaceRefresh) await onWorkspaceRefresh();
  };

  const q = search.trim().toLowerCase();

  const filteredMembers = useMemo(() => {
    if (!overview) return [];
    return overview.members.filter((m) => {
      if (deptFilter !== 'all' && m.department !== deptFilter) return false;
      if (!matchesStatusFilter(m, statusFilter)) return false;
      if (
        q &&
        !m.displayName.toLowerCase().includes(q) &&
        !m.email.toLowerCase().includes(q) &&
        !m.employeeId.toLowerCase().includes(q) &&
        !m.department.toLowerCase().includes(q) &&
        !(m.coordinator || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [overview, deptFilter, statusFilter, q]);

  const filteredPunches = useMemo(() => {
    if (!overview) return [];
    return overview.recentAttendance.filter((a) => {
      if (deptFilter !== 'all' && a.department !== deptFilter) return false;
      if (
        q &&
        !a.memberName.toLowerCase().includes(q) &&
        !a.employeeId.toLowerCase().includes(q) &&
        !a.date.includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [overview, deptFilter, q]);

  const filteredLeaves = useMemo(() => {
    if (!overview) return [];
    return overview.recentLeaves.filter((l) => {
      if (deptFilter !== 'all' && l.department !== deptFilter) return false;
      if (
        q &&
        !l.memberName.toLowerCase().includes(q) &&
        !l.employeeId.toLowerCase().includes(q) &&
        !l.leaveType.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [overview, deptFilter, q]);

  const exportPayload = useMemo<ExportTablePayload>(() => {
    const rows = filteredMembers.map((m) => [
      m.displayName,
      m.employeeId,
      m.department,
      m.coordinator || '—',
      m.todayMorningTime || '—',
      m.todayEveningTime || '—',
      m.todayClassification,
      `${m.monthAttendancePercent}%`,
      m.availableEl,
      m.availableCl,
      Number((m.monthElUsed + m.monthClUsed).toFixed(2)),
      m.monthLop,
      `${m.remainingGrace1}/${m.grace1Limit}`,
      `${m.remainingGrace2}/${m.grace2Limit}`,
    ]);
    return {
      title: 'Team Attendance Overview Report',
      subtitle: `${institutionName} · Date: ${selectedDate} · Pay Cycle: ${formatMonthLabel(selectedMonth)} (${formatPayCycleRange(selectedMonth)})`,
      fileName: `team-attendance-${selectedDate}`,
      columns: [
        'Teammate',
        'ID',
        'Department',
        'Co-Ordinator',
        'Morning',
        'Evening',
        'Today Status',
        'Month %',
        'EL Left',
        'CL Left',
        'Month Leave',
        'Month LOP',
        'Grace 1',
        'Grace 2',
      ],
      rows,
    };
  }, [filteredMembers, institutionName, selectedDate, selectedMonth]);

  const handleExcel = async () => {
    try {
      await exportToExcel(exportPayload);
      toast.success('Team Excel report downloaded.');
    } catch {
      toast.error('Failed to export team Excel report.');
    }
  };

  const roleSubtitle =
    viewerRole === 'master'
      ? `Master control · ${institutionName} · All departments, roles, departments/designations, approvals & staff corrections.`
      : viewerRole === 'admin'
        ? `Admin view · ${institutionName} · All departments · Can edit staff below Admin and approve logins.`
        : viewerRole === 'hod'
          ? `HoD view · Department: ${viewerDepartment} · Staff data corrections, approvals & department dashboard.`
          : `Read-only monitor · ${institutionName} · View access to all department dashboards & attendance records.`;

  return (
    <div className="space-y-7">
      <SectionHeader
        title="Team Attendance Overview"
        subtitle={roleSubtitle}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              aria-label="Monitor date"
              value={selectedDate}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedDate(next);
                if (next) {
                  const nextCycle = getPayCycleKeyForDate(next);
                  if (nextCycle !== selectedMonth) {
                    setSelectedMonth(nextCycle);
                  }
                }
              }}
              className="w-[152px] min-h-[36px] text-xs"
            />
            <Input
              type="month"
              aria-label="Monitor month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-[152px] min-h-[36px] text-xs"
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fetchOverview(selectedDate, selectedMonth)}
              disabled={loading}
            >
              <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} /> Refresh
            </Button>
          </div>
        }
      />

      {error && (
        <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between">
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={() => fetchOverview(selectedDate, selectedMonth)}>
            Retry
          </Button>
        </div>
      )}

      {overview && (
        <>
          {/* Team Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            <MetricTile label="Teammates" value={overview.summary.totalMembers} subtext="Active members" />
            <MetricTile
              label="Present Today"
              value={overview.summary.presentToday}
              accentClass="text-emerald-700 dark:text-emerald-400"
            />
            <MetricTile
              label="Grace / Late"
              value={overview.summary.graceOrLateToday}
              accentClass={overview.summary.graceOrLateToday > 0 ? 'text-amber-700 dark:text-amber-400' : undefined}
            />
            <MetricTile
              label="Half-Day Today"
              value={overview.summary.halfDayToday}
              accentClass={overview.summary.halfDayToday > 0 ? 'text-orange-700 dark:text-orange-400' : undefined}
            />
            <MetricTile
              label="On Leave Today"
              value={overview.summary.onLeaveToday}
              accentClass="text-blue-700 dark:text-blue-400"
            />
            <MetricTile
              label="On OD Today"
              value={overview.summary.onOdToday}
              accentClass="text-violet-700 dark:text-violet-400"
            />
            <MetricTile
              label="Not Marked"
              value={overview.summary.notMarkedToday}
              accentClass={overview.summary.notMarkedToday > 0 ? 'text-slate-600 dark:text-slate-300' : undefined}
            />
            <MetricTile
              label="Avg Month %"
              value={`${overview.summary.avgMonthlyAttendancePercent}%`}
              subtext={`${formatNumber(overview.summary.totalMonthlyLop)} LOP total`}
              accentClass="text-emerald-700 dark:text-emerald-400"
            />
          </div>

          {/* Daily Team Attendance Trend Chart */}
          <Panel className="p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Daily Team Attendance · {formatMonthLabel(selectedMonth)}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Pay cycle {formatPayCycleRange(selectedMonth)} · Daily headcount breakdown across all registered teammates.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => { exportToPdf(exportPayload); toast.success('Team PDF downloaded.'); }}>
                  <Download className="w-3.5 h-3.5" /> PDF
                </Button>
                <Button variant="secondary" size="sm" onClick={handleExcel}>
                  <Download className="w-3.5 h-3.5" /> Excel
                </Button>
                <Button variant="secondary" size="sm" onClick={() => { exportToCsv(exportPayload); toast.success('Team CSV downloaded.'); }}>
                  <Download className="w-3.5 h-3.5" /> CSV
                </Button>
              </div>
            </div>

            <div className="h-[240px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview.dailyTrend} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                  <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#64748b' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 8,
                      border: '1px solid #cbd5e1',
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Present" stackId="a" fill="#059669" />
                  <Bar dataKey="GraceOrLate" name="Grace / Late" stackId="a" fill="#d97706" />
                  <Bar dataKey="OD" stackId="a" fill="#7c3aed" />
                  <Bar dataKey="Leave" stackId="a" fill="#2563eb" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          {/* Filter Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-nowrap sm:flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 w-full lg:w-auto overflow-x-auto">
              {([
                ['roster', `Teammate Roster (${overview.members.length})`],
                ['punches', 'Monthly Punch Log'],
                ['leaves', 'Team Leaves (Read-Only)'],
                ...(showApprovalsTab ? [['approvals', `Approvals (${overview.pendingUsers.length})`]] : []),
                ...(showCoordinatorsTab ? [['coordinators', `Co-Ordinators (${overview.coordinatorCatalog.length})`]] : []),
                ...(showCatalogsTab ? [['catalogs', 'Departments & Designations']] : []),
              ] as Array<[typeof activeTab, string]>).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={cn(
                    'px-3 py-2 sm:py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0',
                    activeTab === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full lg:w-auto">
              {showAllDepts && (
                <Select
                  aria-label="Filter by department"
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="w-full sm:w-44 min-h-[40px] sm:min-h-[36px] text-base sm:text-xs"
                >
                  <option value="all">All Departments</option>
                  {overview.departments.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </Select>
              )}
              <Input
                placeholder="Search name, ID, email..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full sm:w-56 min-h-[40px] sm:min-h-[36px] text-base sm:text-xs"
              />
            </div>
          </div>

          {activeTab === 'roster' && (
            <Panel className="overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {([
                    ['all', 'All'],
                    ['present', 'Present'],
                    ['grace', 'Grace / Late'],
                    ['leave', 'On Leave'],
                    ['od', 'OD'],
                    ['halfday', 'Half-Day'],
                    ['unmarked', 'Not Marked'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setStatusFilter(key)}
                      className={cn(
                        'px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer whitespace-nowrap',
                        statusFilter === key
                          ? 'bg-slate-900 text-white dark:bg-blue-600'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                  {filteredMembers.length} shown · {formatDateShort(selectedDate)}
                </span>
              </div>

              {filteredMembers.length === 0 ? (
                <EmptyState
                  title="No teammates match this filter"
                  description="Teammates appear here automatically after signing in with their Google account to mark attendance."
                />
              ) : (
                <>
                  {/* Mobile Card List — Edit/Details immediately reachable without horizontal scrolling */}
                  <div className="lg:hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredMembers.map((m) => (
                      <div key={m.id} className="p-4 space-y-3 text-xs">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {m.photoUrl ? (
                              <img
                                src={m.photoUrl}
                                alt={m.displayName}
                                referrerPolicy="no-referrer"
                                className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-xs font-semibold shrink-0">
                                {(m.displayName || 'T')[0].toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                                {m.displayName}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">{m.email}</div>
                            </div>
                          </div>
                          <span className={cn('text-[11px] font-semibold shrink-0', getRoleBadgeClass(m.role))}>
                            {ROLE_LABELS[m.role]}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                          <div>
                            <span className="text-slate-500">ID / Dept: </span>
                            <span className="font-mono">{m.employeeId}</span> · {m.department}
                          </div>
                          <div>
                            <span className="text-slate-500">Designation: </span>
                            <span>{m.designation || 'Staff'}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Co-Ordinator: </span>
                            <span>{m.coordinator || '—'}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Today: </span>
                            <span className={cn('font-medium', getClassificationColorClass(m.todayClassification))}>
                              {m.todayClassification}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">In / Out: </span>
                            <span className="font-mono tabular-nums">
                              {formatTimeDisplay(m.todayMorningTime)} / {formatTimeDisplay(m.todayEveningTime)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Month %: </span>
                            <span className="font-mono font-semibold">{m.monthAttendancePercent}%</span>
                            <span className="text-slate-400 mx-1">·</span>
                            <span className="text-slate-500">LOP: </span>
                            <span className={cn('font-mono font-semibold', m.monthLop > 0 && 'text-rose-600 dark:text-rose-400')}>
                              {formatNumber(m.monthLop)}
                            </span>
                          </div>
                        </div>

                        <Button
                          variant="secondary"
                          size="sm"
                          className="w-full"
                          onClick={() => openMemberDetail(m.id)}
                        >
                          <Eye className="w-3.5 h-3.5" /> View / Edit Details
                        </Button>
                      </div>
                    ))}
                  </div>

                  {/* Desktop Table */}
                  <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="py-2.5 px-4 font-medium">Teammate</th>
                          <th className="py-2.5 px-4 font-medium">ID · Dept</th>
                          <th className="py-2.5 px-4 font-medium">Co-Ordinator</th>
                          <th className="py-2.5 px-4 font-medium">Morning</th>
                          <th className="py-2.5 px-4 font-medium">Evening</th>
                          <th className="py-2.5 px-4 font-medium">Today Status</th>
                          <th className="py-2.5 px-4 font-medium text-right">Month %</th>
                          <th className="py-2.5 px-4 font-medium text-right">EL / CL</th>
                          <th className="py-2.5 px-4 font-medium text-right">Month Leave</th>
                          <th className="py-2.5 px-4 font-medium text-right">LOP</th>
                          <th className="py-2.5 px-4 font-medium text-right">Grace Left</th>
                          <th className="py-2.5 px-4 font-medium text-right">View</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredMembers.map((m) => (
                          <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-4">
                              <div className="flex items-center gap-2.5 min-w-[160px]">
                                {m.photoUrl ? (
                                  <img
                                    src={m.photoUrl}
                                    alt={m.displayName}
                                    referrerPolicy="no-referrer"
                                    className="w-7 h-7 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                                  />
                                ) : (
                                  <div className="w-7 h-7 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[11px] font-semibold shrink-0">
                                    {(m.displayName || 'T')[0].toUpperCase()}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                    {m.displayName}
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate">{m.email}</div>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap">
                              <div>
                                <span className="font-mono text-[11px]">{m.employeeId}</span>
                                <span className="text-slate-400 mx-1">·</span>
                                <span className="text-slate-600 dark:text-slate-300">{m.department}</span>
                              </div>
                              <div className="text-[10px] mt-0.5 flex items-center gap-1.5">
                                <span className="text-slate-500">{m.designation || 'Staff'}</span>
                                <span className="text-slate-300 dark:text-slate-600">·</span>
                                <span className={cn('font-semibold', getRoleBadgeClass(m.role))}>{ROLE_LABELS[m.role]}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">
                              {m.coordinator || <span className="text-slate-400">—</span>}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                              <div>{formatTimeDisplay(m.todayMorningTime)}</div>
                              {m.todayMorningLocationStatus && (
                                <div className={cn('text-[10px]', getLocationStatusColorClass(m.todayMorningLocationStatus))}>
                                  {formatPunchLocationLabel(m.todayMorningLocationStatus, m.todayMorningDistanceM)}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                              <div>{formatTimeDisplay(m.todayEveningTime)}</div>
                              {m.todayEveningLocationStatus && (
                                <div className={cn('text-[10px]', getLocationStatusColorClass(m.todayEveningLocationStatus))}>
                                  {formatPunchLocationLabel(m.todayEveningLocationStatus, m.todayEveningDistanceM)}
                                </div>
                              )}
                            </td>
                            <td className={cn('py-2.5 px-4 font-medium whitespace-nowrap', getClassificationColorClass(m.todayClassification))}>
                              {m.todayClassification}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-right font-semibold">
                              {m.monthAttendancePercent}%
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap">
                              <span className="text-blue-700 dark:text-blue-400">{formatNumber(m.availableEl)}</span>
                              <span className="text-slate-400 mx-1">/</span>
                              <span className="text-amber-700 dark:text-amber-400">{formatNumber(m.availableCl)}</span>
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap">
                              {formatNumber(Number((m.monthElUsed + m.monthClUsed).toFixed(2)))} / {formatNumber(m.monthLeaveLimit)}
                            </td>
                            <td className={cn('py-2.5 px-4 font-mono tabular-nums text-right font-semibold', m.monthLop > 0 && 'text-rose-600 dark:text-rose-400')}>
                              {formatNumber(m.monthLop)}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap text-[11px]">
                              {m.remainingGrace1}/{m.grace1Limit} · {m.remainingGrace2}/{m.grace2Limit}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <Button variant="ghost" size="sm" onClick={() => openMemberDetail(m.id)}>
                                <Eye className="w-3.5 h-3.5" /> Details
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Panel>
          )}

          {activeTab === 'punches' && (
            <Panel className="overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold">Team Attendance Punches · {formatMonthLabel(selectedMonth)}</h3>
                <span className="text-[11px] text-slate-500">{formatPayCycleRange(selectedMonth)} · Read-only log</span>
              </div>
              {filteredPunches.length === 0 ? (
                <EmptyState title="No team punches in this pay cycle" description="Morning and evening punches marked by teammates will appear here." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Date</th>
                        <th className="py-2.5 px-4 font-medium">Teammate</th>
                        <th className="py-2.5 px-4 font-medium">Department</th>
                        <th className="py-2.5 px-4 font-medium">Morning</th>
                        <th className="py-2.5 px-4 font-medium">Evening</th>
                        <th className="py-2.5 px-4 font-medium">Location</th>
                        <th className="py-2.5 px-4 font-medium">Status</th>
                        <th className="py-2.5 px-4 font-medium">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredPunches.map((a) => (
                        <tr key={a.id}>
                          <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">{a.date}</td>
                          <td className="py-2.5 px-4 font-medium whitespace-nowrap">
                            {a.memberName} <span className="text-slate-400 font-mono text-[11px]">{a.employeeId}</span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">{a.department}</td>
                          <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">{formatTimeDisplay(a.morningTime)}</td>
                          <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">{formatTimeDisplay(a.eveningTime)}</td>
                          <td className="py-2.5 px-4 text-[11px] font-mono tabular-nums whitespace-nowrap">
                            <div className="space-y-0.5">
                              {a.morningTime && (
                                <div className={getLocationStatusColorClass(a.morningLocationStatus)}>
                                  In: {formatPunchLocationLabel(a.morningLocationStatus, a.morningDistanceM)}
                                </div>
                              )}
                              {a.eveningTime && (
                                <div className={getLocationStatusColorClass(a.eveningLocationStatus)}>
                                  Out: {formatPunchLocationLabel(a.eveningLocationStatus, a.eveningDistanceM)}
                                </div>
                              )}
                              {!a.morningTime && !a.eveningTime && <span className="text-slate-400">—</span>}
                            </div>
                          </td>
                          <td className={cn('py-2.5 px-4 font-medium whitespace-nowrap', getClassificationColorClass(a.classification))}>
                            {a.classification}
                          </td>
                          <td className="py-2.5 px-4 text-slate-500 max-w-xs truncate">{a.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}

          {activeTab === 'leaves' && (
            <Panel className="overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold">Team Leave Records</h3>
                <span className="text-[11px] text-slate-500">View-only · No leave approval access enabled</span>
              </div>
              {filteredLeaves.length === 0 ? (
                <EmptyState title="No team leave records yet" description="Leaves submitted by teammates appear here for visibility only." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Teammate</th>
                        <th className="py-2.5 px-4 font-medium">Department</th>
                        <th className="py-2.5 px-4 font-medium">Dates</th>
                        <th className="py-2.5 px-4 font-medium">Type</th>
                        <th className="py-2.5 px-4 font-medium text-right">Days</th>
                        <th className="py-2.5 px-4 font-medium text-right">LOP</th>
                        <th className="py-2.5 px-4 font-medium">Status</th>
                        <th className="py-2.5 px-4 font-medium">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredLeaves.map((l) => (
                        <tr key={l.id}>
                          <td className="py-2.5 px-4 font-medium whitespace-nowrap">
                            {l.memberName} <span className="text-slate-400 font-mono text-[11px]">{l.employeeId}</span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">{l.department}</td>
                          <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                            {l.startDate}{l.endDate !== l.startDate ? ` → ${l.endDate}` : ''}
                          </td>
                          <td className="py-2.5 px-4 font-semibold whitespace-nowrap">
                            {l.leaveType} {l.durationType === 'HALF' ? `(${l.halfDaySession || 'Half'})` : ''}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(l.totalDays)}</td>
                          <td className={cn('py-2.5 px-4 font-mono tabular-nums text-right', l.lopDays > 0 && 'text-rose-600 font-semibold')}>
                            {formatNumber(l.lopDays)}
                          </td>
                          <td className="py-2.5 px-4 font-medium whitespace-nowrap">{l.status}</td>
                          <td className="py-2.5 px-4 text-slate-500 max-w-xs truncate">{l.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}
          {activeTab === 'approvals' && showApprovalsTab && (
            <PendingApprovalsPanel
              pendingUsers={overview.pendingUsers}
              viewerRole={viewerRole}
              viewerDepartment={viewerDepartment}
              departmentCatalog={overview.departmentCatalog}
              designationCatalog={overview.designationCatalog}
              coordinatorCatalog={overview.coordinatorCatalog}
              onProcessed={refreshAll}
            />
          )}

          {activeTab === 'coordinators' && showCoordinatorsTab && (
            <CoordinatorsCatalogPanel
              viewerRole={viewerRole}
              viewerDepartment={viewerDepartment}
              departmentCatalog={overview.departmentCatalog}
              coordinatorCatalog={overview.coordinatorCatalog}
              onChanged={refreshAll}
            />
          )}

          {activeTab === 'catalogs' && showCatalogsTab && (
            <OrgCatalogsPanel
              departmentCatalog={overview.departmentCatalog}
              designationCatalog={overview.designationCatalog}
              onChanged={refreshAll}
            />
          )}
        </>
      )}

      {/* Staff Detail Modal (Profile edit & attendance correction per RBAC; leaves strictly view-only) */}
      <Modal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detail ? `${detail.member.displayName} · ${detail.member.employeeId}` : 'Teammate Details'}
        subtitle={
          detail
            ? `${detail.member.department} · ${detail.member.designation || 'Staff'} · Co-Ordinator: ${detail.member.coordinator || 'Unassigned'} · ${ROLE_LABELS[detail.member.role]} · ${formatMonthLabel(detail.monthKey)}`
            : 'Loading...'
        }
        maxWidth="max-w-4xl"
      >
        {detailLoading && (
          <div className="py-8 text-center text-xs text-slate-500">Loading teammate records...</div>
        )}
        {!detailLoading && detail && overview && (
          <div className="space-y-6 text-xs">
            <MemberProfileEditBox
              member={detail.member}
              viewerRole={viewerRole}
              viewerDepartment={viewerDepartment}
              departmentCatalog={overview.departmentCatalog}
              designationCatalog={overview.designationCatalog}
              coordinatorCatalog={overview.coordinatorCatalog}
              onCatalogChanged={refreshAll}
              onSaved={async () => {
                await refreshAll();
                await openMemberDetail(detail.member.id);
              }}
            />

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-slate-500">Month Attendance</div>
                <div className="text-base font-mono font-semibold mt-0.5">{detail.member.monthAttendancePercent}%</div>
              </div>
              <div>
                <div className="text-slate-500">EL / CL Available</div>
                <div className="text-base font-mono font-semibold mt-0.5">
                  {formatNumber(detail.member.availableEl)} / {formatNumber(detail.member.availableCl)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Month LOP</div>
                <div className={cn('text-base font-mono font-semibold mt-0.5', detail.member.monthLop > 0 && 'text-rose-600')}>
                  {formatNumber(detail.member.monthLop)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Grace Remaining</div>
                <div className="text-base font-mono font-semibold mt-0.5">
                  {detail.member.remainingGrace1}/{detail.member.grace1Limit} · {detail.member.remainingGrace2}/{detail.member.grace2Limit}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h4 className="font-semibold text-slate-900 dark:text-slate-100">
                Attendance Punches ({detail.attendance.length})
              </h4>
              <MemberAttendanceCorrectionForm
                detail={detail}
                viewerRole={viewerRole}
                viewerDepartment={viewerDepartment}
                referenceDate={selectedDate}
                prefill={attPrefill}
                onClearPrefill={() => setAttPrefill(null)}
                onSaved={async (updatedDetail) => {
                  setDetail(updatedDetail);
                  await fetchOverview(selectedDate, selectedMonth);
                }}
              />
              {detail.attendance.length === 0 ? (
                <p className="text-slate-500">No attendance punches recorded for {formatMonthLabel(detail.monthKey)} ({formatPayCycleRange(detail.monthKey)}).</p>
              ) : (
                <>
                  {/* Mobile Attendance Cards inside Staff Detail Modal */}
                  <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-lg">
                    {detail.attendance.map((a) => {
                      const canEditRow = canCorrectMemberAttendance(
                        { role: viewerRole, department: viewerDepartment },
                        { role: detail.member.role, department: detail.member.department },
                      );
                      return (
                        <div key={a.id} className="p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {dayjs(a.date).format('DD MMM YYYY')}
                            </span>
                            <span className={cn('font-medium text-[11px]', getClassificationColorClass(a.classification))}>
                              {a.classification}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                            <div>
                              <span className="font-sans text-slate-500">In: </span>
                              {formatTimeDisplay(a.morningTime)}
                              {a.morningTime && (
                                <div className={cn('text-[10px]', getLocationStatusColorClass(a.morningLocationStatus))}>
                                  {formatPunchLocationLabel(a.morningLocationStatus, a.morningDistanceM)}
                                </div>
                              )}
                            </div>
                            <div>
                              <span className="font-sans text-slate-500">Out: </span>
                              {formatTimeDisplay(a.eveningTime)}
                              {a.eveningTime && (
                                <div className={cn('text-[10px]', getLocationStatusColorClass(a.eveningLocationStatus))}>
                                  {formatPunchLocationLabel(a.eveningLocationStatus, a.eveningDistanceM)}
                                </div>
                              )}
                            </div>
                          </div>
                          {a.notes && <div className="text-[11px] text-slate-500">{a.notes}</div>}
                          {canEditRow && (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="w-full"
                              onClick={() =>
                                setAttPrefill({
                                  date: a.date,
                                  morningTime: a.morningTime || '',
                                  eveningTime: a.eveningTime || '',
                                  notes: a.notes || '',
                                })
                              }
                            >
                              Correct Punch
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Attendance Table */}
                  <div className="hidden md:block overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-left">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                        <tr>
                          <th className="py-2 px-3 font-medium">Date</th>
                          <th className="py-2 px-3 font-medium">Morning</th>
                          <th className="py-2 px-3 font-medium">Evening</th>
                          <th className="py-2 px-3 font-medium">Location</th>
                          <th className="py-2 px-3 font-medium">Status</th>
                          <th className="py-2 px-3 font-medium">Notes</th>
                          {canCorrectMemberAttendance(
                            { role: viewerRole, department: viewerDepartment },
                            { role: detail.member.role, department: detail.member.department },
                          ) && <th className="py-2 px-3 font-medium text-right">Edit</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {detail.attendance.map((a) => (
                          <tr key={a.id}>
                            <td className="py-2 px-3 font-mono tabular-nums">{dayjs(a.date).format('DD MMM YYYY')}</td>
                            <td className="py-2 px-3 font-mono tabular-nums">{formatTimeDisplay(a.morningTime)}</td>
                            <td className="py-2 px-3 font-mono tabular-nums">{formatTimeDisplay(a.eveningTime)}</td>
                            <td className="py-2 px-3 text-[11px] font-mono tabular-nums whitespace-nowrap">
                              <div className="space-y-0.5">
                                {a.morningTime && (
                                  <div className={getLocationStatusColorClass(a.morningLocationStatus)}>
                                    In: {formatPunchLocationLabel(a.morningLocationStatus, a.morningDistanceM)}
                                  </div>
                                )}
                                {a.eveningTime && (
                                  <div className={getLocationStatusColorClass(a.eveningLocationStatus)}>
                                    Out: {formatPunchLocationLabel(a.eveningLocationStatus, a.eveningDistanceM)}
                                  </div>
                                )}
                                {!a.morningTime && !a.eveningTime && <span className="text-slate-400">—</span>}
                              </div>
                            </td>
                            <td className={cn('py-2 px-3 font-medium', getClassificationColorClass(a.classification))}>{a.classification}</td>
                            <td className="py-2 px-3 text-slate-500">{a.notes || '—'}</td>
                            {canCorrectMemberAttendance(
                              { role: viewerRole, department: viewerDepartment },
                              { role: detail.member.role, department: detail.member.department },
                            ) && (
                              <td className="py-2 px-3 text-right">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setAttPrefill({
                                      date: a.date,
                                      morningTime: a.morningTime || '',
                                      eveningTime: a.eveningTime || '',
                                      notes: a.notes || '',
                                    })
                                  }
                                >
                                  Correct
                                </Button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            <div>
              <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-2">
                Leave Records (Read-Only · {detail.leaves.length})
              </h4>
              {detail.leaves.length === 0 ? (
                <p className="text-slate-500">No leave records logged by this teammate.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                      <tr>
                        <th className="py-2 px-3 font-medium">Dates</th>
                        <th className="py-2 px-3 font-medium">Type</th>
                        <th className="py-2 px-3 font-medium text-right">Days</th>
                        <th className="py-2 px-3 font-medium text-right">LOP</th>
                        <th className="py-2 px-3 font-medium">Status</th>
                        <th className="py-2 px-3 font-medium">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {detail.leaves.map((l) => (
                        <tr key={l.id}>
                          <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">
                            {l.startDate}{l.endDate !== l.startDate ? ` → ${l.endDate}` : ''}
                          </td>
                          <td className="py-2 px-3 font-semibold">{l.leaveType}</td>
                          <td className="py-2 px-3 font-mono text-right">{formatNumber(l.totalDays)}</td>
                          <td className="py-2 px-3 font-mono text-right">{formatNumber(l.lopDays)}</td>
                          <td className="py-2 px-3">{l.status}</td>
                          <td className="py-2 px-3 text-slate-500">{l.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {detail.odApplications.length > 0 && (
              <div>
                <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-2">
                  On Duty (OD) Records (Read-Only · {detail.odApplications.length})
                </h4>
                <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                      <tr>
                        <th className="py-2 px-3 font-medium">Dates</th>
                        <th className="py-2 px-3 font-medium">Organization</th>
                        <th className="py-2 px-3 font-medium">Status</th>
                        <th className="py-2 px-3 font-medium">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {detail.odApplications.map((o) => (
                        <tr key={o.id}>
                          <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">
                            {o.date}{o.endDate !== o.date ? ` → ${o.endDate}` : ''}
                          </td>
                          <td className="py-2 px-3">{o.organization}</td>
                          <td className="py-2 px-3">{o.status}</td>
                          <td className="py-2 px-3 text-slate-500">{o.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
              <span>This drill-down is read-only. Teammates manage their own attendance and leaves.</span>
              <Button variant="secondary" size="sm" onClick={() => setDetailOpen(false)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
