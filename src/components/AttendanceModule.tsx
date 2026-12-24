import React, { useEffect, useState } from 'react';
import {
  formatDateShort,
  formatMonthLabel,
  formatNumber,
  formatPayCycleRange,
  formatTimeDisplay,
  getClassificationColorClass,
  getCountdownToTime,
} from '../lib/utils';
import type { BootstrapPayload, PunchLocationInput } from '../shared/types';
import {
  LocationStatusCard,
  formatPunchLocationLabel,
  getLocationStatusColorClass,
  useLiveLocation,
} from './LocationCapture';
import { Button, ConfirmDialog, EmptyState, Field, Input, MetricTile, Panel, SectionHeader, Textarea } from './ui/Primitives';

export function DailyAttendanceView({
  data,
  onMarkMorning,
  onMarkEvening,
  onEditAttendance,
}: {
  data: BootstrapPayload;
  onMarkMorning: (p: { date: string; morningTime: string; notes: string; location?: PunchLocationInput }) => Promise<boolean | void>;
  onMarkEvening: (p: { date: string; eveningTime: string; notes: string; allowEarlyExit?: boolean; location?: PunchLocationInput }) => Promise<{ ok?: boolean; needsEarlyExitConfirm?: boolean; message?: string }>;
  onEditAttendance: (p: { date: string; morningTime: string | null; eveningTime: string | null; notes: string }) => Promise<void>;
}) {
  const [now, setNow] = useState(() => new Date());
  const [date, setDate] = useState(data.currentDate);
  const [morningTime, setMorningTime] = useState(data.settings.morningStandardTime);
  const [eveningTime, setEveningTime] = useState(() => {
    const hh = String(new Date().getHours()).padStart(2, '0');
    const mm = String(new Date().getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  });
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [earlyConfirm, setEarlyConfirm] = useState<{ open: boolean; message: string }>({
    open: false,
    message: '',
  });
  const gps = useLiveLocation(data.settings, true);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const countdown = getCountdownToTime(data.settings.eveningStandardTime, now);

  const handleMorning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gps.canPunch) return;
    setBusy(true);
    try {
      const ok = await onMarkMorning({
        date,
        morningTime,
        notes,
        ...(gps.location ? { location: gps.location } : {}),
      });
      if (ok !== false) setNotes('');
    } finally {
      setBusy(false);
    }
  };

  const handleEvening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gps.canPunch) return;
    setBusy(true);
    try {
      const res = await onMarkEvening({
        date,
        eveningTime,
        notes,
        allowEarlyExit: false,
        ...(gps.location ? { location: gps.location } : {}),
      });
      if (res.needsEarlyExitConfirm) {
        setEarlyConfirm({ open: true, message: res.message || '' });
      } else if (res.ok !== false) {
        setNotes('');
      }
    } finally {
      setBusy(false);
    }
  };

  const confirmEarlyExit = async () => {
    setBusy(true);
    try {
      await onMarkEvening({
        date,
        eveningTime,
        notes,
        allowEarlyExit: true,
        ...(gps.location ? { location: gps.location } : {}),
      });
      setEarlyConfirm({ open: false, message: '' });
      setNotes('');
    } finally {
      setBusy(false);
    }
  };

  const [editDate, setEditDate] = useState<string | null>(null);
  const [editMorning, setEditMorning] = useState('');
  const [editEvening, setEditEvening] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const startEdit = (row: BootstrapPayload['attendance'][number]) => {
    setEditDate(row.date);
    setEditMorning(row.morningTime || '');
    setEditEvening(row.eveningTime || '');
    setEditNotes(row.notes || '');
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDate) return;
    setBusy(true);
    try {
      await onEditAttendance({
        date: editDate,
        morningTime: editMorning || null,
        eveningTime: editEvening || null,
        notes: editNotes,
      });
      setEditDate(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <SectionHeader
        title="Daily Attendance"
        subtitle={`Twice-daily marking · Morning ${formatTimeDisplay(data.settings.morningStandardTime)} (Grace ${formatTimeDisplay(data.settings.grace1EndTime)} / ${formatTimeDisplay(data.settings.grace2EndTime)}) · Evening ${formatTimeDisplay(data.settings.eveningStandardTime)}`}
      />

      <LocationStatusCard config={data.settings} gps={gps} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Panel className="p-5">
          <h3 className="text-base font-semibold mb-1">Morning Attendance</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Grace 1 remaining: <span className="font-mono font-semibold">{data.dashboardStats.remainingGrace1}/{data.settings.grace1MonthlyLimit}</span>
            {' · '}Grace 2 remaining: <span className="font-mono font-semibold">{data.dashboardStats.remainingGrace2}/{data.settings.grace2MonthlyLimit}</span>
          </p>
          <form onSubmit={handleMorning} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date">
                <Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="Arrival Time (24h)">
                <Input type="time" required value={morningTime} onChange={(e) => setMorningTime(e.target.value)} />
              </Field>
            </div>
            <Field label="Notes (optional)">
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Regular arrival or holiday work reason" />
            </Field>
            <Button type="submit" variant="primary" disabled={busy || !gps.canPunch}>
              {busy ? 'Recording...' : 'Mark Morning Attendance'}
            </Button>
          </form>
        </Panel>

        <Panel className="p-5">
          <h3 className="text-base font-semibold mb-1">Evening Attendance</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            {countdown.isOpen ? (
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                Evening checkout window is open (after {formatTimeDisplay(data.settings.eveningStandardTime)}).
              </span>
            ) : (
              <span className="text-amber-700 dark:text-amber-400 font-medium font-mono tabular-nums">
                Opens at {formatTimeDisplay(data.settings.eveningStandardTime)} · {countdown.label}
              </span>
            )}
          </p>
          <form onSubmit={handleEvening} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date">
                <Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="Departure Time (24h)">
                <Input type="time" required value={eveningTime} onChange={(e) => setEveningTime(e.target.value)} />
              </Field>
            </div>
            <Field label="Notes (optional)">
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Regular checkout" />
            </Field>
            <Button type="submit" variant="primary" disabled={busy || !gps.canPunch}>
              {busy ? 'Recording...' : 'Mark Evening Attendance'}
            </Button>
          </form>
        </Panel>
      </div>

      {editDate && (
        <Panel className="p-5">
          <h3 className="text-sm font-semibold mb-3">
            Edit Attendance · {formatDateShort(editDate)}
          </h3>
          <form onSubmit={saveEdit} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <Field label="Morning (24h)">
              <Input type="time" value={editMorning} onChange={(e) => setEditMorning(e.target.value)} />
            </Field>
            <Field label="Evening (24h)">
              <Input type="time" value={editEvening} onChange={(e) => setEditEvening(e.target.value)} />
            </Field>
            <Field label="Correction Note">
              <Textarea rows={1} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" variant="primary" size="sm" disabled={busy}>Save</Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => setEditDate(null)}>Cancel</Button>
            </div>
          </form>
        </Panel>
      )}

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Recent Attendance Log</h3>
          <span className="text-xs text-slate-500 font-mono tabular-nums">{data.attendance.length} records</span>
        </div>
        {data.attendance.length === 0 ? (
          <EmptyState
            title="No attendance records yet"
            description="Mark your morning arrival or evening departure above to start building your verified attendance ledger."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Morning</th>
                  <th className="py-2.5 px-4 font-medium">Evening</th>
                  <th className="py-2.5 px-4 font-medium">Location</th>
                  <th className="py-2.5 px-4 font-medium">Classification</th>
                  <th className="py-2.5 px-4 font-medium">Notes</th>
                  <th className="py-2.5 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.attendance.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">{r.date}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                      {formatTimeDisplay(r.morningTime)}
                      {r.morningStatus && <span className="text-slate-400 ml-1.5">{r.morningStatus}</span>}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                      {formatTimeDisplay(r.eveningTime)}
                      {r.eveningStatus && <span className="text-slate-400 ml-1.5">{r.eveningStatus}</span>}
                    </td>
                    <td className="py-2.5 px-4 text-[11px] font-mono tabular-nums whitespace-nowrap">
                      <div className="space-y-0.5">
                        {r.morningTime && (
                          <div className={getLocationStatusColorClass(r.morningLocationStatus)}>
                            In: {formatPunchLocationLabel(r.morningLocationStatus, r.morningDistanceM)}
                          </div>
                        )}
                        {r.eveningTime && (
                          <div className={getLocationStatusColorClass(r.eveningLocationStatus)}>
                            Out: {formatPunchLocationLabel(r.eveningLocationStatus, r.eveningDistanceM)}
                          </div>
                        )}
                        {!r.morningTime && !r.eveningTime && <span className="text-slate-400">—</span>}
                      </div>
                    </td>
                    <td className={`py-2.5 px-4 font-medium whitespace-nowrap ${getClassificationColorClass(r.classification)}`}>
                      {r.classification}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 max-w-xs truncate">{r.notes || '—'}</td>
                    <td className="py-2.5 px-4 text-right">
                      <Button variant="ghost" size="sm" onClick={() => startEdit(r)}>
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <ConfirmDialog
        open={earlyConfirm.open}
        title="Early Checkout Warning"
        message={earlyConfirm.message}
        confirmLabel="Record as Half-Day Absent"
        danger
        loading={busy}
        onCancel={() => setEarlyConfirm({ open: false, message: '' })}
        onConfirm={confirmEarlyExit}
      />
    </div>
  );
}

export function LateArrivalView({ data }: { data: BootstrapPayload }) {
  const g1Used = data.currentMonthSummary.grace1Count;
  const g2Used = data.currentMonthSummary.grace2Count;
  const g1Rem = data.dashboardStats.remainingGrace1;
  const g2Rem = data.dashboardStats.remainingGrace2;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Late Arrival Tracker"
        subtitle={`Separate pay-cycle counters (${formatPayCycleRange(data.currentMonthKey)}) for Grace 1 (${formatTimeDisplay(data.settings.morningStandardTime)}–${formatTimeDisplay(data.settings.grace1EndTime)}) and Grace 2 (up to ${formatTimeDisplay(data.settings.grace2EndTime)}).`}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricTile
          label={`Grace 1 Used (${formatMonthLabel(data.currentMonthKey)})`}
          value={`${g1Used} / ${data.settings.grace1MonthlyLimit}`}
          subtext={`${g1Rem} remaining free`}
          accentClass={g1Rem === 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}
        />
        <MetricTile
          label={`Grace 2 Used (${formatMonthLabel(data.currentMonthKey)})`}
          value={`${g2Used} / ${data.settings.grace2MonthlyLimit}`}
          subtext={`${g2Rem} remaining free`}
          accentClass={g2Rem === 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}
        />
        <MetricTile
          label="Late (> 8:10)"
          value={data.currentMonthSummary.lateCount}
          subtext="Immediate 0.5 CL / LOP"
          accentClass={data.currentMonthSummary.lateCount > 0 ? 'text-orange-700 dark:text-orange-400' : undefined}
        />
        <MetricTile
          label="Penalties Triggered"
          value={data.lateArrivals.filter((l) => l.penaltyTriggered).length}
          subtext="Total across all records"
        />
      </div>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Arrival Policy Log</h3>
        </div>
        {data.lateArrivals.length === 0 ? (
          <EmptyState
            title="No grace or late arrivals recorded"
            description="Arrivals after the standard reporting time will automatically be categorized and tracked against monthly limits."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Arrival Time</th>
                  <th className="py-2.5 px-4 font-medium">Category</th>
                  <th className="py-2.5 px-4 font-medium text-right">Monthly #</th>
                  <th className="py-2.5 px-4 font-medium text-right">Minutes Late</th>
                  <th className="py-2.5 px-4 font-medium">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.lateArrivals.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 font-mono tabular-nums">{r.date}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">{formatTimeDisplay(r.arrivalTime)}</td>
                    <td className="py-2.5 px-4 font-medium">{r.category}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">#{r.sequenceNumber}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{r.minutesLate} min</td>
                    <td className={`py-2.5 px-4 font-medium ${r.penaltyTriggered ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {r.penaltyTriggered ? `0.5 deducted from ${r.penaltyAppliedTo}` : 'Permitted (Grace)'}
                    </td>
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

export function HalfDayView({ data }: { data: BootstrapPayload }) {
  const totalCl = data.halfDayDeductions.reduce((s, d) => s + d.clAmount, 0);
  const totalLop = data.halfDayDeductions.reduce((s, d) => s + d.lopAmount, 0);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Half-Day Management"
        subtitle="Half-day leave and attendance penalties deduct 0.5 CL only. Earned Leave (EL) is never used."
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <MetricTile label="Total Half-Day Deductions" value={data.halfDayDeductions.length} subtext="Each equals 0.5 day" />
        <MetricTile label="Deducted from CL" value={formatNumber(totalCl)} subtext="Zero EL deducted" accentClass="text-amber-700 dark:text-amber-400" />
        <MetricTile label="Converted to LOP" value={formatNumber(totalLop)} subtext="When CL balance unavailable" accentClass={totalLop > 0 ? 'text-rose-700 dark:text-rose-400' : undefined} />
      </div>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Half-Day Deduction History</h3>
        </div>
        {data.halfDayDeductions.length === 0 ? (
          <EmptyState
            title="No half-day deductions"
            description="Half-day CL leaves, exhausted grace penalties, late arrivals, and early exits appear here with full source attribution."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Source</th>
                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-4 font-medium">Deducted From</th>
                  <th className="py-2.5 px-4 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.halfDayDeductions.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">{d.date}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">{d.sourceType.replace(/_/g, ' ')}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{d.amount}</td>
                    <td className={`py-2.5 px-4 font-semibold ${d.deductedFrom === 'LOP' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-400'}`}>
                      {d.deductedFrom}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{d.reason}</td>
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
