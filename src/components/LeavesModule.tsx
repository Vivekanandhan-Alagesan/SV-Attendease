import React, { useState } from 'react';
import { getLeaveStatusBadgeClass, isLeaveEditableByStaff } from '../shared/workflow';
import { formatDateShort, formatMonthLabel, formatNumber, formatPayCycleRange, getCycleDisplay } from '../lib/utils';
import type { BootstrapPayload } from '../shared/types';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  MetricTile,
  Panel,
  SectionHeader,
  Select,
  Textarea,
} from './ui/Primitives';

export function LeavesView({
  data,
  onApplyLeave,
  onEditLeave,
  onCancelLeave,
}: {
  data: BootstrapPayload;
  onApplyLeave: (p: {
    leaveType: 'EL' | 'CL' | 'COMP_OFF';
    durationType: 'FULL' | 'HALF';
    halfDaySession: 'MORNING' | 'AFTERNOON' | null;
    startDate: string;
    endDate: string;
    reason: string;
  }) => Promise<boolean>;
  onEditLeave: (
    id: number,
    p: {
      leaveType: 'EL' | 'CL' | 'COMP_OFF';
      durationType: 'FULL' | 'HALF';
      halfDaySession: 'MORNING' | 'AFTERNOON' | null;
      startDate: string;
      endDate: string;
      reason: string;
    },
  ) => Promise<boolean>;
  onCancelLeave: (id: number) => Promise<void>;
}) {
  const [leaveType, setLeaveType] = useState<'EL' | 'CL' | 'COMP_OFF'>('CL');
  const [durationType, setDurationType] = useState<'FULL' | 'HALF'>('FULL');
  const [halfDaySession, setHalfDaySession] = useState<'MORNING' | 'AFTERNOON'>('MORNING');
  const [startDate, setStartDate] = useState(data.currentDate);
  const [endDate, setEndDate] = useState(data.currentDate);
  const [reason, setReason] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<number | null>(null);

  const resetForm = () => {
    setLeaveType('CL');
    setDurationType('FULL');
    setHalfDaySession('MORNING');
    setStartDate(data.currentDate);
    setEndDate(data.currentDate);
    setReason('');
    setEditingId(null);
  };

  const handleTypeChange = (next: 'EL' | 'CL' | 'COMP_OFF') => {
    setLeaveType(next);
    if (next === 'EL') setDurationType('FULL');
  };

  const handleDurationChange = (next: 'FULL' | 'HALF') => {
    setDurationType(next);
    if (next === 'HALF') setEndDate(startDate);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        leaveType,
        durationType,
        halfDaySession: durationType === 'HALF' ? halfDaySession : null,
        startDate,
        endDate: durationType === 'HALF' ? startDate : endDate,
        reason: reason.trim(),
      };
      const ok = editingId
        ? await onEditLeave(editingId, payload)
        : await onApplyLeave(payload);
      if (ok) resetForm();
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (lv: BootstrapPayload['leaves'][number]) => {
    setEditingId(lv.id);
    setLeaveType(lv.leaveType);
    setDurationType(lv.durationType);
    setHalfDaySession(lv.halfDaySession || 'MORNING');
    setStartDate(lv.startDate);
    setEndDate(lv.endDate);
    setReason(lv.reason);
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await onCancelLeave(cancelTarget);
      setCancelTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <SectionHeader
        title="Leave Management"
        subtitle={`Monthly combined limit: ${data.settings.monthlyLeaveLimit} days · EL full-day only · CL full & half-day · Consecutive EL/CL across working days prohibited.`}
      />

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <MetricTile label="Available EL" value={formatNumber(data.dashboardStats.availableEl)} subtext="Full-day only" accentClass="text-blue-700 dark:text-blue-400" />
        <MetricTile label="Available CL" value={formatNumber(data.dashboardStats.availableCl)} subtext="Full & half-day" accentClass="text-amber-700 dark:text-amber-400" />
        <MetricTile label="Cycle Used / Limit" value={`${formatNumber(data.dashboardStats.monthlyLeaveUsed)} / ${data.settings.monthlyLeaveLimit}`} subtext={`${formatMonthLabel(data.currentMonthKey)} · ${formatPayCycleRange(data.currentMonthKey)}`} />
        <MetricTile label="Cycle LOP" value={formatNumber(data.dashboardStats.monthlyLop)} subtext="Excess beyond limit" accentClass={data.dashboardStats.monthlyLop > 0 ? 'text-rose-700 dark:text-rose-400' : undefined} />
      </div>

      <Panel className="p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold">
            {editingId ? `Edit Leave Application #${editingId}` : 'Apply for Leave'}
          </h3>
          {editingId && (
            <Button variant="ghost" size="sm" onClick={resetForm}>
              Cancel Edit
            </Button>
          )}
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Field label="Leave Type">
              <Select
                value={leaveType}
                onChange={(e) => handleTypeChange(e.target.value as 'EL' | 'CL' | 'COMP_OFF')}
              >
                <option value="CL">Casual Leave (CL)</option>
                <option value="EL">Earned Leave (EL — Full day only)</option>
                <option value="COMP_OFF">Compensatory Off (Available: {formatNumber(data.compOffSummary.available)})</option>
              </Select>
            </Field>
            <Field label="Duration" hint={leaveType === 'EL' ? 'EL cannot be half-day' : undefined}>
              <Select
                value={durationType}
                onChange={(e) => handleDurationChange(e.target.value as 'FULL' | 'HALF')}
                disabled={leaveType === 'EL'}
              >
                <option value="FULL">Full Day</option>
                <option value="HALF">Half Day (0.5)</option>
              </Select>
            </Field>
            <Field label="Start Date">
              <Input
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (durationType === 'HALF' || endDate < e.target.value) setEndDate(e.target.value);
                }}
              />
            </Field>
            {durationType === 'FULL' ? (
              <Field label="End Date">
                <Input
                  type="date"
                  required
                  min={startDate}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </Field>
            ) : (
              <Field label="Half-Day Session">
                <Select
                  value={halfDaySession}
                  onChange={(e) => setHalfDaySession(e.target.value as 'MORNING' | 'AFTERNOON')}
                >
                  <option value="MORNING">Morning Session</option>
                  <option value="AFTERNOON">Afternoon Session</option>
                </Select>
              </Field>
            )}
          </div>
          <Field label="Reason">
            <Textarea
              required
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="State reason for leave..."
            />
          </Field>
          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Validating & Saving...' : editingId ? 'Update Leave' : 'Submit Leave'}
            </Button>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Consecutive EL/CL rules and monthly limits are validated automatically on the server.
            </span>
          </div>
        </form>
      </Panel>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Leave Applications</h3>
          <span className="text-xs text-slate-500 font-mono tabular-nums">{data.leaves.length} total</span>
        </div>
        {data.leaves.length === 0 ? (
          <EmptyState
            title="No leave applications yet"
            description="Submitted full-day EL, CL, half-day CL, and Comp-Off leaves appear here with exact charged and LOP splits."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Dates</th>
                  <th className="py-2.5 px-4 font-medium">Type</th>
                  <th className="py-2.5 px-4 font-medium">Duration</th>
                  <th className="py-2.5 px-4 font-medium text-right">Total</th>
                  <th className="py-2.5 px-4 font-medium text-right">Charged</th>
                  <th className="py-2.5 px-4 font-medium text-right">LOP</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Reason</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.leaves.map((lv) => (
                  <tr key={lv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                      {lv.startDate}{lv.endDate !== lv.startDate ? ` → ${lv.endDate}` : ''}
                    </td>
                    <td className="py-2.5 px-4 font-semibold whitespace-nowrap">{lv.leaveType}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      {lv.durationType === 'HALF' ? `Half (${lv.halfDaySession})` : 'Full'}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(lv.totalDays)}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(lv.chargedDays)}</td>
                    <td className={`py-2.5 px-4 font-mono tabular-nums text-right ${lv.lopDays > 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}`}>
                      {formatNumber(lv.lopDays)}
                    </td>
                    <td className="py-2.5 px-4">
                      <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${getLeaveStatusBadgeClass(lv.status)}`}>
                        {lv.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 max-w-[200px] truncate">
                      {lv.reason}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {(lv.status === 'Approved' || isLeaveEditableByStaff(lv.status)) && (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => startEdit(lv)}>Edit</Button>
                          <Button variant="ghost" size="sm" onClick={() => setCancelTarget(lv.id)} className="text-rose-600 hover:text-rose-700">
                            Cancel
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <ConfirmDialog
        open={cancelTarget !== null}
        title="Cancel Leave Application"
        message="Cancelling preserves this entry in your historical audit trail and immediately recalculates affected cycle balances and monthly LOP summaries."
        confirmLabel="Cancel Leave"
        danger
        loading={busy}
        onCancel={() => setCancelTarget(null)}
        onConfirm={confirmCancel}
      />
    </div>
  );
}

export function BalancesAndCyclesView({ data }: { data: BootstrapPayload }) {
  return (
    <div className="space-y-8">
      <SectionHeader
        title="Leave Balances & Cycles"
        subtitle="EL resets every January 1 (no carry-forward). CL resets every July 1 (no carry-forward). Closed cycles preserve expired amounts."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Panel className="p-5 space-y-4">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="text-base font-semibold text-blue-700 dark:text-blue-400">
                Earned Leave (EL) · Active Cycle
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {getCycleDisplay(data.activeElCycle.startDate, data.activeElCycle.endDate)} · {data.activeElCycle.cycleKey}
              </p>
            </div>
            <span className="font-mono tabular-nums text-2xl font-semibold text-blue-700 dark:text-blue-400">
              {formatNumber(data.activeElCycle.availableDays)}
            </span>
          </div>
          <dl className="grid grid-cols-3 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div>
              <dt className="text-slate-500">Entitlement</dt>
              <dd className="font-mono font-semibold mt-0.5">{formatNumber(data.activeElCycle.entitlement)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Used</dt>
              <dd className="font-mono font-semibold mt-0.5">{formatNumber(data.activeElCycle.usedDays)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Half-Day Rule</dt>
              <dd className="font-medium mt-0.5">Not Permitted</dd>
            </div>
          </dl>
        </Panel>

        <Panel className="p-5 space-y-4">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="text-base font-semibold text-amber-700 dark:text-amber-400">
                Casual Leave (CL) · Active Cycle
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {getCycleDisplay(data.activeClCycle.startDate, data.activeClCycle.endDate)} · {data.activeClCycle.cycleKey}
              </p>
            </div>
            <span className="font-mono tabular-nums text-2xl font-semibold text-amber-700 dark:text-amber-400">
              {formatNumber(data.activeClCycle.availableDays)}
            </span>
          </div>
          <dl className="grid grid-cols-3 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div>
              <dt className="text-slate-500">Entitlement</dt>
              <dd className="font-mono font-semibold mt-0.5">{formatNumber(data.activeClCycle.entitlement)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Full + Half Used</dt>
              <dd className="font-mono font-semibold mt-0.5">{formatNumber(data.activeClCycle.usedDays)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Half-Day Deductions</dt>
              <dd className="font-mono font-semibold mt-0.5">{formatNumber(data.activeClCycle.halfDayDeductions)}</dd>
            </div>
          </dl>
        </Panel>
      </div>

      {/* Historical Cycle Balances */}
      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Cycle History (No Carry-Forward)</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2.5 px-4 font-medium">Cycle</th>
                <th className="py-2.5 px-4 font-medium">Type</th>
                <th className="py-2.5 px-4 font-medium">Window</th>
                <th className="py-2.5 px-4 font-medium text-right">Entitlement</th>
                <th className="py-2.5 px-4 font-medium text-right">Used</th>
                <th className="py-2.5 px-4 font-medium text-right">Half-Day</th>
                <th className="py-2.5 px-4 font-medium text-right">Expired</th>
                <th className="py-2.5 px-4 font-medium text-right">Available</th>
                <th className="py-2.5 px-4 font-medium">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.cycles.map((c) => (
                <tr key={c.cycleKey}>
                  <td className="py-2.5 px-4 font-mono font-medium">{c.cycleKey}</td>
                  <td className="py-2.5 px-4">{c.leaveType}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                    {formatDateShort(c.startDate)} – {formatDateShort(c.endDate)}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(c.entitlement)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(c.usedDays)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(c.halfDayDeductions)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(c.expiredDays)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right font-semibold">{formatNumber(c.availableDays)}</td>
                  <td className={`py-2.5 px-4 font-medium ${c.isClosed ? 'text-slate-500' : 'text-emerald-700 dark:text-emerald-400'}`}>
                    {c.isClosed ? 'Closed' : 'Active'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Monthly Leave Limit Summary */}
      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Pay Cycle Leave Restriction Summary (26th–25th)</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2.5 px-4 font-medium">Pay Cycle</th>
                <th className="py-2.5 px-4 font-medium text-right">Permitted</th>
                <th className="py-2.5 px-4 font-medium text-right">EL Used</th>
                <th className="py-2.5 px-4 font-medium text-right">CL Full</th>
                <th className="py-2.5 px-4 font-medium text-right">CL Half-Day</th>
                <th className="py-2.5 px-4 font-medium text-right">Total Eligible</th>
                <th className="py-2.5 px-4 font-medium text-right">LOP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.monthlySummaries.map((m) => (
                <tr key={m.monthKey}>
                  <td className="py-2.5 px-4 font-medium whitespace-nowrap">
                    <div>{formatMonthLabel(m.monthKey)}</div>
                    <div className="text-[11px] font-normal text-slate-500">{formatPayCycleRange(m.monthKey)}</div>
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(m.permittedLimit)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(m.elUsed)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(m.clFullUsed)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(m.clHalfDeductions)}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right font-semibold">{formatNumber(m.totalEligibleUsed)}</td>
                  <td className={`py-2.5 px-4 font-mono tabular-nums text-right font-semibold ${m.lopDays > 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                    {formatNumber(m.lopDays)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
