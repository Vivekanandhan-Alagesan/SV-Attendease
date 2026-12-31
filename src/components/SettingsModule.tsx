import React, { useEffect, useState } from 'react';
import { LocateFixed, MapPin, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { ROLE_LABELS, canManageCatalogs, canManageGeofence } from '../shared/rbac';
import {
  OFFICIAL_EMAIL_DOMAIN,
  extractOfficialEmailPrefix,
  formatOfficialEmail,
} from '../shared/contact';
import { authFetch } from '../lib/firebase';
import type { BootstrapPayload, PolicySettingsDTO } from '../shared/types';
import { Button, Field, Input, Panel, SectionHeader } from './ui/Primitives';
import { ManagedSelectField } from './ManagedSelectField';

export function SettingsView({
  data,
  onSaveSettings,
  onRecalculate,
  onCatalogChanged,
}: {
  data: BootstrapPayload;
  onSaveSettings: (s: PolicySettingsDTO) => Promise<void>;
  onRecalculate: () => Promise<void>;
  onCatalogChanged?: () => Promise<void>;
}) {
  const isOwner = canManageGeofence(data.user.role);
  const canEditCatalogs = canManageCatalogs(data.user.role);
  const [form, setForm] = useState<PolicySettingsDTO>(data.settings);
  const [departmentsCatalog, setDepartmentsCatalog] = useState(data.departmentsCatalog);
  const [designationsCatalog, setDesignationsCatalog] = useState(data.designationsCatalog);
  const [coordinatorsCatalog, setCoordinatorsCatalog] = useState(data.coordinatorsCatalog);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    setForm(data.settings);
  }, [data.settings]);

  useEffect(() => {
    setDepartmentsCatalog(data.departmentsCatalog);
    setDesignationsCatalog(data.designationsCatalog);
    setCoordinatorsCatalog(data.coordinatorsCatalog);
  }, [data.departmentsCatalog, data.designationsCatalog, data.coordinatorsCatalog]);

  const refreshCatalogsOnly = async () => {
    try {
      const res = await authFetch('/api/org/catalogs');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.departments)) setDepartmentsCatalog(json.departments);
        if (Array.isArray(json.designations)) setDesignationsCatalog(json.designations);
        if (Array.isArray(json.coordinators)) setCoordinatorsCatalog(json.coordinators);
      }
    } catch {
      if (onCatalogChanged) await onCatalogChanged();
    }
  };

  const setNum = (key: keyof PolicySettingsDTO, val: string) => {
    const n = Number(val);
    if (!Number.isNaN(n)) setForm((f) => ({ ...f, [key]: n }));
  };

  const handleUseCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast.error('Geolocation is not supported in this browser.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setForm((f) => ({ ...f, campusLatitude: lat, campusLongitude: lng }));
        toast.success(`Captured campus coordinates (±${Math.round(pos.coords.accuracy)}m accuracy). Save settings to apply.`);
        setLocating(false);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          toast.error('Location permission denied. Allow GPS access in your browser settings.');
        } else {
          toast.error('Could not acquire GPS fix. Please try again outdoors or enter coordinates manually.');
        }
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOwner && !form.institutionName.trim()) {
      toast.error('Institution name cannot be empty.');
      return;
    }
    if (isOwner && !form.employeeId.trim()) {
      toast.error('Employee ID is required.');
      return;
    }
    if (isOwner && form.geofenceEnabled && (form.campusLatitude === null || form.campusLongitude === null)) {
      toast.error('Set campus latitude and longitude before enabling GPS geofence verification.');
      return;
    }
    setBusy(true);
    try {
      await onSaveSettings(form);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Settings & Policy Configuration"
        subtitle="Changes recalculate all affected cycles, grace allowances, half-day deductions, and monthly limits atomically."
        actions={
          <Button variant="secondary" size="sm" onClick={onRecalculate}>
            Recalculate Ledger Now
          </Button>
        }
      />

      <form onSubmit={handleSubmit} className="space-y-6">
        <Panel className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Employee &amp; Institution</h3>
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Role: <span className="text-slate-800 dark:text-slate-200">{ROLE_LABELS[data.user.role]}</span>
              {!isOwner && ' · Profile changes managed by HoD, Admin, or Master'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2 lg:col-span-3">
              <Field label={isOwner ? 'Institution Name (Master control — updates all users)' : 'Institution Name (Master managed)'}>
                <Input
                  required
                  disabled={!isOwner}
                  value={form.institutionName}
                  onChange={(e) => setForm((f) => ({ ...f, institutionName: e.target.value }))}
                />
              </Field>
            </div>
            <Field label={isOwner ? 'Employee Name' : 'Employee Name (locked)'}>
              <Input
                disabled={!isOwner}
                value={form.employeeName}
                onChange={(e) => setForm((f) => ({ ...f, employeeName: e.target.value }))}
              />
            </Field>
            <Field label={isOwner ? 'Employee ID' : 'Employee ID (locked)'}>
              <Input
                required={isOwner}
                disabled={!isOwner}
                value={form.employeeId}
                onChange={(e) => setForm((f) => ({ ...f, employeeId: e.target.value }))}
              />
            </Field>
            {isOwner ? (
              <ManagedSelectField
                label="Department"
                value={form.department || ''}
                options={departmentsCatalog.map((d) => d.name)}
                emptyLabel="Select department..."
                canManage={canEditCatalogs}
                endpoint="/api/org/departments"
                catalogItems={departmentsCatalog}
                placeholder="New department name"
                onChange={(nextDept) => setForm((f) => ({ ...f, department: nextDept, coordinator: '' }))}
                onCatalogChanged={refreshCatalogsOnly}
              />
            ) : (
              <Field label="Department (locked)">
                <Input value={form.department || ''} disabled readOnly />
              </Field>
            )}
            {isOwner ? (
              <ManagedSelectField
                label="Designation"
                value={form.designation || ''}
                options={designationsCatalog.map((d) => d.name)}
                emptyLabel="Select designation..."
                canManage={canEditCatalogs}
                endpoint="/api/org/designations"
                catalogItems={designationsCatalog}
                placeholder="New designation name"
                onChange={(nextDesig) => setForm((f) => ({ ...f, designation: nextDesig }))}
                onCatalogChanged={refreshCatalogsOnly}
              />
            ) : (
              <Field label="Designation (locked)">
                <Input value={data.user.designation || '—'} disabled readOnly />
              </Field>
            )}
            {isOwner ? (
              <ManagedSelectField
                label="Co-Ordinator"
                value={form.coordinator || ''}
                options={coordinatorsCatalog
                  .filter((c) => c.department.trim().toLowerCase() === (form.department || '').trim().toLowerCase())
                  .map((c) => c.name)}
                emptyLabel="Unassigned"
                canManage={Boolean(form.department?.trim())}
                endpoint="/api/org/coordinators"
                catalogItems={coordinatorsCatalog.filter(
                  (c) => c.department.trim().toLowerCase() === (form.department || '').trim().toLowerCase(),
                )}
                extraBody={{ department: form.department || '' }}
                placeholder="New co-ordinator name"
                onChange={(nextCoord) => setForm((f) => ({ ...f, coordinator: nextCoord }))}
                onCatalogChanged={refreshCatalogsOnly}
              />
            ) : (
              <Field label="Co-Ordinator (allocated by HoD / Admin / Master)">
                <Input value={data.user.coordinator || 'Unassigned'} disabled readOnly />
              </Field>
            )}
            <Field label={isOwner ? 'Mobile Number' : 'Mobile Number (locked)'}>
              <Input
                type="tel"
                disabled={!isOwner}
                value={form.mobileNumber || ''}
                onChange={(e) => setForm((f) => ({ ...f, mobileNumber: e.target.value }))}
                placeholder="e.g. 9876543210"
              />
            </Field>
            <Field label={isOwner ? 'Personal Mail ID' : 'Personal Mail ID (locked)'}>
              <Input
                type="email"
                disabled={!isOwner}
                value={form.personalEmail || ''}
                onChange={(e) => setForm((f) => ({ ...f, personalEmail: e.target.value }))}
                placeholder="name@gmail.com"
              />
            </Field>
            <div className="sm:col-span-2 lg:col-span-2">
              <Field label={isOwner ? 'Official Mail ID' : 'Official Mail ID (locked)'}>
                {isOwner ? (
                  <div className="flex items-stretch rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-blue-500/40 focus-within:border-blue-500">
                    <input
                      type="text"
                      value={extractOfficialEmailPrefix(form.officialEmail)}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          officialEmail: e.target.value.trim() ? formatOfficialEmail(e.target.value) : '',
                        }))
                      }
                      placeholder="username"
                      className="flex-1 min-w-0 px-3 py-2 min-h-[42px] sm:min-h-[40px] text-base sm:text-sm bg-transparent outline-none text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                    />
                    <span className="px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-l border-slate-300 dark:border-slate-700 flex items-center whitespace-nowrap">
                      {OFFICIAL_EMAIL_DOMAIN}
                    </span>
                  </div>
                ) : (
                  <Input value={data.user.officialEmail || '—'} disabled readOnly />
                )}
              </Field>
            </div>
          </div>
          {isOwner && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end">
              <Button type="submit" variant="primary" size="sm" disabled={busy} className="w-full sm:w-auto">
                {busy ? 'Saving...' : 'Save Profile Changes'}
              </Button>
            </div>
          )}
        </Panel>

        <Panel className="p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="text-sm font-semibold">Campus Geofence Verification</h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isOwner
                  ? 'Require live GPS inside your campus boundary and automatically mark punch-in, exits, and re-entries while the app is open. Synced across your institution.'
                  : 'Managed by Master or Sub Master. Applied uniformly to automatic entry detection and manual attendance punches.'}
              </p>
            </div>
            {isOwner && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleUseCurrentLocation}
                disabled={locating}
              >
                <LocateFixed className="w-3.5 h-3.5" />
                {locating ? 'Locating...' : 'Use My Current GPS Location'}
              </Button>
            )}
          </div>

          {isOwner ? (
            <div className="space-y-4">
              <label className="flex items-center gap-2.5 cursor-pointer text-xs font-medium text-slate-800 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={Boolean(form.geofenceEnabled)}
                  onChange={(e) => setForm((f) => ({ ...f, geofenceEnabled: e.target.checked }))}
                  className="rounded border-slate-300"
                />
                Enforce live campus GPS verification on morning &amp; evening punches
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <Field label="Campus Name">
                  <Input
                    value={form.campusName}
                    onChange={(e) => setForm((f) => ({ ...f, campusName: e.target.value }))}
                    placeholder="Main Campus"
                  />
                </Field>
                <Field label="Campus Latitude">
                  <Input
                    type="number"
                    step="0.000001"
                    min={-90}
                    max={90}
                    value={form.campusLatitude ?? ''}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        campusLatitude: e.target.value === '' ? null : Number(e.target.value),
                      }))
                    }
                    placeholder="e.g. 13.082680"
                  />
                </Field>
                <Field label="Campus Longitude">
                  <Input
                    type="number"
                    step="0.000001"
                    min={-180}
                    max={180}
                    value={form.campusLongitude ?? ''}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        campusLongitude: e.target.value === '' ? null : Number(e.target.value),
                      }))
                    }
                    placeholder="e.g. 80.270718"
                  />
                </Field>
                <Field label="Allowed Radius (m)">
                  <Input
                    type="number"
                    min={20}
                    max={5000}
                    value={form.geofenceRadiusMeters}
                    onChange={(e) => setNum('geofenceRadiusMeters', e.target.value)}
                  />
                </Field>
                <Field label="Max GPS Accuracy (m)">
                  <Input
                    type="number"
                    min={10}
                    max={1000}
                    value={form.geofenceMaxAccuracyMeters}
                    onChange={(e) => setNum('geofenceMaxAccuracyMeters', e.target.value)}
                  />
                </Field>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                When enabled, teammates outside the allowed radius or using manual edits for today&apos;s punches are blocked by the server. Stand near the center of campus before tapping <span className="font-medium text-slate-700 dark:text-slate-300">Use My Current GPS Location</span>.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Verification Status</div>
                <div className={`font-semibold mt-0.5 flex items-center gap-1.5 ${data.settings.geofenceEnabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}`}>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {data.settings.geofenceEnabled ? 'Enforced' : 'Not Enforced'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Campus Location</div>
                <div className="font-medium mt-0.5">{data.settings.campusName}</div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Allowed Boundary</div>
                <div className="font-mono tabular-nums mt-0.5">
                  {data.settings.geofenceRadiusMeters}m radius (±{data.settings.geofenceMaxAccuracyMeters}m GPS)
                </div>
              </div>
            </div>
          )}
        </Panel>

        <Panel className="p-5 space-y-4">
          <h3 className="text-sm font-semibold">Attendance Timing &amp; Grace Limits</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Field label="Morning Standard Time (default 08:00)">
              <Input type="time" required value={form.morningStandardTime} onChange={(e) => setForm((f) => ({ ...f, morningStandardTime: e.target.value }))} />
            </Field>
            <Field label="Grace Period 1 End (default 08:03)">
              <Input type="time" required value={form.grace1EndTime} onChange={(e) => setForm((f) => ({ ...f, grace1EndTime: e.target.value }))} />
            </Field>
            <Field label="Grace 1 Monthly Limit (default 3)">
              <Input type="number" min={0} max={31} required value={form.grace1MonthlyLimit} onChange={(e) => setNum('grace1MonthlyLimit', e.target.value)} />
            </Field>
            <Field label="Grace Period 2 End (default 08:10)">
              <Input type="time" required value={form.grace2EndTime} onChange={(e) => setForm((f) => ({ ...f, grace2EndTime: e.target.value }))} />
            </Field>
            <Field label="Grace 2 Monthly Limit (default 3)">
              <Input type="number" min={0} max={31} required value={form.grace2MonthlyLimit} onChange={(e) => setNum('grace2MonthlyLimit', e.target.value)} />
            </Field>
            <Field label="Evening Checkout Time (default 15:30)">
              <Input type="time" required value={form.eveningStandardTime} onChange={(e) => setForm((f) => ({ ...f, eveningStandardTime: e.target.value }))} />
            </Field>
          </div>
        </Panel>

        <Panel className="p-5 space-y-4">
          <h3 className="text-sm font-semibold">Leave Entitlements, Cycles &amp; Limits</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Field label="EL Annual Entitlement">
              <Input type="number" step="0.5" min={0} max={60} value={form.elAnnualEntitlement} onChange={(e) => setNum('elAnnualEntitlement', e.target.value)} />
            </Field>
            <Field label="EL Start (Month / Day)">
              <div className="grid grid-cols-2 gap-2">
                <Input type="number" min={1} max={12} value={form.elCycleStartMonth} onChange={(e) => setNum('elCycleStartMonth', e.target.value)} />
                <Input type="number" min={1} max={31} value={form.elCycleStartDay} onChange={(e) => setNum('elCycleStartDay', e.target.value)} />
              </div>
            </Field>
            <Field label="EL End (Month / Day)">
              <div className="grid grid-cols-2 gap-2">
                <Input type="number" min={1} max={12} value={form.elCycleEndMonth} onChange={(e) => setNum('elCycleEndMonth', e.target.value)} />
                <Input type="number" min={1} max={31} value={form.elCycleEndDay} onChange={(e) => setNum('elCycleEndDay', e.target.value)} />
              </div>
            </Field>
            <Field label="Monthly Leave Limit (EL+CL)">
              <Input type="number" step="0.5" min={0} max={31} value={form.monthlyLeaveLimit} onChange={(e) => setNum('monthlyLeaveLimit', e.target.value)} />
            </Field>

            <Field label="CL Annual Entitlement">
              <Input type="number" step="0.5" min={0} max={60} value={form.clAnnualEntitlement} onChange={(e) => setNum('clAnnualEntitlement', e.target.value)} />
            </Field>
            <Field label="CL Start (Month / Day)">
              <div className="grid grid-cols-2 gap-2">
                <Input type="number" min={1} max={12} value={form.clCycleStartMonth} onChange={(e) => setNum('clCycleStartMonth', e.target.value)} />
                <Input type="number" min={1} max={31} value={form.clCycleStartDay} onChange={(e) => setNum('clCycleStartDay', e.target.value)} />
              </div>
            </Field>
            <Field label="CL End (Month / Day)">
              <div className="grid grid-cols-2 gap-2">
                <Input type="number" min={1} max={12} value={form.clCycleEndMonth} onChange={(e) => setNum('clCycleEndMonth', e.target.value)} />
                <Input type="number" min={1} max={31} value={form.clCycleEndDay} onChange={(e) => setNum('clCycleEndDay', e.target.value)} />
              </div>
            </Field>
            <Field label="Comp-Off Expiry (Days)">
              <Input type="number" min={1} max={365} value={form.compOffExpiryDays} onChange={(e) => setNum('compOffExpiryDays', e.target.value)} />
            </Field>
          </div>
        </Panel>

        <Panel className="p-5 space-y-3">
          <h3 className="text-sm font-semibold">Default Weekly Off Rules</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {([
              ['weeklyOffSundays', 'Every Sunday'],
              ['weeklyOffFirstSaturday', '1st Saturday'],
              ['weeklyOffSecondSaturday', '2nd Saturday'],
              ['weeklyOffThirdSaturday', '3rd Saturday'],
              ['weeklyOffFourthSaturday', '4th Saturday'],
              ['weeklyOffFifthSaturday', '5th Saturday'],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={Boolean(form[key])}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.checked }))}
                  className="rounded border-slate-300"
                />
                {label}
              </label>
            ))}
          </div>
        </Panel>

        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={busy} className="w-full sm:w-auto">
            {busy ? 'Saving & Recalculating...' : 'Save Policy Configuration'}
          </Button>
        </div>
      </form>
    </div>
  );
}
