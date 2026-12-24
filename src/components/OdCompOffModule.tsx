import React, { useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { formatDateShort, formatNumber } from '../lib/utils';
import { authFetch } from '../lib/firebase';
import type { BootstrapPayload } from '../shared/types';
import { toast } from 'sonner';
import { Button, EmptyState, Field, Input, MetricTile, Panel, SectionHeader, Select, Textarea } from './ui/Primitives';

export function OdView({
  data,
  onCreateOd,
  onUpdateOdStatus,
}: {
  data: BootstrapPayload;
  onCreateOd: (p: {
    date: string;
    endDate: string;
    organization: string;
    location: string;
    reason: string;
    approvalReference: string;
    status: 'Pending' | 'Approved' | 'Rejected';
    proofFileName?: string | null;
    proofMimeType?: string | null;
    proofBase64?: string | null;
  }) => Promise<boolean>;
  onUpdateOdStatus: (id: number, status: 'Pending' | 'Approved' | 'Rejected', approvalReference?: string) => Promise<void>;
}) {
  const [date, setDate] = useState(data.currentDate);
  const [endDate, setEndDate] = useState(data.currentDate);
  const [organization, setOrganization] = useState('');
  const [location, setLocation] = useState('');
  const [reason, setReason] = useState('');
  const [approvalReference, setApprovalReference] = useState('');
  const [status, setStatus] = useState<'Pending' | 'Approved'>('Pending');
  const [proof, setProof] = useState<{ name: string; mime: string; base64: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Proof document must be 2 MB or smaller.');
      return;
    }
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      toast.error('Only PDF, PNG, JPEG, or WebP files are allowed.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setProof({
        name: file.name,
        mime: file.type,
        base64: String(reader.result || ''),
      });
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const ok = await onCreateOd({
        date,
        endDate,
        organization: organization.trim(),
        location: location.trim(),
        reason: reason.trim(),
        approvalReference: approvalReference.trim(),
        status,
        proofFileName: proof?.name || null,
        proofMimeType: proof?.mime || null,
        proofBase64: proof?.base64 || null,
      });
      if (ok) {
        setOrganization('');
        setLocation('');
        setReason('');
        setApprovalReference('');
        setProof(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadProof = async (id: number, fileName: string | null) => {
    try {
      const res = await authFetch(`/api/od/${id}/proof`);
      if (!res.ok) throw new Error('Could not download proof');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName || `od-proof-${id}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error('Failed to download supporting document.');
    }
  };

  const approvedCount = data.odApplications.filter((o) => o.status === 'Approved').length;
  const pendingCount = data.odApplications.filter((o) => o.status === 'Pending').length;

  return (
    <div className="space-y-8">
      <SectionHeader
        title="On Duty (OD) Management"
        subtitle="Approved OD counts as Present with zero EL or CL deduction. Unapproved OD is never automatically treated as Present."
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <MetricTile label="Approved OD" value={approvedCount} subtext="Treated as Present" accentClass="text-violet-700 dark:text-violet-400" />
        <MetricTile label="Pending Approval" value={pendingCount} subtext="Awaiting confirmation" />
        <MetricTile label="Total OD Applications" value={data.odApplications.length} />
      </div>

      <Panel className="p-5">
        <h3 className="text-base font-semibold mb-4">Apply for On Duty (OD)</h3>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Field label="Start Date">
              <Input type="date" required value={date} onChange={(e) => { setDate(e.target.value); if (endDate < e.target.value) setEndDate(e.target.value); }} />
            </Field>
            <Field label="End Date">
              <Input type="date" required min={date} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </Field>
            <Field label="Institution / Organization">
              <Input required value={organization} onChange={(e) => setOrganization(e.target.value)} placeholder="e.g. Anna University" />
            </Field>
            <Field label="Location">
              <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Chennai" />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Field label="Approval Reference (optional)">
              <Input value={approvalReference} onChange={(e) => setApprovalReference(e.target.value)} placeholder="Memo / Letter No." />
            </Field>
            <Field label="Initial Status">
              <Select value={status} onChange={(e) => setStatus(e.target.value as 'Pending' | 'Approved')}>
                <option value="Pending">Pending</option>
                <option value="Approved">Approved</option>
              </Select>
            </Field>
            <Field label="Permission Document (PDF/Image, max 2 MB)">
              <label className="flex items-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]">
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{proof ? proof.name : 'Choose supporting proof...'}</span>
                <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={handleFile} className="hidden" />
              </label>
            </Field>
          </div>
          <Field label="Reason / Purpose">
            <Textarea required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="External exam duty, workshop, conference..." />
          </Field>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Submitting...' : 'Submit OD Application'}
          </Button>
        </form>
      </Panel>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">OD Records</h3>
        </div>
        {data.odApplications.length === 0 ? (
          <EmptyState
            title="No OD applications recorded"
            description="Submit an On Duty application above with institution details and optional supporting proof."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Dates</th>
                  <th className="py-2.5 px-4 font-medium">Organization</th>
                  <th className="py-2.5 px-4 font-medium">Reference</th>
                  <th className="py-2.5 px-4 font-medium">Proof</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Update Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.odApplications.map((o) => (
                  <tr key={o.id}>
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                      {o.date}{o.endDate !== o.date ? ` → ${o.endDate}` : ''}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{o.organization}</div>
                      <div className="text-[11px] text-slate-500">{o.location || o.reason}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">{o.approvalReference || '—'}</td>
                    <td className="py-2.5 px-4">
                      {o.hasProof ? (
                        <button
                          type="button"
                          onClick={() => handleDownloadProof(o.id, o.proofFileName)}
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          <Download className="w-3 h-3" /> {o.proofFileName}
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className={`py-2.5 px-4 font-semibold ${o.status === 'Approved' ? 'text-violet-700 dark:text-violet-400' : o.status === 'Rejected' ? 'text-rose-600' : 'text-amber-700 dark:text-amber-400'}`}>
                      {o.status}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {o.status !== 'Approved' && (
                          <Button variant="ghost" size="sm" onClick={() => onUpdateOdStatus(o.id, 'Approved')}>
                            Approve
                          </Button>
                        )}
                        {o.status !== 'Rejected' && (
                          <Button variant="ghost" size="sm" onClick={() => onUpdateOdStatus(o.id, 'Rejected')} className="text-rose-600">
                            Reject
                          </Button>
                        )}
                        {o.status !== 'Pending' && (
                          <Button variant="ghost" size="sm" onClick={() => onUpdateOdStatus(o.id, 'Pending')}>
                            Set Pending
                          </Button>
                        )}
                      </div>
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

export function CompOffView({
  data,
  onCreateCompOff,
  onUpdateCompOffStatus,
}: {
  data: BootstrapPayload;
  onCreateCompOff: (p: {
    transactionType: 'EARN' | 'USE';
    workDate: string;
    days: number;
    reason: string;
    status?: 'Pending' | 'Confirmed';
  }) => Promise<boolean>;
  onUpdateCompOffStatus: (id: number, status: 'Pending' | 'Confirmed' | 'Rejected') => Promise<void>;
}) {
  const [transactionType, setTransactionType] = useState<'EARN' | 'USE'>('EARN');
  const [workDate, setWorkDate] = useState(data.currentDate);
  const [days, setDays] = useState(1);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const ok = await onCreateCompOff({
        transactionType,
        workDate,
        days,
        reason: reason.trim(),
        status: transactionType === 'EARN' ? 'Pending' : undefined,
      });
      if (ok) setReason('');
    } finally {
      setBusy(false);
    }
  };

  const co = data.compOffSummary;

  return (
    <div className="space-y-8">
      <SectionHeader
        title="Compensatory Off (Comp-Off)"
        subtitle={`Tracked separately from EL and CL · Credits expire after ${data.settings.compOffExpiryDays} days (configurable in Settings).`}
      />

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <MetricTile label="Available" value={formatNumber(co.available)} accentClass="text-teal-700 dark:text-teal-400" />
        <MetricTile label="Confirmed Earned" value={formatNumber(co.earned)} />
        <MetricTile label="Pending Approval" value={formatNumber(co.pending)} />
        <MetricTile label="Used" value={formatNumber(co.used)} />
        <MetricTile label="Expired" value={formatNumber(co.expired)} />
      </div>

      <Panel className="p-5">
        <h3 className="text-base font-semibold mb-4">Record or Redeem Comp-Off</h3>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Field label="Action">
              <Select
                value={transactionType}
                onChange={(e) => setTransactionType(e.target.value as 'EARN' | 'USE')}
              >
                <option value="EARN">Earn Credit (Holiday / Weekly Off Work)</option>
                <option value="USE">Use Comp-Off Against Working Day</option>
              </Select>
            </Field>
            <Field label={transactionType === 'EARN' ? 'Holiday Date Worked' : 'Working Day to Avail'}>
              <Input type="date" required value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
            </Field>
            <Field label="Days">
              <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
                <option value="1">1 Day</option>
                <option value="0.5">0.5 Day</option>
              </Select>
            </Field>
          </div>
          <Field label="Reason">
            <Textarea required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Describe holiday duty performed or Comp-Off usage..." />
          </Field>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Processing...' : transactionType === 'EARN' ? 'Create Pending Credit' : 'Apply Comp-Off'}
          </Button>
        </form>
      </Panel>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Comp-Off Transaction Ledger</h3>
        </div>
        {data.compOffTransactions.length === 0 ? (
          <EmptyState
            title="No Comp-Off transactions yet"
            description="Punching attendance on a Sunday, 1st/3rd Saturday, or declared holiday automatically generates a pending Comp-Off credit here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Type</th>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium text-right">Days</th>
                  <th className="py-2.5 px-4 font-medium">Expiry</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Reason</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.compOffTransactions.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5 px-4 font-semibold">{c.transactionType}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">{c.workDate}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{formatNumber(c.days)}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">{c.expiryDate ? formatDateShort(c.expiryDate) : '—'}</td>
                    <td className={`py-2.5 px-4 font-medium ${c.status === 'Confirmed' ? 'text-teal-700 dark:text-teal-400' : c.status === 'Expired' || c.status === 'Rejected' ? 'text-rose-600' : 'text-amber-700 dark:text-amber-400'}`}>
                      {c.status}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 max-w-xs truncate">{c.reason}</td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {c.transactionType === 'EARN' && c.status === 'Pending' && (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => onUpdateCompOffStatus(c.id, 'Confirmed')}>
                            Confirm
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => onUpdateCompOffStatus(c.id, 'Rejected')} className="text-rose-600">
                            Reject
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
    </div>
  );
}
