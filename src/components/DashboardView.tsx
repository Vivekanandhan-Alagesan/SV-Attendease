import React, { useEffect, useState } from 'react';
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
  formatDateShort,
  formatDayName,
  formatMonthLabel,
  formatNumber,
  formatPayCycleRange,
  formatTimeDisplay,
  getClassificationColorClass,
  getCountdownToTime,
} from '../lib/utils';
import type { BootstrapPayload, HolidayDTO, NavModule } from '../shared/types';
import { CalendarPanel } from './CalendarPanel';
import { Button, MetricTile, Panel, SectionHeader } from './ui/Primitives';

export function DashboardView({
  data,
  onNavigate,
  onQuickMorning,
  onQuickEvening,
  onOpenApplyLeave,
  onOpenApplyOd,
  onOpenMarkHoliday,
  onEditAttendance,
  onSaveHoliday,
}: {
  data: BootstrapPayload;
  onNavigate: (m: NavModule) => void;
  onQuickMorning: () => void;
  onQuickEvening: () => void;
  onOpenApplyLeave: () => void;
  onOpenApplyOd: () => void;
  onOpenMarkHoliday: () => void;
  onEditAttendance: (p: { date: string; morningTime: string | null; eveningTime: string | null; notes: string }) => Promise<void>;
  onSaveHoliday: (p: Omit<HolidayDTO, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
}) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const todayRecord = data.attendance.find((a) => a.date === data.currentDate);
  const eveningCountdown = getCountdownToTime(data.settings.eveningStandardTime, now);
  const stats = data.dashboardStats;

  const nextAction = !todayRecord?.morningTime
    ? `Mark Morning Attendance (Standard ${formatTimeDisplay(data.settings.morningStandardTime)})`
    : !todayRecord?.eveningTime
      ? eveningCountdown.isOpen
        ? 'Mark Evening Checkout'
        : `Evening window opens at ${formatTimeDisplay(data.settings.eveningStandardTime)}`
      : 'Today’s attendance is complete';

  const limitPct =
    stats.monthlyLeaveLimit > 0
      ? Math.min(100, Math.round((stats.monthlyLeaveUsed / stats.monthlyLeaveLimit) * 100))
      : 0;

  const chartData = data.monthlySummaries.slice(-6).map((m) => ({
    month: m.monthKey.slice(5) + '/' + m.monthKey.slice(2, 4),
    EL: m.elUsed,
    CL: Number((m.clFullUsed + m.clHalfDeductions).toFixed(1)),
    LOP: m.lopDays,
  }));

  return (
    <div className="space-y-8">
      {/* Today's Attendance Hero Widget */}
      <Panel className="p-5 sm:p-6">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {formatDateShort(data.currentDate)} · {formatDayName(data.currentDate)} · {data.settings.institutionName}
            </div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
              {todayRecord?.classification && todayRecord.classification !== 'Not Marked'
                ? todayRecord.classification
                : 'Attendance Pending'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              {nextAction}
              {!eveningCountdown.isOpen && todayRecord?.morningTime && !todayRecord?.eveningTime && (
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 ml-2">
                  ({eveningCountdown.label})
                </span>
              )}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-5 xl:gap-8 text-xs shrink-0 border-t xl:border-t-0 xl:border-l border-slate-100 dark:border-slate-800 pt-4 xl:pt-0 xl:pl-8">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Morning Punch</div>
              <div className="text-base font-mono font-semibold tabular-nums mt-0.5">
                {formatTimeDisplay(todayRecord?.morningTime)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {todayRecord?.morningStatus || 'Not Marked'}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Evening Punch</div>
              <div className="text-base font-mono font-semibold tabular-nums mt-0.5">
                {formatTimeDisplay(todayRecord?.eveningTime)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {todayRecord?.eveningStatus || (eveningCountdown.isOpen ? 'Window Open' : eveningCountdown.label)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Current Time</div>
              <div className="text-base font-mono font-semibold tabular-nums mt-0.5">
                {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </div>
              <div className={`text-[11px] font-medium mt-0.5 ${getClassificationColorClass(todayRecord?.classification || '')}`}>
                {todayRecord?.classification || 'Unmarked'}
              </div>
            </div>
          </div>
        </div>

        {/* All 6 Required Action Buttons */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 mt-6 pt-5 border-t border-slate-100 dark:border-slate-800">
          <Button variant="primary" size="sm" className="justify-center min-h-[40px] sm:min-h-0" onClick={onQuickMorning}>
            Mark Morning
          </Button>
          <Button variant="secondary" size="sm" className="justify-center min-h-[40px] sm:min-h-0" onClick={onQuickEvening}>
            Mark Evening
          </Button>
          <Button variant="secondary" size="sm" className="justify-center min-h-[40px] sm:min-h-0" onClick={onOpenApplyLeave}>
            Apply Leave
          </Button>
          <Button variant="secondary" size="sm" className="justify-center min-h-[40px] sm:min-h-0" onClick={onOpenApplyOd}>
            Apply OD
          </Button>
          <Button variant="secondary" size="sm" className="justify-center min-h-[40px] sm:min-h-0" onClick={onOpenMarkHoliday}>
            Mark Holiday
          </Button>
          <Button variant="ghost" size="sm" className="justify-center min-h-[40px] sm:min-h-0" onClick={() => onNavigate('history')}>
            View History
          </Button>
        </div>
      </Panel>

      {/* Leave Balance Cards */}
      <section>
        <SectionHeader
          title="Leave Balances"
          subtitle={`EL cycle ${formatDateShort(data.activeElCycle.startDate)} – ${formatDateShort(data.activeElCycle.endDate)} · CL cycle ${formatDateShort(data.activeClCycle.startDate)} – ${formatDateShort(data.activeClCycle.endDate)}`}
        />
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <MetricTile
            label="Available EL"
            value={formatNumber(stats.availableEl)}
            subtext={`of ${data.activeElCycle.entitlement} · Full-day only`}
            accentClass="text-blue-700 dark:text-blue-400"
          />
          <MetricTile
            label="Available CL"
            value={formatNumber(stats.availableCl)}
            subtext={`of ${data.activeClCycle.entitlement} · Full & half-day`}
            accentClass="text-amber-700 dark:text-amber-400"
          />
          <MetricTile
            label="Used EL"
            value={formatNumber(stats.usedEl)}
            subtext={data.activeElCycle.cycleKey}
          />
          <MetricTile
            label="Used CL"
            value={formatNumber(stats.usedCl)}
            subtext={`${formatNumber(data.activeClCycle.halfDayDeductions)} half-day deductions`}
          />
          <MetricTile
            label="Total LOP"
            value={formatNumber(stats.totalLop)}
            subtext="Loss of Pay days"
            accentClass={stats.totalLop > 0 ? 'text-rose-700 dark:text-rose-400' : undefined}
          />
          <MetricTile
            label="Available Comp-Off"
            value={formatNumber(stats.availableCompOff)}
            subtext={`${data.compOffSummary.pending} pending credit`}
            accentClass="text-teal-700 dark:text-teal-400"
          />
        </div>
      </section>

      {/* Attendance Cards */}
      <section>
        <SectionHeader
          title="Attendance & Grace Allowances"
          subtitle={`Grace counters reset each pay cycle (26th–25th) · Standard ${formatTimeDisplay(data.settings.morningStandardTime)}`}
        />
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          <MetricTile label="Present Days" value={stats.totalPresentDays} accentClass="text-emerald-700 dark:text-emerald-400" />
          <MetricTile label="Absent / LOP" value={formatNumber(stats.totalAbsentDays)} accentClass={stats.totalAbsentDays > 0 ? 'text-rose-700 dark:text-rose-400' : undefined} />
          <MetricTile label="Half Days" value={stats.totalHalfDays} accentClass="text-orange-700 dark:text-orange-400" />
          <MetricTile label="Late Arrivals" value={stats.lateArrivalCount} subtext={`After ${formatTimeDisplay(data.settings.grace2EndTime)}`} />
          <MetricTile
            label={`${formatTimeDisplay(data.settings.grace1EndTime)} Grace`}
            value={`${stats.remainingGrace1}/${data.settings.grace1MonthlyLimit}`}
            subtext="Remaining"
            accentClass={stats.remainingGrace1 === 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}
          />
          <MetricTile
            label={`${formatTimeDisplay(data.settings.grace2EndTime)} Grace`}
            value={`${stats.remainingGrace2}/${data.settings.grace2MonthlyLimit}`}
            subtext="Remaining"
            accentClass={stats.remainingGrace2 === 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}
          />
          <MetricTile label="OD Days" value={stats.odDays} accentClass="text-violet-700 dark:text-violet-400" />
          <MetricTile label="Holidays" value={stats.holidaysInMonth} subtext={formatPayCycleRange(data.currentMonthKey)} />
        </div>
      </section>

      {/* Monthly Overview + Chart */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Panel className="p-5 flex flex-col justify-between gap-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Pay Cycle · {formatMonthLabel(data.currentMonthKey)}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {formatPayCycleRange(data.currentMonthKey)} · Combined EL and CL limit.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-300">Monthly Leave Limit</span>
              <span className="font-mono tabular-nums font-semibold">
                {formatNumber(stats.monthlyLeaveUsed)} / {formatNumber(stats.monthlyLeaveLimit)} days ({limitPct}%)
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  stats.monthlyLop > 0
                    ? 'bg-rose-600'
                    : limitPct >= 75
                      ? 'bg-amber-500'
                      : 'bg-blue-600'
                }`}
                style={{ width: `${limitPct}%` }}
              />
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-y-3 gap-x-4 text-xs pt-3 border-t border-slate-100 dark:border-slate-800">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Attendance Rate</dt>
              <dd className="font-mono tabular-nums text-base font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                {stats.monthlyAttendancePercent}%
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">EL Used (Month)</dt>
              <dd className="font-mono tabular-nums text-base font-semibold mt-0.5">
                {formatNumber(stats.monthlyElUsed)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">CL Used (Month)</dt>
              <dd className="font-mono tabular-nums text-base font-semibold mt-0.5">
                {formatNumber(stats.monthlyClUsed)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Half-Day CL Deductions</dt>
              <dd className="font-mono tabular-nums text-base font-semibold mt-0.5">
                {formatNumber(stats.monthlyHalfDayClDeductions)}
              </dd>
            </div>
            <div className="col-span-2 flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
              <dt className="text-slate-500 dark:text-slate-400">Monthly LOP</dt>
              <dd className={`font-mono tabular-nums font-semibold ${stats.monthlyLop > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-200'}`}>
                {formatNumber(stats.monthlyLop)} day(s)
              </dd>
            </div>
          </dl>
        </Panel>

        <Panel className="p-5 lg:col-span-2 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Leave &amp; LOP Trend
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Monthly comparison of EL, CL (incl. half-day deductions), and LOP days.
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('reports')}>
              Open Reports
            </Button>
          </div>
          <div className="h-[240px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={true} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #cbd5e1',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="EL" fill="#2563eb" radius={[4, 4, 0, 0]} />
                <Bar dataKey="CL" fill="#d97706" radius={[4, 4, 0, 0]} />
                <Bar dataKey="LOP" fill="#e11d48" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </section>

      {/* Interactive Monthly Calendar */}
      <section>
        <SectionHeader
          title="Attendance & Leave Calendar"
          subtitle="Click any date to inspect punch records, deductions, holiday reasons, OD, or Comp-Off details."
        />
        <CalendarPanel
          data={data}
          onEditAttendance={onEditAttendance}
          onSaveHoliday={onSaveHoliday}
        />
      </section>
    </div>
  );
}
