import React, { useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { ChevronLeft, ChevronRight, Edit3 } from 'lucide-react';
import { checkDayHoliday } from '../lib/policy-engine';
import {
  cn,
  formatDateShort,
  formatNumber,
  formatTimeDisplay,
  getCalendarDayTone,
} from '../lib/utils';
import type { BootstrapPayload, HolidayDTO } from '../shared/types';
import { Button, Field, Input, Modal, Panel, Select, Textarea } from './ui/Primitives';

interface DaySummary {
  date: string;
  tone: 'present' | 'el' | 'cl' | 'lop' | 'halfday' | 'od' | 'holiday' | 'compoff' | 'none';
  shortLabel: string;
  classification: string;
  holidayInfo: ReturnType<typeof checkDayHoliday>;
  attendance?: BootstrapPayload['attendance'][number];
  leaves: BootstrapPayload['leaves'];
  ods: BootstrapPayload['odApplications'];
  deductions: BootstrapPayload['halfDayDeductions'];
  compOffs: BootstrapPayload['compOffTransactions'];
  late?: BootstrapPayload['lateArrivals'][number];
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LEGEND = [
  { tone: 'present', label: 'Present' },
  { tone: 'el', label: 'EL' },
  { tone: 'cl', label: 'CL' },
  { tone: 'lop', label: 'LOP' },
  { tone: 'halfday', label: 'Half-Day' },
  { tone: 'od', label: 'OD' },
  { tone: 'holiday', label: 'Holiday / Off' },
  { tone: 'compoff', label: 'Comp-Off' },
];

export function CalendarPanel({
  data,
  onEditAttendance,
  onSaveHoliday,
  defaultView = 'monthly',
}: {
  data: BootstrapPayload;
  onEditAttendance: (payload: { date: string; morningTime: string | null; eveningTime: string | null; notes: string }) => Promise<void>;
  onSaveHoliday: (payload: Omit<HolidayDTO, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  defaultView?: 'monthly' | 'quarterly' | 'yearly';
}) {
  const [viewMode, setViewMode] = useState<'monthly' | 'quarterly' | 'yearly'>(defaultView);
  const [anchor, setAnchor] = useState(() => dayjs(data.currentDate));
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [editingAtt, setEditingAtt] = useState(false);
  const [editingHol, setEditingHol] = useState(false);
  const [saving, setSaving] = useState(false);

  const [attForm, setAttForm] = useState({ morningTime: '', eveningTime: '', notes: '' });
  const [holForm, setHolForm] = useState({
    name: '',
    reason: '',
    category: 'Institutional Holiday' as HolidayDTO['category'],
    isWorkingOverride: false,
  });

  const holidayMap = useMemo(() => {
    const map = new Map<string, HolidayDTO>();
    for (const h of data.holidays) map.set(h.date, h);
    return map;
  }, [data.holidays]);

  const attMap = useMemo(() => {
    const map = new Map<string, BootstrapPayload['attendance'][number]>();
    for (const a of data.attendance) map.set(a.date, a);
    return map;
  }, [data.attendance]);

  const lateMap = useMemo(() => {
    const map = new Map<string, BootstrapPayload['lateArrivals'][number]>();
    for (const l of data.lateArrivals) map.set(l.date, l);
    return map;
  }, [data.lateArrivals]);

  const getDaySummary = (dateStr: string): DaySummary => {
    const holidayInfo = checkDayHoliday(dateStr, data.settings, holidayMap);
    const attendance = attMap.get(dateStr);
    const late = lateMap.get(dateStr);
    const leaves = data.leaves.filter(
      (l) => l.status === 'Approved' && dateStr >= l.startDate && dateStr <= l.endDate,
    );
    const ods = data.odApplications.filter(
      (o) => dateStr >= o.date && dateStr <= (o.endDate || o.date),
    );
    const deductions = data.halfDayDeductions.filter((d) => d.date === dateStr);
    const compOffs = data.compOffTransactions.filter((c) => c.workDate === dateStr);

    let tone: DaySummary['tone'] = 'none';
    let shortLabel = '';
    let classification = attendance?.classification || 'Not Marked';

    const approvedOd = ods.find((o) => o.status === 'Approved');
    if (approvedOd) {
      tone = 'od';
      shortLabel = 'OD';
      classification = 'OD';
    } else if (leaves.some((l) => l.leaveType === 'COMP_OFF')) {
      tone = 'compoff';
      shortLabel = 'CO';
      classification = 'Comp-Off';
    } else if (attendance?.workedOnHoliday) {
      tone = 'compoff';
      shortLabel = 'CO+';
      classification = 'Comp-Off Worked';
    } else if (holidayInfo.isHoliday) {
      tone = 'holiday';
      shortLabel = holidayInfo.isWeeklyOff ? 'Off' : 'Hol';
      classification = holidayInfo.isWeeklyOff ? 'Weekly Off' : 'Holiday';
    } else if (leaves.some((l) => l.leaveType === 'EL' && l.durationType === 'FULL')) {
      const lv = leaves.find((l) => l.leaveType === 'EL')!;
      if (lv.lopDays >= lv.totalDays && lv.totalDays > 0) {
        tone = 'lop';
        shortLabel = 'LOP';
        classification = 'LOP';
      } else {
        tone = 'el';
        shortLabel = 'EL';
        classification = 'Full-Day Leave (EL)';
      }
    } else if (leaves.some((l) => l.leaveType === 'CL' && l.durationType === 'FULL')) {
      const lv = leaves.find((l) => l.leaveType === 'CL')!;
      if (lv.lopDays >= lv.totalDays && lv.totalDays > 0) {
        tone = 'lop';
        shortLabel = 'LOP';
        classification = 'LOP';
      } else {
        tone = 'cl';
        shortLabel = 'CL';
        classification = 'Full-Day Leave (CL)';
      }
    } else if (
      classification === 'LOP' ||
      (deductions.length > 0 && deductions.every((d) => d.deductedFrom === 'LOP'))
    ) {
      tone = 'lop';
      shortLabel = 'LOP';
    } else if (
      classification === 'Half-Day Present' ||
      classification === 'Half-Day Absent' ||
      classification === 'Late Arrival' ||
      leaves.some((l) => l.durationType === 'HALF') ||
      deductions.length > 0
    ) {
      tone = 'halfday';
      shortLabel = 'HD';
    } else if (classification === 'Present' || classification === 'Present with Grace') {
      tone = 'present';
      shortLabel = classification === 'Present with Grace' ? 'P*' : 'P';
    }

    return {
      date: dateStr,
      tone,
      shortLabel,
      classification,
      holidayInfo,
      attendance,
      leaves,
      ods,
      deductions,
      compOffs,
      late,
    };
  };

  const openDate = (dateStr: string) => {
    const info = getDaySummary(dateStr);
    setSelectedDate(dateStr);
    setEditingAtt(false);
    setEditingHol(false);
    setAttForm({
      morningTime: info.attendance?.morningTime || '',
      eveningTime: info.attendance?.eveningTime || '',
      notes: info.attendance?.notes || '',
    });
    const explicit = holidayMap.get(dateStr);
    setHolForm({
      name: explicit?.name || info.holidayInfo.name || '',
      reason: explicit?.reason || info.holidayInfo.reason || '',
      category: (explicit?.category || 'Sudden Holiday') as HolidayDTO['category'],
      isWorkingOverride: explicit?.isWorkingOverride || false,
    });
  };

  const stepPeriod = (dir: -1 | 1) => {
    if (viewMode === 'monthly') setAnchor((a) => a.add(dir, 'month'));
    else if (viewMode === 'quarterly') setAnchor((a) => a.add(dir * 3, 'month'));
    else setAnchor((a) => a.add(dir, 'year'));
  };

  const monthsToRender = useMemo(() => {
    if (viewMode === 'monthly') return [anchor.startOf('month')];
    if (viewMode === 'quarterly') {
      const qStart = Math.floor(anchor.month() / 3) * 3;
      return [0, 1, 2].map((i) => anchor.month(qStart + i).startOf('month'));
    }
    return Array.from({ length: 12 }, (_, i) => anchor.month(i).startOf('month'));
  }, [anchor, viewMode]);

  const periodTitle = useMemo(() => {
    if (viewMode === 'monthly') return anchor.format('MMMM YYYY');
    if (viewMode === 'quarterly') {
      const q = Math.floor(anchor.month() / 3) + 1;
      return `Q${q} ${anchor.year()}`;
    }
    return anchor.format('YYYY');
  }, [anchor, viewMode]);

  const activeSummary = selectedDate ? getDaySummary(selectedDate) : null;

  const handleSaveAtt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate) return;
    setSaving(true);
    try {
      await onEditAttendance({
        date: selectedDate,
        morningTime: attForm.morningTime || null,
        eveningTime: attForm.eveningTime || null,
        notes: attForm.notes,
      });
      setEditingAtt(false);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveHol = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate) return;
    setSaving(true);
    try {
      await onSaveHoliday({
        date: selectedDate,
        name: holForm.name.trim() || (holForm.isWorkingOverride ? 'Working Day Override' : 'Special Holiday'),
        reason: holForm.reason.trim(),
        category: holForm.category,
        isWorkingOverride: holForm.isWorkingOverride,
      });
      setEditingHol(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel className="p-4 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => stepPeriod(-1)}
            aria-label="Previous period"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-sm sm:text-base font-semibold min-w-[140px] text-center tabular-nums">
            {periodTitle}
          </span>
          <button
            type="button"
            onClick={() => stepPeriod(1)}
            aria-label="Next period"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <Button variant="ghost" size="sm" onClick={() => setAnchor(dayjs(data.currentDate))}>
            Today
          </Button>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start sm:self-auto">
          {(['monthly', 'quarterly', 'yearly'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              className={cn(
                'px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize cursor-pointer whitespace-nowrap',
                viewMode === mode
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100',
              )}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {/* Color-coded legend with explicit labels */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mb-4 pb-3 border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
        {LEGEND.map((item) => (
          <span key={item.tone} className="inline-flex items-center gap-1.5">
            <span
              className={cn(
                'inline-block w-3 h-3 rounded-sm border',
                getCalendarDayTone(item.tone),
              )}
            />
            {item.label}
          </span>
        ))}
      </div>

      <div
        className={cn(
          viewMode === 'monthly' && 'grid grid-cols-1',
          viewMode === 'quarterly' && 'grid grid-cols-1 lg:grid-cols-3 gap-5',
          viewMode === 'yearly' && 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4',
        )}
      >
        {monthsToRender.map((monthStart) => {
          const daysInMonth = monthStart.daysInMonth();
          const firstDow = monthStart.day();
          const cells: Array<string | null> = [];
          for (let i = 0; i < firstDow; i++) cells.push(null);
          for (let d = 1; d <= daysInMonth; d++) {
            cells.push(monthStart.date(d).format('YYYY-MM-DD'));
          }

          return (
            <div key={monthStart.format('YYYY-MM')}>
              {viewMode !== 'monthly' && (
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                  {monthStart.format('MMMM YYYY')}
                </div>
              )}
              <div className="grid grid-cols-7 gap-1 mb-1">
                {WEEKDAYS.map((wd) => (
                  <div
                    key={wd}
                    className={cn(
                      'text-center font-medium text-slate-400 dark:text-slate-500',
                      viewMode === 'monthly' ? 'text-xs py-1' : 'text-[10px] py-0.5',
                    )}
                  >
                    {viewMode === 'monthly' ? wd : wd[0]}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {cells.map((ds, idx) => {
                  if (!ds) return <div key={`empty-${idx}`} />;
                  const info = getDaySummary(ds);
                  const isToday = ds === data.currentDate;
                  const dayNum = Number(ds.slice(-2));
                  return (
                    <button
                      key={ds}
                      type="button"
                      onClick={() => openDate(ds)}
                      title={`${formatDateShort(ds)} — ${info.classification}${info.holidayInfo.name ? ` (${info.holidayInfo.name})` : ''}`}
                      className={cn(
                        'rounded-lg border text-left transition-transform hover:scale-[1.02] cursor-pointer flex flex-col justify-between focus-visible:outline-2 focus-visible:outline-blue-600',
                        getCalendarDayTone(info.tone),
                        isToday && 'ring-2 ring-blue-600 dark:ring-blue-400',
                        viewMode === 'monthly' ? 'min-h-[68px] p-2' : 'min-h-[34px] p-1 items-center justify-center',
                      )}
                    >
                      <span
                        className={cn(
                          'font-mono tabular-nums leading-none',
                          viewMode === 'monthly' ? 'text-xs font-semibold' : 'text-[11px] font-medium',
                        )}
                      >
                        {dayNum}
                      </span>
                      {viewMode === 'monthly' && (
                        <div className="mt-1 space-y-0.5 min-w-0">
                          {info.shortLabel && (
                            <div className="text-[10px] font-semibold truncate">{info.shortLabel}</div>
                          )}
                          {info.holidayInfo.isHoliday && (
                            <div className="text-[10px] opacity-80 truncate">{info.holidayInfo.name}</div>
                          )}
                          {info.holidayInfo.isExplicitOverride && (
                            <div className="text-[10px] text-blue-700 dark:text-blue-400 truncate">Override</div>
                          )}
                          {!info.holidayInfo.isHoliday && info.attendance?.morningTime && (
                            <div className="text-[10px] font-mono tabular-nums opacity-80 truncate">
                              {info.attendance.morningTime}
                            </div>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Day Detail & Inline Edit Modal */}
      <Modal
        open={Boolean(selectedDate && activeSummary)}
        onClose={() => setSelectedDate(null)}
        title={selectedDate ? `${formatDateShort(selectedDate)} · ${dayjs(selectedDate).format('dddd')}` : ''}
        subtitle={activeSummary ? `Status: ${activeSummary.classification}` : ''}
        maxWidth="max-w-xl"
      >
        {activeSummary && !editingAtt && !editingHol && (
          <div className="space-y-5 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Morning Punch</div>
                <div className="font-mono tabular-nums font-medium mt-0.5">
                  {formatTimeDisplay(activeSummary.attendance?.morningTime)}
                </div>
                {activeSummary.attendance?.morningStatus && (
                  <div className="text-[11px] text-slate-500">{activeSummary.attendance.morningStatus}</div>
                )}
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Evening Punch</div>
                <div className="font-mono tabular-nums font-medium mt-0.5">
                  {formatTimeDisplay(activeSummary.attendance?.eveningTime)}
                </div>
                {activeSummary.attendance?.eveningStatus && (
                  <div className="text-[11px] text-slate-500">{activeSummary.attendance.eveningStatus}</div>
                )}
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Classification</div>
                <div className="font-medium mt-0.5">{activeSummary.classification}</div>
              </div>
            </div>

            {activeSummary.holidayInfo.isHoliday && (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Holiday · {activeSummary.holidayInfo.category}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {activeSummary.holidayInfo.name} — {activeSummary.holidayInfo.reason || 'No reason recorded'}
                </p>
              </div>
            )}

            {activeSummary.holidayInfo.isExplicitOverride && (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                  Declared Working Day Override
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {activeSummary.holidayInfo.name} — {activeSummary.holidayInfo.reason}
                </p>
              </div>
            )}

            {activeSummary.leaves.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">Leave Records</div>
                {activeSummary.leaves.map((lv) => (
                  <div key={lv.id} className="text-xs text-slate-600 dark:text-slate-300 border-b border-slate-100 dark:border-slate-800 pb-2">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {lv.leaveType} ({lv.durationType === 'HALF' ? `Half-Day · ${lv.halfDaySession}` : 'Full Day'})
                    </span>
                    {' · '}Charged: <span className="font-mono">{formatNumber(lv.chargedDays)}</span>
                    {' · '}LOP: <span className="font-mono">{formatNumber(lv.lopDays)}</span>
                    <div className="text-slate-500 mt-0.5">{lv.reason}</div>
                  </div>
                ))}
              </div>
            )}

            {activeSummary.deductions.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-orange-700 dark:text-orange-400">Deductions Applied</div>
                {activeSummary.deductions.map((d) => (
                  <div key={d.id} className="text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-mono font-semibold">{d.amount}</span> from{' '}
                    <span className="font-medium">{d.deductedFrom}</span> — {d.reason}
                  </div>
                ))}
              </div>
            )}

            {activeSummary.ods.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-violet-700 dark:text-violet-400">On Duty (OD)</div>
                {activeSummary.ods.map((o) => (
                  <div key={o.id} className="text-xs text-slate-600 dark:text-slate-300">
                    {o.organization} ({o.status}) {o.approvalReference ? `· Ref: ${o.approvalReference}` : ''} — {o.reason}
                  </div>
                ))}
              </div>
            )}

            {activeSummary.compOffs.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-teal-700 dark:text-teal-400">Compensatory Off</div>
                {activeSummary.compOffs.map((c) => (
                  <div key={c.id} className="text-xs text-slate-600 dark:text-slate-300">
                    {c.transactionType} · {c.days} day · {c.status} — {c.reason}
                  </div>
                ))}
              </div>
            )}

            {activeSummary.attendance?.notes && (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">Notes</div>
                <p className="text-xs text-slate-600 dark:text-slate-300">{activeSummary.attendance.notes}</p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Button variant="primary" size="sm" onClick={() => setEditingAtt(true)}>
                <Edit3 className="w-3.5 h-3.5" /> Edit Attendance
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setEditingHol(true)}>
                {holidayMap.has(activeSummary.date) ? 'Edit Holiday / Override' : 'Mark Holiday / Override'}
              </Button>
            </div>
          </div>
        )}

        {activeSummary && editingAtt && (
          <form onSubmit={handleSaveAtt} className="space-y-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Editing historical attendance recalculates all grace counters, half-day deductions, CL/LOP balances, and logs an audit entry.
            </p>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Morning Punch Time (24h)">
                <Input
                  type="time"
                  value={attForm.morningTime}
                  onChange={(e) => setAttForm((f) => ({ ...f, morningTime: e.target.value }))}
                />
              </Field>
              <Field label="Evening Punch Time (24h)">
                <Input
                  type="time"
                  value={attForm.eveningTime}
                  onChange={(e) => setAttForm((f) => ({ ...f, eveningTime: e.target.value }))}
                />
              </Field>
            </div>
            <Field label="Remarks / Audit Note">
              <Textarea
                rows={2}
                value={attForm.notes}
                onChange={(e) => setAttForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Reason for punch entry or correction..."
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setEditingAtt(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={saving}>
                {saving ? 'Saving...' : 'Save & Recalculate'}
              </Button>
            </div>
          </form>
        )}

        {activeSummary && editingHol && (
          <form onSubmit={handleSaveHol} className="space-y-4">
            <Field label="Holiday / Override Name">
              <Input
                required
                value={holForm.name}
                onChange={(e) => setHolForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Heavy Rain Holiday"
              />
            </Field>
            <Field label="Category">
              <Select
                value={holForm.category}
                onChange={(e) => setHolForm((f) => ({ ...f, category: e.target.value as HolidayDTO['category'] }))}
              >
                <option value="Government Holiday">Government Holiday</option>
                <option value="Institutional Holiday">Institutional Holiday</option>
                <option value="Sudden Holiday">Sudden Holiday</option>
                <option value="Compensatory Holiday">Compensatory Holiday</option>
                <option value="Weekly Off">Weekly Off</option>
                <option value="Other">Other</option>
              </Select>
            </Field>
            <Field label="Reason">
              <Textarea
                rows={2}
                value={holForm.reason}
                onChange={(e) => setHolForm((f) => ({ ...f, reason: e.target.value }))}
                placeholder="Circular reference or reason..."
              />
            </Field>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={holForm.isWorkingOverride}
                onChange={(e) => setHolForm((f) => ({ ...f, isWorkingOverride: e.target.checked }))}
                className="rounded border-slate-300"
              />
              Declare this date as a working day (overrides Sunday / 1st &amp; 3rd Saturday weekly off)
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setEditingHol(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={saving}>
                {saving ? 'Saving...' : 'Save Calendar Rule'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </Panel>
  );
}
