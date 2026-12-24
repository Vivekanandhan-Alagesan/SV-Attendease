import React, { useCallback, useEffect, useState } from 'react';
import { CalendarX2, CheckCircle2, History, PauseCircle, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { LeaveApplicationDTO } from '../shared/types.ts';
import type { UserRole } from '../shared/rbac.ts';
import {
  LEAVE_STATUSES,
  canRevokeLeaveRecord,
  getLeaveStatusBadgeClass,
  isPrincipalHoldActive,
} from '../shared/workflow.ts';
import { getIstDateTimeLabel, getRevocationDeadlineDateIst } from '../shared/ist.ts';
import { Button, Card, Input, Modal, SectionHeader } from './ui/Primitives.tsx';

export function LeaveApprovalModule({
  role,
  onToast,
  onChanged,
}: {
  role: UserRole;
  onToast?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onChanged?: () => void;
}) {
  const [leaves, setLeaves] = useState<LeaveApplicationDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [remarksById, setRemarksById] = useState<Record<number, string>>({});
  const [historyLeave, setHistoryLeave] = useState<LeaveApplicationDTO | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ leaves: LeaveApplicationDTO[] }>('/api/leaves/workflow');
      setLeaves(res.leaves);
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const actHod = async (
    id: number,
    action: 'approve_forward' | 'reject' | 'hold' | 'meeting_complete',
  ) => {
    const remarks = (remarksById[id] || '').trim();
    if (action === 'hold' && !remarks) {
      onToast?.('Hold reason is mandatory.', 'error');
      return;
    }
    setBusyId(id);
    try {
      await apiFetch(`/api/leaves/${id}/hod-decision`, {
        method: 'POST',
        body: JSON.stringify({ action, remarks }),
      });
      onToast?.('HoD leave decision saved.', 'success');
      await loadQueue();
      onChanged?.();
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const actPrincipal = async (
    id: number,
    action: 'approve' | 'reject' | 'hold' | 'meeting_complete',
  ) => {
    const remarks = (remarksById[id] || '').trim();
    if ((action === 'hold' || action === 'reject') && !remarks) {
      onToast?.(`Reason is mandatory to ${action} this leave.`, 'error');
      return;
    }
    setBusyId(id);
    try {
      await apiFetch(`/api/leaves/${id}/principal-decision`, {
        method: 'POST',
        body: JSON.stringify({ action, remarks }),
      });
      onToast?.('Principal decision saved.', 'success');
      await loadQueue();
      onChanged?.();
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const actRevoke = async (id: number) => {
    const reason = (remarksById[id] || '').trim();
    if (reason.length < 3) {
      onToast?.('A mandatory revocation reason (min 3 characters) is required.', 'error');
      return;
    }
    setBusyId(id);
    try {
      await apiFetch(`/api/leaves/${id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      onToast?.('Approved leave revoked and balance restored once.', 'success');
      await loadQueue();
      onChanged?.();
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="p-4 sm:p-5 space-y-4">
      <SectionHeader
        title="Two-Level Leave Approval Center (HoD → Principal)"
        description={
          role === 'principal'
            ? 'Shows only HoD-approved & forwarded leaves. Balances deduct only upon your approval. Revocation is allowed up to 1 calendar day before leave date (IST).'
            : role === 'hod'
              ? 'First-level review for your department. While Principal hold is active, HoD cannot approve or forward.'
              : 'Read-only monitoring view of the institutional leave workflow.'
        }
      />

      {loading ? (
        <p className="py-8 text-center text-sm text-slate-500">Loading leave workflow queue…</p>
      ) : leaves.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">No leave applications in your queue.</p>
      ) : (
        <div className="space-y-3">
          {leaves.map((lv) => {
            const principalHold = isPrincipalHoldActive(lv.status);
            const revokeCheck = canRevokeLeaveRecord(
              lv.status,
              lv.startDate,
              Boolean(lv.revocationRestored),
              role,
            );

            return (
              <div
                key={lv.id}
                className="rounded-lg border border-slate-200 p-4 space-y-3 dark:border-slate-800"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      {lv.memberName} ({lv.employeeId || '—'}) · {lv.department}
                    </div>
                    <div className="text-xs text-slate-500">
                      {lv.leaveType} · {lv.durationType === 'HALF' ? `Half-Day (${lv.halfDaySession})` : `${lv.totalDays} day(s)`} · {lv.startDate}
                      {lv.endDate !== lv.startDate ? ` to ${lv.endDate}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${getLeaveStatusBadgeClass(lv.status)}`}>
                      {lv.status}
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => setHistoryLeave(lv)}>
                      <History className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300">
                  <strong>Reason:</strong> {lv.reason}
                </p>

                {lv.hodRemarks && (
                  <p className="text-xs text-slate-500">
                    <strong>HoD Remarks:</strong> {lv.hodRemarks}
                  </p>
                )}
                {lv.principalRemarks && (
                  <p className="text-xs text-slate-500">
                    <strong>Principal Remarks:</strong> {lv.principalRemarks}
                  </p>
                )}
                {lv.revocationReason && (
                  <p className="text-xs font-medium text-rose-600">
                    <strong>Revoked Reason:</strong> {lv.revocationReason}
                  </p>
                )}

                {role === 'hod' &&
                  (lv.status === LEAVE_STATUSES.PENDING_HOD ||
                    lv.status === LEAVE_STATUSES.HOLD_HOD ||
                    lv.status === LEAVE_STATUSES.MEETING_COMPLETED ||
                    principalHold) && (
                    <div className="space-y-2 pt-1">
                      {principalHold && (
                        <div className="rounded bg-orange-50 px-2.5 py-1.5 text-xs text-orange-800 dark:bg-orange-950/30 dark:text-orange-200">
                          Principal hold is active — HoD cannot approve or forward this application.
                        </div>
                      )}
                      <div className="flex flex-col sm:flex-row gap-2">
                        <Input
                          value={remarksById[lv.id] || ''}
                          onChange={(e) => setRemarksById((m) => ({ ...m, [lv.id]: e.target.value }))}
                          placeholder="Remarks / mandatory hold reason"
                          className="flex-1"
                        />
                        <div className="flex flex-wrap gap-2">
                          {lv.status === LEAVE_STATUSES.HOLD_HOD && !lv.hodMeetingCompleted && (
                            <Button size="sm" variant="secondary" disabled={busyId === lv.id} onClick={() => actHod(lv.id, 'meeting_complete')}>
                              Record Meeting Done
                            </Button>
                          )}
                          {!principalHold && (
                            <Button size="sm" disabled={busyId === lv.id} onClick={() => actHod(lv.id, 'approve_forward')}>
                              <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                              Approve & Forward
                            </Button>
                          )}
                          <Button size="sm" variant="outline" disabled={busyId === lv.id} onClick={() => actHod(lv.id, 'hold')}>
                            <PauseCircle className="mr-1 h-3.5 w-3.5" /> Hold
                          </Button>
                          <Button size="sm" variant="outline" disabled={busyId === lv.id} onClick={() => actHod(lv.id, 'reject')}>
                            <XCircle className="mr-1 h-3.5 w-3.5" /> Reject
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}

                {role === 'principal' &&
                  (lv.status === LEAVE_STATUSES.FORWARDED_PRINCIPAL ||
                    lv.status === LEAVE_STATUSES.PENDING_PRINCIPAL ||
                    lv.status === LEAVE_STATUSES.HOLD_PRINCIPAL ||
                    lv.status === LEAVE_STATUSES.MEETING_COMPLETED) && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <Input
                        value={remarksById[lv.id] || ''}
                        onChange={(e) => setRemarksById((m) => ({ ...m, [lv.id]: e.target.value }))}
                        placeholder="Decision remarks / mandatory hold or reject reason"
                        className="flex-1"
                      />
                      <div className="flex flex-wrap gap-2">
                        {lv.status === LEAVE_STATUSES.HOLD_PRINCIPAL && !lv.principalMeetingCompleted && (
                          <Button size="sm" variant="secondary" disabled={busyId === lv.id} onClick={() => actPrincipal(lv.id, 'meeting_complete')}>
                            Record Meeting Done
                          </Button>
                        )}
                        <Button size="sm" disabled={busyId === lv.id} onClick={() => actPrincipal(lv.id, 'approve')}>
                          <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Approve
                        </Button>
                        <Button size="sm" variant="outline" disabled={busyId === lv.id} onClick={() => actPrincipal(lv.id, 'hold')}>
                          <PauseCircle className="mr-1 h-3.5 w-3.5" /> Hold
                        </Button>
                        <Button size="sm" variant="outline" disabled={busyId === lv.id} onClick={() => actPrincipal(lv.id, 'reject')}>
                          <XCircle className="mr-1 h-3.5 w-3.5" /> Reject
                        </Button>
                      </div>
                    </div>
                  )}

                {role === 'principal' &&
                  (lv.status === LEAVE_STATUSES.APPROVED_PRINCIPAL ||
                    lv.status === LEAVE_STATUSES.LEGACY_APPROVED) && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <Input
                        value={remarksById[lv.id] || ''}
                        onChange={(e) => setRemarksById((m) => ({ ...m, [lv.id]: e.target.value }))}
                        placeholder={
                          revokeCheck.allowed
                            ? `Mandatory revocation reason (deadline: ${getRevocationDeadlineDateIst(lv.startDate)} IST)`
                            : revokeCheck.reason || 'Revocation closed'
                        }
                        disabled={!revokeCheck.allowed}
                        className="flex-1"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!revokeCheck.allowed || busyId === lv.id}
                        onClick={() => actRevoke(lv.id)}
                      >
                        <CalendarX2 className="mr-1 h-3.5 w-3.5" /> Revoke Leave
                      </Button>
                    </div>
                  )}
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(historyLeave)}
        onClose={() => setHistoryLeave(null)}
        title={`Approval History — Leave #${historyLeave?.id ?? ''}`}
      >
        <div className="space-y-3">
          {!historyLeave?.history || historyLeave.history.length === 0 ? (
            <p className="text-sm text-slate-500">No workflow history recorded yet.</p>
          ) : (
            historyLeave.history.map((h) => (
              <div key={h.id} className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                <div className="font-semibold text-slate-800 dark:text-slate-100">
                  {h.fromStatus} → {h.toStatus}
                </div>
                <div className="mt-0.5 text-slate-500">
                  {h.actorName} ({h.actorRole.toUpperCase()}) · {getIstDateTimeLabel(h.createdAt)}
                </div>
                {h.remarks && <div className="mt-1 text-slate-600 dark:text-slate-300">{h.remarks}</div>}
              </div>
            ))
          )}
        </div>
      </Modal>
    </Card>
  );
}
