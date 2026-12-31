import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  LocateFixed,
  LogIn,
  LogOut,
  Pause,
  Play,
  RefreshCw,
  Settings,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import {
  loadOfflineGeofenceQueue,
  saveOfflineGeofenceQueue,
  type AutoGeofenceMonitor,
  type QueuedGeofenceEvent,
} from '../hooks/useAutoGeofenceMonitor.ts';
import type {
  CampusGeofenceConfigDTO,
  DailyPermissionSummaryDTO,
  GeofenceEventDTO,
} from '../shared/types.ts';
import { canManageGeofence, type UserRole } from '../shared/rbac.ts';
import { formatMinutesAsHoursMinutes, getIstDateStr } from '../shared/ist.ts';
import { Button, Card, SectionHeader } from './ui/Primitives.tsx';

function getMonitorStatusLabel(monitor?: AutoGeofenceMonitor): string {
  if (!monitor) return 'Manual Check Only';
  switch (monitor.status) {
    case 'inside':
      return 'Inside Campus';
    case 'outside':
      return 'Outside Campus';
    case 'watching':
      return 'Watching GPS…';
    case 'low_accuracy':
      return 'Low GPS Accuracy';
    case 'paused':
      return 'Paused by You';
    case 'unconfigured':
      return 'Not Configured';
    case 'error':
      return 'GPS Error';
    default:
      return 'Standby';
  }
}

export function GeofenceTrackerPanel({
  role,
  monitor,
  onChanged,
  onToast,
  onOpenSettings,
}: {
  role: UserRole;
  monitor?: AutoGeofenceMonitor;
  onChanged?: () => void;
  onToast?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onOpenSettings?: () => void;
}) {
  const [date, setDate] = useState(getIstDateStr());
  const [config, setConfig] = useState<CampusGeofenceConfigDTO | null>(null);
  const [summary, setSummary] = useState<DailyPermissionSummaryDTO | null>(null);
  const [events, setEvents] = useState<GeofenceEventDTO[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<QueuedGeofenceEvent[]>(() =>
    loadOfflineGeofenceQueue(),
  );
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string>('Ready');

  const loadData = useCallback(async () => {
    try {
      const res = await apiFetch<{
        config: CampusGeofenceConfigDTO;
        summary: DailyPermissionSummaryDTO;
        events: GeofenceEventDTO[];
      }>(`/api/geofence/events?date=${encodeURIComponent(date)}`);
      setConfig(res.config);
      setSummary(res.summary);
      setEvents(res.events);
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    }
  }, [date, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Reload table whenever live auto-monitor records a transition
  useEffect(() => {
    if (monitor?.lastAction) {
      void loadData();
    }
  }, [monitor?.lastAction, loadData]);

  const syncOfflineQueue = useCallback(async () => {
    const q = loadOfflineGeofenceQueue();
    if (q.length === 0 || !navigator.onLine) return;
    setSyncing(true);
    try {
      const res = await apiFetch<{ syncedCount: number; deduplicatedCount: number }>(
        '/api/geofence/events',
        {
          method: 'POST',
          body: JSON.stringify({ events: q }),
        },
      );
      saveOfflineGeofenceQueue([]);
      setOfflineQueue([]);
      onToast?.(`Synced ${res.syncedCount} queued geofence event(s).`, 'success');
      await loadData();
      await monitor?.refreshState();
      onChanged?.();
    } catch {
      // keep queued for retry
    } finally {
      setSyncing(false);
    }
  }, [loadData, monitor, onChanged, onToast]);

  useEffect(() => {
    const onOnline = () => {
      void syncOfflineQueue();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [syncOfflineQueue]);

  const captureCoords = (): Promise<{
    latitude: number | null;
    longitude: number | null;
    accuracyM: number | null;
  }> =>
    new Promise((resolve) => {
      if (!navigator.geolocation) {
        setGpsStatus('Geolocation API unavailable in this browser.');
        resolve({ latitude: null, longitude: null, accuracyM: null });
        return;
      }
      setGpsStatus('Requesting GPS fix…');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGpsStatus(`GPS acquired (±${Math.round(pos.coords.accuracy)}m accuracy)`);
          resolve({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyM: pos.coords.accuracy,
          });
        },
        (err) => {
          setGpsStatus(`Location unavailable: ${err.message}`);
          resolve({ latitude: null, longitude: null, accuracyM: null });
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
      );
    });

  const recordEvent = async (eventType: 'ENTER' | 'EXIT' | 'RE_ENTER') => {
    setBusy(true);
    try {
      const coords = await captureCoords();
      const clientEventId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const payload: QueuedGeofenceEvent = {
        clientEventId,
        eventType,
        timestamp: new Date().toISOString(),
        source: 'MANUAL',
        ...coords,
      };

      if (!navigator.onLine) {
        const next = [...loadOfflineGeofenceQueue(), payload];
        saveOfflineGeofenceQueue(next);
        setOfflineQueue(next);
        onToast?.('Offline: event queued and will sync automatically when online.', 'info');
        return;
      }

      const res = await apiFetch<{
        event: GeofenceEventDTO;
        summary: DailyPermissionSummaryDTO;
        autoPunchInApplied?: boolean;
      }>('/api/geofence/events', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setSummary(res.summary);
      await loadData();
      await monitor?.refreshState();
      onChanged?.();

      const rejected =
        res.event.status === 'LOW_ACCURACY' || res.event.status === 'OUTSIDE_GEOFENCE';
      onToast?.(
        res.event.status === 'IGNORED_DUPLICATE'
          ? res.event.reason || 'Duplicate event ignored.'
          : res.event.status === 'LOW_ACCURACY'
            ? res.event.reason || 'GPS accuracy too low.'
            : res.event.status === 'OUTSIDE_GEOFENCE'
              ? res.event.reason || 'Outside campus geofence boundary.'
              : res.event.eventType === 'ENTER' && res.autoPunchInApplied
                ? `Campus entry recorded & attendance punched in at ${res.event.eventTimeIst} IST.`
                : `${res.event.eventType.replace('_', ' ')} recorded at ${res.event.eventTimeIst} IST.`,
        rejected ? 'error' : 'success',
      );
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ reconciledUsers: number }>('/api/geofence/reconcile', {
        method: 'POST',
        body: JSON.stringify({ date }),
      });
      onToast?.(`EOD reconciliation completed (${res.reconciledUsers} user(s) finalized).`, 'success');
      await loadData();
      await monitor?.refreshState();
      onChanged?.();
    } catch (err) {
      onToast?.((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const effectiveConfig = config ?? monitor?.config ?? null;
  const isGeofenceConfigured = Boolean(
    effectiveConfig?.geofenceEnabled &&
      effectiveConfig.campusLatitude !== null &&
      effectiveConfig.campusLongitude !== null,
  );

  return (
    <Card className="p-4 sm:p-5 space-y-4">
      <SectionHeader
        title="Campus Geofence & Auto-Attendance"
        description="Automatically marks morning punch-in on campus entry while the app is open, logs pending exits, records re-entries, and supports 11:59 PM IST end-of-day reconciliation."
        actions={
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
        }
      />

      {!isGeofenceConfigured && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong>Automatic geofence attendance is inactive.</strong>{' '}
              {canManageGeofence(role)
                ? 'Enable GPS geofence and set your campus latitude & longitude in Settings to turn on auto punch-in.'
                : 'Your Master or Sub Master needs to set campus coordinates and enable GPS geofencing in Settings.'}
            </span>
          </div>
          {canManageGeofence(role) && onOpenSettings && (
            <Button size="sm" variant="secondary" onClick={onOpenSettings}>
              <Settings className="mr-1.5 h-3.5 w-3.5" /> Configure in Settings
            </Button>
          )}
        </div>
      )}

      {isGeofenceConfigured && monitor && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <span
              className={`inline-flex items-center gap-1.5 font-semibold ${
                monitor.status === 'inside'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : monitor.status === 'outside'
                    ? 'text-slate-700 dark:text-slate-200'
                    : monitor.status === 'low_accuracy' || monitor.status === 'error'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-blue-700 dark:text-blue-400'
              }`}
            >
              <LocateFixed className="h-3.5 w-3.5" />
              Auto-Tracking: {getMonitorStatusLabel(monitor)}
            </span>
            {monitor.distanceM !== null && (
              <span className="text-slate-500 tabular-nums dark:text-slate-400">
                {monitor.distanceM}m from {effectiveConfig?.campusName || 'campus'}
                {monitor.accuracyM !== null ? ` (±${monitor.accuracyM}m)` : ''}
              </span>
            )}
            {monitor.lastError && (
              <span className="text-amber-700 dark:text-amber-400">{monitor.lastError}</span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="sm" variant="outline" onClick={monitor.checkNow} disabled={!monitor.autoEnabled}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Check GPS Now
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => monitor.setAutoEnabled(!monitor.autoEnabled)}
            >
              {monitor.autoEnabled ? (
                <>
                  <Pause className="mr-1.5 h-3.5 w-3.5" /> Pause Auto
                </>
              ) : (
                <>
                  <Play className="mr-1.5 h-3.5 w-3.5" /> Resume Auto
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500">Geofence Status</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
            <LocateFixed className="h-4 w-4 text-blue-600" />
            {isGeofenceConfigured
              ? `Active (${effectiveConfig?.geofenceRadiusMeters}m)`
              : 'Disabled / Unset'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">{gpsStatus}</div>
        </div>

        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500">Permission Used (IST)</div>
          <div className="mt-1 text-sm font-semibold text-slate-800 dark:text-slate-100">
            {formatMinutesAsHoursMinutes(summary?.ordinaryConsumedMinutes ?? 0)} / 2h
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Window: 08:15–15:25</div>
        </div>

        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500">Classification</div>
          <div
            className={`mt-1 text-sm font-semibold ${
              summary?.classification === 'Full-Day Leave'
                ? 'text-rose-600'
                : summary?.classification === 'Half-Day Leave'
                  ? 'text-amber-600'
                  : 'text-emerald-600'
            }`}
          >
            {summary?.classification ?? 'Normal'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {summary?.exitCount ?? 0} exit(s) · {summary?.returnCount ?? 0} return(s)
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500">Open Exit / Offline</div>
          <div className="mt-1 text-sm font-semibold text-slate-800 dark:text-slate-100">
            {summary?.hasPendingExit ? (
              <span className="inline-flex items-center gap-1 text-amber-600">
                <Clock className="h-3.5 w-3.5" /> Pending Return
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-emerald-600">
                <CheckCircle2 className="h-3.5 w-3.5" /> Clear
              </span>
            )}
          </div>
          {offlineQueue.length > 0 && (
            <button
              type="button"
              onClick={syncOfflineQueue}
              disabled={syncing}
              className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 cursor-pointer"
            >
              <WifiOff className="h-3 w-3" /> {offlineQueue.length} queued — Sync now
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => recordEvent('ENTER')}>
          <LogIn className="mr-1.5 h-3.5 w-3.5" /> Record Entry / Punch-In
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => recordEvent('EXIT')}>
          <LogOut className="mr-1.5 h-3.5 w-3.5" /> Record Exit (Pending)
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => recordEvent('RE_ENTER')}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Record Re-Entry
        </Button>
        {(canManageGeofence(role) || role === 'admin' || role === 'hr') && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={handleReconcile}>
            Run 11:59 PM EOD Reconciliation
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
            <tr>
              <th className="px-3 py-2 font-medium">Time (IST)</th>
              <th className="px-3 py-2 font-medium">Event</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Distance / Acc.</th>
              <th className="px-3 py-2 font-medium">Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {events.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-5 text-center text-slate-500">
                  No geofence events recorded for {date}.
                </td>
              </tr>
            ) : (
              events.map((ev) => (
                <tr key={ev.id}>
                  <td className="px-3 py-2 font-medium tabular-nums">{ev.eventTimeIst}</td>
                  <td className="px-3 py-2 font-semibold">{ev.eventType.replace(/_/g, ' ')}</td>
                  <td className="px-3 py-2">{ev.status.replace(/_/g, ' ')}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {ev.distanceM !== null ? `${ev.distanceM}m` : '—'}
                    {ev.accuracyM !== null ? ` (±${Math.round(ev.accuracyM)}m)` : ''}
                  </td>
                  <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                    {ev.reason || '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          <strong>Web/PWA Background Tracking Note:</strong> Automatic entry/exit tracking runs
          live across the app whenever SV AttendEase is open or brought back to the foreground.
          Mobile browsers pause GPS updates when the screen is locked or the app is completely
          closed; always-on background geofencing requires a native Android/iOS foreground location
          service.
        </p>
      </div>
    </Card>
  );
}
