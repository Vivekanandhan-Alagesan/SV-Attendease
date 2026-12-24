import React, { useMemo, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import type { CoordinatorCatalogItemDTO } from '../shared/types.ts';
import { Button, Input } from './ui/Primitives.tsx';

interface CoordinatorMultiSelectProps {
  options: CoordinatorCatalogItemDTO[];
  selectedIds: number[];
  onChange: (ids: number[], namesSnapshot: string) => void;
  departmentFilter?: string;
  disabled?: boolean;
  canAdd?: boolean;
  addDepartmentDefault?: string;
  onAddCoordinator?: (payload: { name: string; department: string }) => Promise<void>;
  label?: string;
}

export function CoordinatorMultiSelect({
  options,
  selectedIds,
  onChange,
  departmentFilter,
  disabled = false,
  canAdd = false,
  addDepartmentDefault = '',
  onAddCoordinator,
  label = 'Co-Ordinators (Select one or more)',
}: CoordinatorMultiSelectProps) {
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  const visibleOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const deptNorm = (departmentFilter || '').trim().toLowerCase();
    return options
      .filter((c) => c.isActive)
      .filter((c) => {
        if (!deptNorm) return true;
        if (c.scope === 'institution' || c.scope === 'global') return true;
        return c.department.trim().toLowerCase() === deptNorm;
      })
      .filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.department.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
  }, [options, query, departmentFilter]);

  const selectedItems = useMemo(
    () => options.filter((o) => selectedIds.includes(o.id)),
    [options, selectedIds],
  );

  const toggleId = (id: number) => {
    if (disabled) return;
    const nextIds = selectedIds.includes(id)
      ? selectedIds.filter((x) => x !== id)
      : [...selectedIds, id];
    const snapshot = options
      .filter((o) => nextIds.includes(o.id))
      .map((o) => o.name)
      .join(', ');
    onChange(nextIds, snapshot);
  };

  const handleAdd = async () => {
    if (!onAddCoordinator || !newName.trim()) return;
    setSavingNew(true);
    try {
      await onAddCoordinator({
        name: newName.trim(),
        department: addDepartmentDefault || departmentFilter || 'Office',
      });
      setNewName('');
      setAdding(false);
    } finally {
      setSavingNew(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          {label}
        </label>
        {canAdd && onAddCoordinator && !disabled && (
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Co-Ordinator
          </button>
        )}
      </div>

      {selectedItems.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedItems.map((item) => (
            <span
              key={item.id}
              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
            >
              {item.name}
              {!disabled && (
                <button
                  type="button"
                  onClick={() => toggleId(item.id)}
                  className="rounded hover:bg-blue-200/70 dark:hover:bg-blue-900"
                  aria-label={`Remove ${item.name}`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {adding && (
        <div className="flex flex-col sm:flex-row gap-2 rounded-lg border border-blue-200 bg-blue-50/50 p-2.5 dark:border-blue-900 dark:bg-blue-950/20">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={`New co-ordinator (${addDepartmentDefault || departmentFilter || 'Office'})`}
            className="flex-1"
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={handleAdd} disabled={savingNew || !newName.trim()}>
              {savingNew ? 'Saving…' : 'Save'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
        <div className="relative border-b border-slate-100 p-2 dark:border-slate-800">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter co-ordinators…"
            disabled={disabled}
            className="w-full rounded-md bg-slate-50 py-1.5 pl-8 pr-2 text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500 dark:bg-slate-800 dark:text-slate-100"
          />
        </div>

        <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {visibleOptions.length === 0 ? (
            <p className="p-3 text-xs text-slate-500 dark:text-slate-400">
              No co-ordinators available for this filter.
            </p>
          ) : (
            visibleOptions.map((c) => {
              const checked = selectedIds.includes(c.id);
              return (
                <label
                  key={c.id}
                  className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-sm transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                    disabled ? 'cursor-not-allowed opacity-60' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggleId(c.id)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-800 dark:text-slate-100">
                        {c.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {c.department}
                        {c.scope === 'office_only'
                          ? ' · Office Only'
                          : c.scope === 'institution' || c.scope === 'global'
                            ? ' · Institution-wide'
                            : ''}
                      </div>
                    </div>
                  </div>
                  {checked && <Check className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />}
                </label>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
