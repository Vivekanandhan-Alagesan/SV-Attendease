import React, { useState } from 'react';
import { formatDateShort } from '../lib/utils';
import type { BootstrapPayload, HolidayDTO } from '../shared/types';
import { CalendarPanel } from './CalendarPanel';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Panel,
  SectionHeader,
  Select,
  Textarea,
} from './ui/Primitives';

const CATEGORIES: HolidayDTO['category'][] = [
  'Government Holiday',
  'Institutional Holiday',
  'Sudden Holiday',
  'Compensatory Holiday',
  'Weekly Off',
  'Other',
];

export function HolidaysView({
  data,
  onSaveHoliday,
  onDeleteHoliday,
  onEditAttendance,
}: {
  data: BootstrapPayload;
  onSaveHoliday: (p: Omit<HolidayDTO, 'id' | 'createdAt' | 'updatedAt'> & { id?: number }) => Promise<boolean>;
  onDeleteHoliday: (id: number) => Promise<void>;
  onEditAttendance: (p: { date: string; morningTime: string | null; eveningTime: string | null; notes: string }) => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [date, setDate] = useState(data.currentDate);
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const [category, setCategory] = useState<HolidayDTO['category']>('Sudden Holiday');
  const [isWorkingOverride, setIsWorkingOverride] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null);

  const reset = () => {
    setEditingId(null);
    setDate(data.currentDate);
    setName('');
    setReason('');
    setCategory('Sudden Holiday');
    setIsWorkingOverride(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const ok = await onSaveHoliday({
        id: editingId ?? undefined,
        date,
        name: name.trim(),
        reason: reason.trim(),
        category,
        isWorkingOverride,
      });
      if (ok) reset();
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (h: HolidayDTO) => {
    setEditingId(h.id ?? null);
    setDate(h.date);
    setName(h.name);
    setReason(h.reason);
    setCategory(h.category);
    setIsWorkingOverride(h.isWorkingOverride);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await onDeleteHoliday(deleteTarget);
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <SectionHeader
        title="Holiday Calendar"
        subtitle="Default weekly offs: every Sunday, 1st Saturday, and 3rd Saturday. Explicit declarations override default weekly rules."
      />

      <Panel className="p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold">
            {editingId ? 'Edit Holiday / Override' : 'Add Special Holiday or Working-Day Override'}
          </h3>
          {editingId && (
            <Button variant="ghost" size="sm" onClick={reset}>Cancel Edit</Button>
          )}
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Field label="Date">
              <Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Holiday / Override Name">
              <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rain Holiday / Working Saturday" />
            </Field>
            <Field label="Category">
              <Select value={category} onChange={(e) => setCategory(e.target.value as HolidayDTO['category'])}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Reason / Circular Details">
            <Textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain holiday reason or working-day override memo..."
            />
          </Field>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={isWorkingOverride}
              onChange={(e) => setIsWorkingOverride(e.target.checked)}
              className="rounded border-slate-300"
            />
            Declare this date as a working day (overrides default Sunday / 1st &amp; 3rd Saturday holiday)
          </label>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Saving...' : editingId ? 'Update Calendar Entry' : 'Save Calendar Entry'}
          </Button>
        </form>
      </Panel>

      <CalendarPanel
        data={data}
        onEditAttendance={onEditAttendance}
        onSaveHoliday={async (p) => { await onSaveHoliday(p); }}
        defaultView="monthly"
      />

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Declared Holidays &amp; Working-Day Exceptions</h3>
        </div>
        {data.holidays.length === 0 ? (
          <EmptyState
            title="No custom holidays declared yet"
            description="Weekly offs (every Sunday, 1st and 3rd Saturday) are already applied automatically. Add sudden holidays or working-day overrides above."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Name</th>
                  <th className="py-2.5 px-4 font-medium">Category</th>
                  <th className="py-2.5 px-4 font-medium">Type</th>
                  <th className="py-2.5 px-4 font-medium">Reason</th>
                  <th className="py-2.5 px-4 font-medium">Modified</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.holidays.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">{h.date}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">{h.name}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">{h.category}</td>
                    <td className={`py-2.5 px-4 font-medium whitespace-nowrap ${h.isWorkingOverride ? 'text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300'}`}>
                      {h.isWorkingOverride ? 'Working Override' : 'Holiday'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 max-w-xs">{h.reason || '—'}</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {h.updatedAt ? formatDateShort(h.updatedAt) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <Button variant="ghost" size="sm" onClick={() => startEdit(h)}>Edit</Button>
                      {h.id && (
                        <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(h.id!)} className="text-rose-600">
                          Delete
                        </Button>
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
        open={deleteTarget !== null}
        title="Remove Holiday Declaration"
        message="Removing this entry restores default weekly holiday rules for that date, recalculates dependent leave/Comp-Off records, and preserves the action in your audit trail."
        confirmLabel="Remove"
        danger
        loading={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
