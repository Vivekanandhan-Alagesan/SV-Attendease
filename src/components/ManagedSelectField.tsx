import React, { useEffect, useRef, useState } from 'react';
import { Check, Pencil, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { authFetch } from '../lib/firebase';
import { Input, Select } from './ui/Primitives';

const SENTINEL_ADD = '__MANAGE_ADD_NEW__';
const SENTINEL_EDIT = '__MANAGE_EDIT_SELECTED__';

/**
 * Reusable dropdown with Add and Edit options available both:
 * 1. Directly inside the dropdown menu ("+ Add new...", "Edit ...")
 * 2. As clear "+ Add" and "Edit" buttons beside the label
 *
 * Strictly gated by `canManage` (server also enforces exact RBAC):
 * - Department & Designation: Master only
 * - Co-Ordinator: HoD (own dept), Admin, Master
 */
export function ManagedSelectField({
  label,
  value,
  options,
  emptyLabel,
  disabled,
  canManage,
  endpoint,
  catalogItems,
  extraBody,
  placeholder,
  onChange,
  onCatalogChanged,
}: {
  label: string;
  value: string;
  options: string[];
  emptyLabel?: string;
  disabled?: boolean;
  canManage: boolean;
  endpoint: '/api/org/departments' | '/api/org/designations' | '/api/org/coordinators';
  catalogItems: Array<{ id: number; name: string; department?: string; description?: string }>;
  extraBody?: Record<string, string>;
  placeholder: string;
  onChange: (nextValue: string) => void;
  onCatalogChanged: () => Promise<void>;
}) {
  const [mode, setMode] = useState<'none' | 'add' | 'edit'>('none');
  const [draftName, setDraftName] = useState('');
  const [busy, setBusy] = useState(false);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (mode === 'none') return;
    const timer = window.setTimeout(() => {
      inlineInputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [mode]);

  const selectedItem = catalogItems.find(
    (item) => item.name.trim().toLowerCase() === (value || '').trim().toLowerCase(),
  );

  const openAdd = () => {
    setDraftName('');
    setMode('add');
  };

  const openEdit = () => {
    if (!selectedItem) return;
    setDraftName(selectedItem.name);
    setMode('edit');
  };

  const handleSelectChange = (nextVal: string) => {
    if (canManage && nextVal === SENTINEL_ADD) {
      openAdd();
      return;
    }
    if (canManage && nextVal === SENTINEL_EDIT) {
      openEdit();
      return;
    }
    onChange(nextVal);
  };

  const handleSubmit = async () => {
    const trimmed = draftName.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const isEdit = mode === 'edit' && selectedItem;
      const url = isEdit ? `${endpoint}/${selectedItem.id}` : endpoint;
      const res = await authFetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        body: JSON.stringify({
          name: trimmed,
          ...(isEdit ? { description: selectedItem.description || '' } : {}),
          ...(extraBody || {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || `Could not ${isEdit ? 'update' : 'add'} ${label.toLowerCase()}`);
        return;
      }
      toast.success(`${label} "${trimmed}" ${isEdit ? 'updated' : 'added'}.`);
      setMode('none');
      setDraftName('');
      onChange(trimmed);
      await onCatalogChanged();
    } catch {
      toast.error(`Network error while saving ${label.toLowerCase()}.`);
    } finally {
      setBusy(false);
    }
  };

  const normalizedOptions = Array.from(
    new Set([...options, ...(value ? [value] : [])].filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 truncate">
          {label}
        </span>
        {canManage && mode === 'none' && (
          <span className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-1 min-h-[28px] px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/50 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> Add
            </button>
            {selectedItem && (
              <button
                type="button"
                onClick={openEdit}
                className="inline-flex items-center gap-1 min-h-[28px] px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Pencil className="w-2.5 h-2.5" /> Edit
              </button>
            )}
          </span>
        )}
      </div>
      <Select
        disabled={disabled}
        value={value}
        onChange={(e) => handleSelectChange(e.target.value)}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {normalizedOptions.map((opt) => (
          <option key={opt} value={opt}>{opt}</option>
        ))}
        {canManage && !disabled && (
          <option value={SENTINEL_ADD}>+ Add new {label.toLowerCase()}...</option>
        )}
        {canManage && !disabled && selectedItem && (
          <option value={SENTINEL_EDIT}>Edit &ldquo;{selectedItem.name}&rdquo;...</option>
        )}
      </Select>
      {canManage && mode !== 'none' && (
        <div className="flex items-center gap-1.5 pt-1">
          <input
            ref={inlineInputRef}
            type="text"
            value={draftName}
            disabled={busy}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSubmit();
              } else if (e.key === 'Escape') {
                setMode('none');
              }
            }}
            placeholder={mode === 'add' ? placeholder : `Rename ${selectedItem?.name || ''}`}
            className="flex-1 min-w-0 h-10 sm:h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-base sm:text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
          />
          <button
            type="button"
            disabled={busy || !draftName.trim()}
            onClick={handleSubmit}
            title="Save"
            aria-label="Save option"
            className="h-10 w-10 sm:h-8 sm:w-8 shrink-0 rounded-md bg-blue-600 text-white flex items-center justify-center hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setMode('none')}
            title="Cancel"
            aria-label="Cancel option edit"
            className="h-10 w-10 sm:h-8 sm:w-8 shrink-0 rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
