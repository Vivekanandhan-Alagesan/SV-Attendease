import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock3, Lock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { authFetch } from '../lib/firebase';
import {
  OFFICIAL_EMAIL_DOMAIN,
  extractOfficialEmailPrefix,
  formatOfficialEmail,
  isValidMobileNumber,
  isValidOfficialEmail,
  isValidPersonalEmail,
  normalizeMobileNumber,
} from '../shared/contact';
import { DEFAULT_INSTITUTION_NAME, type AuthStatusPayload } from '../shared/types';
import { Button, Field, Input, Panel, Select } from './ui/Primitives';

export function PendingApprovalView({
  status,
  onStatusUpdated,
  onRefresh,
  onSignOut,
}: {
  status: AuthStatusPayload;
  onStatusUpdated: (next: AuthStatusPayload) => void;
  onRefresh: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState(status.profileSubmitted ? status.displayName : '');
  const [employeeId, setEmployeeId] = useState(status.profileSubmitted ? status.employeeId : '');
  const [department, setDepartment] = useState(status.department || '');
  const [designation, setDesignation] = useState(status.designation || '');
  const [mobileNumber, setMobileNumber] = useState(status.profileSubmitted ? status.mobileNumber || '' : '');
  const [officialPrefix, setOfficialPrefix] = useState(
    status.profileSubmitted ? extractOfficialEmailPrefix(status.officialEmail) : '',
  );
  const [personalEmail, setPersonalEmail] = useState(status.profileSubmitted ? status.personalEmail || '' : '');
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (status.profileSubmitted) {
      setDisplayName(status.displayName);
      setEmployeeId(status.employeeId);
      setDepartment(status.department);
      setDesignation(status.designation);
      setMobileNumber(status.mobileNumber || '');
      setOfficialPrefix(extractOfficialEmailPrefix(status.officialEmail));
      setPersonalEmail(status.personalEmail || '');
    }
  }, [status]);

  const isRejected = status.approvalStatus === 'rejected';
  const isLocked = Boolean(status.profileSubmitted);
  const institutionName = status.institutionName || DEFAULT_INSTITUTION_NAME;
  const officialEmailFull = formatOfficialEmail(officialPrefix);

  const deptOptions = Array.from(
    new Set(status.departments.map((d) => d.name).filter(Boolean)),
  ).sort();

  const desigOptions = Array.from(
    new Set(status.designations.map((d) => d.name).filter(Boolean)),
  ).sort();

  const handleReview = (e: React.FormEvent) => {
    e.preventDefault();
    if (displayName.trim().length < 2) {
      toast.error('Please type your full name.');
      return;
    }
    if (!employeeId.trim()) {
      toast.error('Please type your employee number.');
      return;
    }
    if (!department) {
      toast.error('Please select your department.');
      return;
    }
    if (!designation) {
      toast.error('Please select your designation.');
      return;
    }
    if (!isValidMobileNumber(mobileNumber)) {
      toast.error('Please enter a valid mobile number (10 digits, or with country code).');
      return;
    }
    if (!isValidOfficialEmail(officialEmailFull)) {
      toast.error(`Please enter a valid official mail ID ending with ${OFFICIAL_EMAIL_DOMAIN}.`);
      return;
    }
    if (!isValidPersonalEmail(personalEmail)) {
      toast.error('Please enter a valid personal mail ID.');
      return;
    }
    setReviewing(true);
  };

  const handleConfirmSubmit = async () => {
    setSaving(true);
    try {
      const res = await authFetch('/api/auth/request-profile', {
        method: 'PUT',
        body: JSON.stringify({
          displayName: displayName.trim(),
          employeeId: employeeId.trim(),
          department,
          designation,
          mobileNumber: normalizeMobileNumber(mobileNumber),
          officialEmail: officialEmailFull,
          personalEmail: personalEmail.trim().toLowerCase(),
          verified: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || 'Could not submit your details.');
        setReviewing(false);
        return;
      }
      setReviewing(false);
      onStatusUpdated(body as AuthStatusPayload);
      toast.success('Details verified and submitted. Waiting for HoD, Admin, or Master approval.');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckAgain = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-xl space-y-4">
        <div className="flex flex-col items-center text-center gap-1.5">
          <img
            src="/assets/aistudio/SV_AttendEase_Logo_under_1MB_79b42972.webp"
            alt="SV AttendEase"
            className="w-16 h-16 rounded-[22%] object-cover bg-white shadow-sm"
          />
          <div className="text-lg font-bold tracking-tight">SV AttendEase</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Account Registration &amp; Approval
          </p>
        </div>

        <Panel className="p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                isRejected
                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400'
                  : isLocked
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400'
                    : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400'
              }`}
            >
              {isRejected ? (
                <ShieldAlert className="w-5 h-5" />
              ) : isLocked ? (
                <Lock className="w-5 h-5" />
              ) : (
                <Clock3 className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <h1 className="text-base font-semibold">
                {isRejected
                  ? 'Access Request Declined'
                  : isLocked
                    ? 'Submitted — Waiting for Approval'
                    : 'Complete Your Profile Details'}
              </h1>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {isRejected
                  ? `Your sign-in (${status.email}) was declined. Contact your Department HoD, Admin, or Master account if you believe this is a mistake.`
                  : isLocked
                    ? 'Your details are submitted and locked. Only your Department HoD, Admin, or Master can edit them. You will get access once approved.'
                    : 'Fill in your details carefully. Once submitted, you cannot edit them yourself — only your Department HoD, Admin, or Master can make changes.'}
              </p>
            </div>
          </div>

          {!isRejected && isLocked && (
            <div className="space-y-4 pt-3 border-t border-slate-100 dark:border-slate-800">
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <dt className="text-slate-500 dark:text-slate-400">Institution Name</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{institutionName}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Full Name</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{status.displayName}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Employee Number</dt>
                  <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">{status.employeeId}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Department</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{status.department}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Designation</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{status.designation}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Mobile Number</dt>
                  <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">{status.mobileNumber || '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Personal Mail ID</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-all">{status.personalEmail || '—'}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-slate-500 dark:text-slate-400">Official Mail ID</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-all">{status.officialEmail || '—'}</dd>
                </div>
              </dl>
              <div className="flex items-center justify-end pt-1">
                <Button type="button" variant="primary" size="sm" onClick={handleCheckAgain} disabled={refreshing}>
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Check Approval Status
                </Button>
              </div>
            </div>
          )}

          {!isRejected && !isLocked && !reviewing && (
            <form onSubmit={handleReview} className="space-y-4 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Field label="Institution Name (Default — Master managed)">
                <Input value={institutionName} disabled readOnly className="text-xs bg-slate-100 dark:bg-slate-800/60" />
              </Field>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Full Name">
                  <Input
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Type your full name"
                  />
                </Field>
                <Field label="Employee Number">
                  <Input
                    required
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    placeholder="Type your employee no."
                  />
                </Field>
                <Field label="Department (routes to HoD)">
                  <Select required value={department} onChange={(e) => setDepartment(e.target.value)}>
                    <option value="">Select department...</option>
                    {deptOptions.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Designation">
                  <Select required value={designation} onChange={(e) => setDesignation(e.target.value)}>
                    <option value="">Select designation...</option>
                    {desigOptions.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Mobile Number">
                  <Input
                    type="tel"
                    required
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="e.g. 9876543210"
                  />
                </Field>
                <Field label="Personal Mail ID">
                  <Input
                    type="email"
                    required
                    value={personalEmail}
                    onChange={(e) => setPersonalEmail(e.target.value)}
                    placeholder="you@gmail.com"
                  />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Official Mail ID">
                    <div className="flex items-stretch rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-blue-500/40 focus-within:border-blue-500">
                      <input
                        type="text"
                        required
                        value={officialPrefix}
                        onChange={(e) => setOfficialPrefix(extractOfficialEmailPrefix(e.target.value))}
                        placeholder="username"
                        className="flex-1 min-w-0 px-3 py-2 text-sm bg-transparent outline-none text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                      />
                      <span className="px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-l border-slate-300 dark:border-slate-700 flex items-center whitespace-nowrap">
                        {OFFICIAL_EMAIL_DOMAIN}
                      </span>
                    </div>
                  </Field>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button type="submit" variant="primary" size="sm">
                  Review &amp; Submit
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={handleCheckAgain} disabled={refreshing}>
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Check Status
                </Button>
              </div>
            </form>
          )}

          {!isRejected && !isLocked && reviewing && (
            <div className="space-y-4 pt-3 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/80 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Please verify every detail below before submitting. Once submitted, you <strong>cannot edit</strong> them further — only your Department HoD, Admin, or Master can make corrections.
                </span>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 p-3.5 bg-slate-50/70 dark:bg-slate-800/40">
                <div className="sm:col-span-2">
                  <dt className="text-slate-500 dark:text-slate-400">Institution Name</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{institutionName}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Full Name</dt>
                  <dd className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{displayName.trim()}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Employee Number</dt>
                  <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{employeeId.trim()}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Department</dt>
                  <dd className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{department}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Designation</dt>
                  <dd className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{designation}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Mobile Number</dt>
                  <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{normalizeMobileNumber(mobileNumber)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Personal Mail ID</dt>
                  <dd className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 break-all">{personalEmail.trim().toLowerCase()}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-slate-500 dark:text-slate-400">Official Mail ID</dt>
                  <dd className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 break-all">{officialEmailFull}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={() => setReviewing(false)}>
                  Go Back &amp; Edit
                </Button>
                <Button type="button" variant="primary" size="sm" disabled={saving} onClick={handleConfirmSubmit}>
                  {saving ? 'Submitting...' : 'Confirm & Submit'}
                </Button>
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <span className="text-[11px] text-slate-500 truncate max-w-[260px]">
              Signed in as {status.email}
            </span>
            <Button variant="ghost" size="sm" onClick={onSignOut}>
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
