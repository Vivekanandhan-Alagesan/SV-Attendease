import React, { useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  exportToCsv,
  exportToExcel,
  exportToPdf,
  type ExportTablePayload,
} from '../lib/export-utils';
import { cn, formatNumber, formatPayCycleRange, formatTimeDisplay, getPayCycleRange } from '../lib/utils';
import type { BootstrapPayload } from '../shared/types';
import { Button, EmptyState, Field, Input, Panel, SectionHeader, Select } from './ui/Primitives';
import { toast } from 'sonner';

export function HistoryView({ data }: { data: BootstrapPayload }) {
  const [tab, setTab] = useState<'ledger' | 'attendance' | 'audit'>('ledger');
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();

  const filteredTx = useMemo(
    () =>
      data.transactions.filter(
        (t) =>
          !q ||
          t.description.toLowerCase().includes(q) ||
          t.leaveType.toLowerCase().includes(q) ||
          t.date.includes(q) ||
          t.cycleKey.toLowerCase().includes(q),
      ),
    [data.transactions, q],
  );

  const filteredAtt = useMemo(
    () =>
      data.attendance.filter(
        (a) =>
          !q ||
          a.date.includes(q) ||
          a.classification.toLowerCase().includes(q) ||
          a.notes.toLowerCase().includes(q),
      ),
    [data.attendance, q],
  );

  const filteredAudit = useMemo(
    () =>
      data.auditLogs.filter(
        (a) =>
          !q ||
          a.summary.toLowerCase().includes(q) ||
          a.entityType.toLowerCase().includes(q) ||
          a.action.toLowerCase().includes(q),
      ),
    [data.auditLogs, q],
  );

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Attendance & Leave History"
        subtitle="Complete transaction ledger, punch log, and immutable audit trail of every edit and recalculation."
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
          {([
            ['ledger', 'Leave Ledger'],
            ['attendance', 'Attendance Log'],
            ['audit', 'Audit Trail'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                'px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap',
                tab === key
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <Input
          placeholder="Search date, type, reason..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="sm:w-64"
        />
      </div>

      <Panel className="overflow-hidden">
        {tab === 'ledger' && (
          filteredTx.length === 0 ? (
            <EmptyState title="No ledger transactions found" description="Leave allocations, deductions, LOP records, and cycle expiries appear here automatically." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Date</th>
                    <th className="py-2.5 px-4 font-medium">Cycle</th>
                    <th className="py-2.5 px-4 font-medium">Type</th>
                    <th className="py-2.5 px-4 font-medium">Kind</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-4 font-medium">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredTx.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">{t.date}</td>
                      <td className="py-2.5 px-4 font-mono text-[11px] whitespace-nowrap">{t.cycleKey}</td>
                      <td className="py-2.5 px-4 font-semibold">{t.leaveType}</td>
                      <td className="py-2.5 px-4 text-slate-500">{t.transactionKind}</td>
                      <td className={`py-2.5 px-4 font-mono tabular-nums text-right font-semibold ${t.leaveType === 'LOP' ? 'text-rose-600' : t.amount < 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                        {t.amount > 0 ? `+${formatNumber(t.amount)}` : formatNumber(t.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{t.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'attendance' && (
          filteredAtt.length === 0 ? (
            <EmptyState title="No matching attendance records" description="Try clearing the search filter or log daily attendance." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Date</th>
                    <th className="py-2.5 px-4 font-medium">Morning</th>
                    <th className="py-2.5 px-4 font-medium">Evening</th>
                    <th className="py-2.5 px-4 font-medium">Classification</th>
                    <th className="py-2.5 px-4 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredAtt.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2.5 px-4 font-mono tabular-nums">{a.date}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums">{formatTimeDisplay(a.morningTime)}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums">{formatTimeDisplay(a.eveningTime)}</td>
                      <td className="py-2.5 px-4 font-medium">{a.classification}</td>
                      <td className="py-2.5 px-4 text-slate-500">{a.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'audit' && (
          filteredAudit.length === 0 ? (
            <EmptyState title="No audit logs yet" description="Every attendance edit, leave change, holiday override, and policy update is logged permanently." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Timestamp</th>
                    <th className="py-2.5 px-4 font-medium">Entity</th>
                    <th className="py-2.5 px-4 font-medium">Action</th>
                    <th className="py-2.5 px-4 font-medium">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredAudit.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap text-[11px] text-slate-500">
                        {dayjs(l.createdAt).format('DD MMM YYYY HH:mm')}
                      </td>
                      <td className="py-2.5 px-4 font-medium whitespace-nowrap">{l.entityType} #{l.entityId}</td>
                      <td className="py-2.5 px-4 font-mono text-[11px] whitespace-nowrap">{l.action}</td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{l.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </Panel>
    </div>
  );
}

type ReportType =
  | 'monthly_attendance'
  | 'annual_attendance'
  | 'el_utilization'
  | 'cl_utilization'
  | 'lop'
  | 'half_day'
  | 'late_arrival'
  | 'od'
  | 'comp_off'
  | 'holiday';

const REPORT_OPTIONS: Array<{ value: ReportType; label: string }> = [
  { value: 'monthly_attendance', label: '1. Monthly Attendance Report' },
  { value: 'annual_attendance', label: '2. Annual Attendance Report' },
  { value: 'el_utilization', label: '3. EL Utilization Report' },
  { value: 'cl_utilization', label: '4. CL Utilization Report' },
  { value: 'lop', label: '5. LOP Report' },
  { value: 'half_day', label: '6. Half-Day Deduction Report' },
  { value: 'late_arrival', label: '7. Late Arrival Report' },
  { value: 'od', label: '8. OD Report' },
  { value: 'comp_off', label: '9. Comp-Off Report' },
  { value: 'holiday', label: '10. Holiday Report' },
];

export function ReportsView({ data }: { data: BootstrapPayload }) {
  const [reportType, setReportType] = useState<ReportType>('monthly_attendance');
  const [startDate, setStartDate] = useState(() => dayjs(data.currentDate).startOf('year').format('YYYY-MM-DD'));
  const [endDate, setEndDate] = useState(() => dayjs(data.currentDate).endOf('year').format('YYYY-MM-DD'));

  const payload = useMemo<ExportTablePayload>(() => {
    const inRange = (d: string) => d >= startDate && d <= endDate;
    const sub = `${data.settings.institutionName} · ${data.settings.employeeName || data.user.email} (${data.settings.employeeId}) · ${startDate} to ${endDate}`;

    switch (reportType) {
      case 'monthly_attendance': {
        const rows = data.attendance
          .filter((a) => inRange(a.date))
          .map((a) => [a.date, a.morningTime || '—', a.morningStatus || '—', a.eveningTime || '—', a.eveningStatus || '—', a.classification, a.notes || '']);
        return {
          title: 'Monthly Attendance Report',
          subtitle: sub,
          fileName: `attendance-report-${startDate}-to-${endDate}`,
          columns: ['Date', 'Morning', 'Morning Status', 'Evening', 'Evening Status', 'Classification', 'Notes'],
          rows,
        };
      }
      case 'annual_attendance': {
        const rows = data.monthlySummaries
          .filter((m) => {
            const range = getPayCycleRange(m.monthKey);
            return range.startDate <= endDate && range.endDate >= startDate;
          })
          .map((m) => [
            `${m.monthKey} (${formatPayCycleRange(m.monthKey)})`,
            m.presentDays,
            m.odDays,
            m.holidayDays,
            m.elUsed,
            Number((m.clFullUsed + m.clHalfDeductions).toFixed(2)),
            m.lopDays,
            m.grace1Count,
            m.grace2Count,
            m.lateCount,
          ]);
        return {
          title: 'Annual Attendance Summary Report',
          subtitle: sub,
          fileName: `annual-attendance-${startDate}-to-${endDate}`,
          columns: ['Pay Cycle (26th–25th)', 'Present', 'OD', 'Holidays', 'EL', 'CL', 'LOP', 'Grace 1', 'Grace 2', 'Late'],
          rows,
        };
      }
      case 'el_utilization': {
        const rows = data.transactions
          .filter((t) => t.leaveType === 'EL' && inRange(t.date))
          .map((t) => [t.date, t.cycleKey, t.transactionKind, t.amount, t.description]);
        return {
          title: 'Earned Leave (EL) Utilization Report',
          subtitle: sub,
          fileName: `el-utilization-${startDate}-to-${endDate}`,
          columns: ['Date', 'Cycle', 'Type', 'Days', 'Description'],
          rows,
        };
      }
      case 'cl_utilization': {
        const rows = data.transactions
          .filter((t) => t.leaveType === 'CL' && inRange(t.date))
          .map((t) => [t.date, t.cycleKey, t.transactionKind, t.amount, t.description]);
        return {
          title: 'Casual Leave (CL) Utilization Report',
          subtitle: sub,
          fileName: `cl-utilization-${startDate}-to-${endDate}`,
          columns: ['Date', 'Cycle', 'Type', 'Days', 'Description'],
          rows,
        };
      }
      case 'lop': {
        const rows = data.transactions
          .filter((t) => t.leaveType === 'LOP' && inRange(t.date))
          .map((t) => [t.date, t.cycleKey, t.sourceType, t.amount, t.description]);
        return {
          title: 'Loss of Pay (LOP) Report',
          subtitle: sub,
          fileName: `lop-report-${startDate}-to-${endDate}`,
          columns: ['Date', 'Cycle', 'Source', 'LOP Days', 'Description'],
          rows,
        };
      }
      case 'half_day': {
        const rows = data.halfDayDeductions
          .filter((d) => inRange(d.date))
          .map((d) => [d.date, d.sourceType, d.amount, d.deductedFrom, d.clAmount, d.lopAmount, d.reason]);
        return {
          title: 'Half-Day Deduction Report',
          subtitle: sub,
          fileName: `half-day-report-${startDate}-to-${endDate}`,
          columns: ['Date', 'Source', 'Total', 'Deducted From', 'CL Amount', 'LOP Amount', 'Reason'],
          rows,
        };
      }
      case 'late_arrival': {
        const rows = data.lateArrivals
          .filter((l) => inRange(l.date))
          .map((l) => [l.date, l.arrivalTime, l.category, l.sequenceNumber, l.minutesLate, l.penaltyTriggered ? 'Yes' : 'No', l.penaltyAppliedTo || '—']);
        return {
          title: 'Late Arrival & Grace Allowance Report',
          subtitle: sub,
          fileName: `late-arrival-report-${startDate}-to-${endDate}`,
          columns: ['Date', 'Arrival', 'Category', 'Seq #', 'Min Late', 'Penalty', 'Applied To'],
          rows,
        };
      }
      case 'od': {
        const rows = data.odApplications
          .filter((o) => inRange(o.date))
          .map((o) => [o.date, o.endDate, o.organization, o.location, o.status, o.approvalReference || '—', o.reason]);
        return {
          title: 'On Duty (OD) Report',
          subtitle: sub,
          fileName: `od-report-${startDate}-to-${endDate}`,
          columns: ['Start', 'End', 'Organization', 'Location', 'Status', 'Ref #', 'Reason'],
          rows,
        };
      }
      case 'comp_off': {
        const rows = data.compOffTransactions
          .filter((c) => inRange(c.workDate))
          .map((c) => [c.workDate, c.transactionType, c.days, c.status, c.expiryDate || '—', c.reason]);
        return {
          title: 'Compensatory Off (Comp-Off) Report',
          subtitle: sub,
          fileName: `comp-off-report-${startDate}-to-${endDate}`,
          columns: ['Date', 'Type', 'Days', 'Status', 'Expiry', 'Reason'],
          rows,
        };
      }
      case 'holiday': {
        const rows = data.holidays
          .filter((h) => inRange(h.date))
          .map((h) => [h.date, h.name, h.category, h.isWorkingOverride ? 'Working Override' : 'Holiday', h.reason || '—']);
        return {
          title: 'Holiday & Override Report',
          subtitle: sub,
          fileName: `holiday-report-${startDate}-to-${endDate}`,
          columns: ['Date', 'Name', 'Category', 'Type', 'Reason'],
          rows,
        };
      }
    }
  }, [data, reportType, startDate, endDate]);

  const handleExcel = async () => {
    try {
      await exportToExcel(payload);
      toast.success('Excel report downloaded.');
    } catch {
      toast.error('Failed to export Excel report.');
    }
  };

  const chartData = data.monthlySummaries.map((m) => ({
    month: m.monthKey,
    Present: m.presentDays,
    OD: m.odDays,
    Leaves: Number((m.elUsed + m.clFullUsed + m.clHalfDeductions).toFixed(1)),
    LOP: m.lopDays,
  }));

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Reports & Analytics"
        subtitle="Generate all 10 institutional attendance and leave reports with date-range filtering and PDF, Excel, or CSV exports."
      />

      <Panel className="p-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <Field label="Report Type">
            <Select value={reportType} onChange={(e) => setReportType(e.target.value as ReportType)}>
              {REPORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="From Date">
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="To Date">
            <Input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <Button variant="primary" size="sm" onClick={() => { exportToPdf(payload); toast.success('PDF report downloaded.'); }}>
            <Download className="w-3.5 h-3.5" /> Export PDF
          </Button>
          <Button variant="secondary" size="sm" onClick={handleExcel}>
            <Download className="w-3.5 h-3.5" /> Export Excel
          </Button>
          <Button variant="secondary" size="sm" onClick={() => { exportToCsv(payload); toast.success('CSV report downloaded.'); }}>
            <Download className="w-3.5 h-3.5" /> Export CSV
          </Button>
          <span className="text-xs text-slate-500 ml-auto font-mono tabular-nums">
            {payload.rows.length} rows matched
          </span>
        </div>
      </Panel>

      <Panel className="p-5">
        <h3 className="text-sm font-semibold mb-3">Monthly Attendance vs. Leave Overview</h3>
        <div className="h-[230px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
              <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
              <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12 }} />
              <Bar dataKey="Present" fill="#059669" radius={[4, 4, 0, 0]} />
              <Bar dataKey="OD" fill="#7c3aed" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Leaves" fill="#2563eb" radius={[4, 4, 0, 0]} />
              <Bar dataKey="LOP" fill="#e11d48" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">{payload.title}</h3>
        </div>
        {payload.rows.length === 0 ? (
          <EmptyState
            title="No rows for the selected date range"
            description="Widen the date range or record attendance/leave data to populate this report."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                <tr>
                  {payload.columns.map((col) => (
                    <th key={col} className="py-2.5 px-4 font-medium whitespace-nowrap">{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payload.rows.map((r, idx) => (
                  <tr key={idx}>
                    {r.map((cell, ci) => (
                      <td key={ci} className="py-2.5 px-4 tabular-nums whitespace-nowrap max-w-[260px] truncate">
                        {String(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
