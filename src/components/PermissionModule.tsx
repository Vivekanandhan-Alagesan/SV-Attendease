import React, { useCallback, useEffect, useState } from 'react';
import { Clock, FileText, ShieldCheck, Upload } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type {
  DailyPermissionSummaryDTO,
  PermissionApplicationDTO,
} from '../shared/types.ts';
import { canApprovePermissions, type UserRole } from '../shared/rbac.ts';
import { SPECIAL_PERMISSION_CATEGORIES } from '../shared/workflow.ts';
import { formatMinutesAsHoursMinutes, getIstDateStr } from '../shared/ist.ts';
import { Button, Card, Input, SectionHeader, Select, Textarea } from './ui/Primitives.tsx';

export function PermissionModule({
  role,
  onToast,
}: {
  role: UserRole;
  onToast?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [date, setDate] = useState(getIstDateStr());
  const [summary, setSummary] = useState<DailyPermissionSummaryDTO | null>(null);
  const [myPermissions, setMyPermissions] = useState<PermissionApplicationDTO[]>([]);
  const [queue, setQueue] = useState<PermissionApplicationDTO[]>([]);
  const [tab, setTab] = useState<'my' | 'queue'>(canApprovePermissions(role) ? 'queue' : 'my');
  const [busy, setBusy] = useState(false);

  // Request form
  const [permissionType, setPermissionType] = useState<'ORDINARY' | 'SPECIAL'>('ORDINARY');
  const [expectedExitTime, setExpectedExitTime] = useState('10:00');
  const [expectedReturnTime, setExpectedReturnTime] = useState('11:00');
  const [category, setCategory] = useState<string>(SPECIAL_PERMISSION_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [proof, setProof] = useState<{
    fileName: string;
    mimeType: string;
    base64: string;
  } | null>(null);
  const [remarksById, setRemarksById] = useState<Record<number, string>>({});

  const canReview = canApprovePermissions(role);

  const loadAll = useCallback(async () => {
    try {
      const [sumRes, listRes] = await Promise.all([
        apiFetch<{ summary: DailyPermissionSummaryDTO }>(`/api/permissions/summary?date=${date}`),
        apiFetch<{ permissions: PermissionApplicationDTO[] }>('/api/permissions'),
      ]);
      setSummary(sumRes.summary);
      setMyPermissions(listRes.permissions);

      if (canReview || role === 'principal' || role === 'hr') {
        const qRes = await apiFetch<{ queue: PermissionApplicationDTO[] }>('/api/permissions/queue');
        setQueue(qRes.queue);
      }
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    }
  }, [date, canReview, role, onToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setProof(null);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onToast?.('Supporting document must be under 2 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setProof({ fileName: file.name, mimeType: file.type, base64 });
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim()) {
      onToast?.('Please enter a short description.', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/permissions', {
        method: 'POST',
        body: JSON.stringify({
          date,
          permissionType,
          expectedExitTime,
          expectedReturnTime,
          category,
          description: description.trim(),
          proofFileName: proof?.fileName ?? null,
          proofMimeType: proof?.mimeType ?? null,
          proofBase64: proof?.base64 ?? null,
        }),
      });
      setDescription('');
      setProof(null);
      onToast?.('Permission request submitted to your department HoD.', 'success');
      await loadAll();
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDecision = async (
    id: number,
    decision: 'GRANTED' | 'REJECTED' | 'SPECIAL_APPROVED',
  ) => {
    setBusy(true);
    try {
      await apiFetch(`/api/permissions/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, remarks: remarksById[id] || '' }),
      });
      onToast?.(`Permission #${id} marked ${decision.replace('_', ' ')}.`, 'success');
      await loadAll();
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const statusColor = (status: string) => {
    if (status === 'SPECIAL_APPROVED') return 'text-violet-700 bg-violet-50 border-violet-200 dark:text-violet-300 dark:bg-violet-950/40';
    if (status === 'GRANTED') return 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/40';
    if (status === 'REJECTED') return 'text-rose-700 bg-rose-50 border-rose-200 dark:text-rose-300 dark:bg-rose-950/40';
    return 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/40';
  };

  return (
    <div className="space-y-5">
      <Card className="p-4 sm:p-5 space-y-4">
        <SectionHeader
          title="Daily Permission Allowance (08:15–15:25 IST)"
          description="Cumulative ordinary allowance is 2 hours/day. >120–210 min unapproved = Half-Day Leave; >210 min = Full-Day Leave. Approved Special Permission bypasses the counter only for its approved window."
          actions={
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          }
        />

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Allowance</div>
            <div className="mt-1 text-lg font-bold tabular-nums">
              {formatMinutesAsHoursMinutes(summary?.entitlementMinutes ?? 120)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Consumed (Ordinary)</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-blue-600">
              {formatMinutesAsHoursMinutes(summary?.ordinaryConsumedMinutes ?? 0)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Special Exempt</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-violet-600">
              {formatMinutesAsHoursMinutes(summary?.specialExemptMinutes ?? 0)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Remaining</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-emerald-600">
              {formatMinutesAsHoursMinutes(summary?.remainingMinutes ?? 120)}
            </div>
          </div>
          <div className="col-span-2 lg:col-span-1 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Classification</div>
            <div
              className={`mt-1 text-sm font-bold ${
                summary?.classification === 'Full-Day Leave'
                  ? 'text-rose-600'
                  : summary?.classification === 'Half-Day Leave'
                    ? 'text-amber-600'
                    : 'text-emerald-600'
              }`}
            >
              {summary?.classification ?? 'Normal'}
            </div>
          </div>
        </div>
      </Card>

      {(canReview || role === 'principal' || role === 'hr') && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={tab === 'queue' ? 'primary' : 'outline'}
            onClick={() => setTab('queue')}
          >
            <ShieldCheck className="mr-1.5 h-4 w-4" />
            Department / Review Queue ({queue.filter((q) => q.status === 'PENDING').length})
          </Button>
          <Button
            size="sm"
            variant={tab === 'my' ? 'primary' : 'outline'}
            onClick={() => setTab('my')}
          >
            <Clock className="mr-1.5 h-4 w-4" />
            My Requests & Apply
          </Button>
        </div>
      )}

      {tab === 'my' ? (
        <div className="grid gap-5 lg:grid-cols-12">
          <Card className="p-4 sm:p-5 lg:col-span-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              Request Permission / Special Permission
            </h3>
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Permission Type
                </label>
                <Select
                  value={permissionType}
                  onChange={(e) => setPermissionType(e.target.value as 'ORDINARY' | 'SPECIAL')}
                >
                  <option value="ORDINARY">Ordinary Permission (within 2h limit)</option>
                  <option value="SPECIAL">Special Permission (Official College Work)</option>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Expected Exit (IST)
                  </label>
                  <Input
                    type="time"
                    value={expectedExitTime}
                    onChange={(e) => setExpectedExitTime(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Expected Return (IST)
                  </label>
                  <Input
                    type="time"
                    value={expectedReturnTime}
                    onChange={(e) => setExpectedReturnTime(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Category
                </label>
                <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                  {SPECIAL_PERMISSION_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Description / Purpose
                </label>
                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={3}
                  placeholder="Describe the reason or official duty…"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Supporting Document (Optional, PDF/PNG/JPG, max 2 MB)
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300">
                  <Upload className="h-4 w-4" />
                  <span className="truncate">{proof ? proof.fileName : 'Upload supporting file'}</span>
                  <input type="file" accept=".pdf,image/png,image/jpeg,image/webp" onChange={handleFile} className="hidden" />
                </label>
              </div>
              <Button type="submit" disabled={busy} className="w-full">
                {busy ? 'Submitting…' : 'Submit to Department HoD'}
              </Button>
            </form>
          </Card>

          <Card className="p-4 sm:p-5 lg:col-span-7 space-y-3">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              My Permission History
            </h3>
            {myPermissions.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">No permission requests yet.</p>
            ) : (
              <div className="space-y-2.5">
                {myPermissions.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5 dark:border-slate-800"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {p.date} · {p.expectedExitTime}–{p.expectedReturnTime} ({p.category})
                      </div>
                      <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${statusColor(p.status)}`}>
                        {p.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{p.description}</p>
                    {p.varianceMinutes !== 0 && p.status === 'SPECIAL_APPROVED' && (
                      <div className="text-amber-600 font-medium">
                        Actual vs Approved Variance: {p.varianceMinutes > 0 ? `+${p.varianceMinutes}` : p.varianceMinutes} min
                      </div>
                    )}
                    {p.remarks && (
                      <div className="text-slate-500">HoD Remarks: {p.remarks}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : (
        <Card className="p-4 sm:p-5 space-y-3">
          <SectionHeader
            title="Permission & Special Permission Approval Queue"
            description="HoD decisions: GRANTED (counts against 2h ordinary allowance), REJECTED (unapproved), or SPECIAL PERMISSION (exempts approved official-duty window)."
          />
          {queue.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No permission requests in queue.</p>
          ) : (
            <div className="space-y-3">
              {queue.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg border border-slate-200 p-3.5 space-y-2.5 dark:border-slate-800"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                        {p.memberName} ({p.employeeId || '—'}) · {p.department}
                      </div>
                      <div className="text-xs text-slate-500">
                        {p.date} · {p.expectedExitTime}–{p.expectedReturnTime} · {p.permissionType} ({p.category})
                      </div>
                    </div>
                    <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${statusColor(p.status)}`}>
                      {p.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{p.description}</p>
                  {p.hasProof && (
                    <a
                      href={`/api/permissions/${p.id}/proof`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                    >
                      <FileText className="h-3.5 w-3.5" /> View Proof ({p.proofFileName})
                    </a>
                  )}
                  {canReview && p.status === 'PENDING' && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <Input
                        value={remarksById[p.id] || ''}
                        onChange={(e) => setRemarksById((m) => ({ ...m, [p.id]: e.target.value }))}
                        placeholder="Decision remarks (optional)"
                        className="flex-1"
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" disabled={busy} onClick={() => handleDecision(p.id, 'GRANTED')}>
                          GRANTED
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => handleDecision(p.id, 'SPECIAL_APPROVED')}
                        >
                          SPECIAL PERMISSION
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => handleDecision(p.id, 'REJECTED')}
                        >
                          REJECTED
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
