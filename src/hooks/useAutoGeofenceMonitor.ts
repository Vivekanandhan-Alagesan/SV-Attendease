import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import type {
  CampusGeofenceConfigDTO,
  DailyPermissionSummaryDTO,
  GeofenceEventDTO,
} from '../shared/types.ts';
import { evaluateGeofenceReading } from '../shared/workflow.ts';
import { getIstDateStr } from '../shared/ist.ts';

export const OFFLINE_GEOFENCE_QUEUE_KEY = 'sv_attendease_offline_geofence_queue_v1';
const AUTO_WATCH_PREF_KEY = 'sv_attendease_auto_geofence_enabled_v1';

export interface QueuedGeofenceEvent {
  clientEventId: string;
  eventType: 'ENTER' | 'EXIT' | 'RE_ENTER';
  timestamp: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  source?: 'AUTO_GPS' | 'MANUAL';
}

export type AutoGeofenceStatus =
  | 'off'
  | 'unconfigured'
  | 'paused'
  | 'watching'
  | 'inside'
  | 'outside'
  | 'low_accuracy'
  | 'error';

export interface AutoGeofenceMonitor {
  autoEnabled: boolean;
  setAutoEnabled: (next: boolean) => void;
  status: AutoGeofenceStatus;
  config: CampusGeofenceConfigDTO | null;
  distanceM: number | null;
  accuracyM: number | null;
  lastCheckedAt: string | null;
  lastAction: string | null;
  lastError: string | null;
  lastValidEventType: string | null;
  checkNow: () => void;
  refreshState: () => Promise<void>;
  syncOfflineQueue: () => Promise<number>;
}

export function loadOfflineGeofenceQueue(): QueuedGeofenceEvent[] {
  try {
    const raw = localStorage.getItem(OFFLINE_GEOFENCE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedGeofenceEvent[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineGeofenceQueue(items: QueuedGeofenceEvent[]) {
  try {
    localStorage.setItem(OFFLINE_GEOFENCE_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

function getLatestValidEventType(events: GeofenceEventDTO[]): string | null {
  const valid = events.filter(
    (e) =>
      e.status !== 'IGNORED_DUPLICATE' &&
      e.status !== 'LOW_ACCURACY' &&
      e.status !== 'OUTSIDE_GEOFENCE',
  );
  return valid.length > 0 ? valid[valid.length - 1].eventType : null;
}

export function useAutoGeofenceMonitor(params: {
  active: boolean;
  settingsGeofence: CampusGeofenceConfigDTO | null | undefined;
  onEventRecorded?: () => void;
  onToast?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}): AutoGeofenceMonitor {
  const { active, settingsGeofence, onEventRecorded, onToast } = params;

  const [autoEnabled, setAutoEnabledState] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTO_WATCH_PREF_KEY);
      if (saved === 'false') return false;
    } catch {
      // ignore storage errors
    }
    return true;
  });

  const setAutoEnabled = useCallback((next: boolean) => {
    setAutoEnabledState(next);
    try {
      localStorage.setItem(AUTO_WATCH_PREF_KEY, next ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  }, []);

  const [config, setConfig] = useState<CampusGeofenceConfigDTO | null>(settingsGeofence ?? null);
  const [status, setStatus] = useState<AutoGeofenceStatus>('off');
  const [distanceM, setDistanceM] = useState<number | null>(null);
  const [accuracyM, setAccuracyM] = useState<number | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [lastAction, setLastAction] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastValidEventType, setLastValidEventType] = useState<string | null>(null);

  const lastValidRef = useRef<string | null>(null);
  const configRef = useRef<CampusGeofenceConfigDTO | null>(settingsGeofence ?? null);
  const stateLoadedDateRef = useRef<string | null>(null);
  const lastPosRef = useRef<GeolocationPosition | null>(null);
  const evaluateRef = useRef<((pos: GeolocationPosition) => void) | null>(null);
  const inFlightRef = useRef(false);
  const lastPostedRef = useRef<{ type: string; at: number } | null>(null);
  const outsideConfirmRef = useRef<{ count: number; firstAt: number } | null>(null);
  const onEventRecordedRef = useRef(onEventRecorded);
  const onToastRef = useRef(onToast);

  useEffect(() => {
    onEventRecordedRef.current = onEventRecorded;
    onToastRef.current = onToast;
  }, [onEventRecorded, onToast]);

  // Keep config synced with latest bootstrap settings
  useEffect(() => {
    if (!settingsGeofence) return;
    setConfig((prev) => ({
      ...prev,
      ...settingsGeofence,
      geofenceHysteresisMeters:
        settingsGeofence.geofenceHysteresisMeters ?? prev?.geofenceHysteresisMeters ?? 25,
    }));
    configRef.current = {
      ...configRef.current,
      ...settingsGeofence,
      geofenceHysteresisMeters:
        settingsGeofence.geofenceHysteresisMeters ?? configRef.current?.geofenceHysteresisMeters ?? 25,
    };
  }, [settingsGeofence]);

  const refreshState = useCallback(async () => {
    if (!active) return;
    const todayIst = getIstDateStr();
    try {
      const res = await apiFetch<{
        config: CampusGeofenceConfigDTO;
        events: GeofenceEventDTO[];
      }>(`/api/geofence/events?date=${encodeURIComponent(todayIst)}`);
      setConfig(res.config);
      configRef.current = res.config;
      const latest = getLatestValidEventType(res.events);
      lastValidRef.current = latest;
      setLastValidEventType(latest);
      stateLoadedDateRef.current = todayIst;
      if (lastPosRef.current && evaluateRef.current) {
        const pendingPos = lastPosRef.current;
        lastPosRef.current = null;
        evaluateRef.current(pendingPos);
      }
    } catch {
      // keep existing state when offline/transient error
    }
  }, [active]);

  const syncOfflineQueue = useCallback(async (): Promise<number> => {
    const q = loadOfflineGeofenceQueue();
    if (q.length === 0 || !navigator.onLine) return 0;
    try {
      const res = await apiFetch<{ syncedCount: number; deduplicatedCount: number }>(
        '/api/geofence/events',
        {
          method: 'POST',
          body: JSON.stringify({ events: q }),
        },
      );
      saveOfflineGeofenceQueue([]);
      if (res.syncedCount > 0) {
        onToastRef.current?.(
          `Synced ${res.syncedCount} offline geofence event(s).`,
          'success',
        );
        await refreshState();
        onEventRecordedRef.current?.();
      }
      return res.syncedCount;
    } catch {
      return 0;
    }
  }, [refreshState]);

  const submitAutoTransition = useCallback(
    async (
      eventType: 'ENTER' | 'EXIT',
      coords: { latitude: number; longitude: number; accuracyM: number },
    ) => {
      const now = Date.now();
      if (inFlightRef.current) return;
      if (
        lastPostedRef.current &&
        lastPostedRef.current.type === eventType &&
        now - lastPostedRef.current.at < 30_000
      ) {
        return;
      }

      const payload: QueuedGeofenceEvent = {
        clientEventId: `auto-${eventType.toLowerCase()}-${now}-${Math.random().toString(36).slice(2, 7)}`,
        eventType,
        timestamp: new Date(now).toISOString(),
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracyM: coords.accuracyM,
        source: 'AUTO_GPS',
      };

      if (!navigator.onLine) {
        const next = [...loadOfflineGeofenceQueue(), payload];
        saveOfflineGeofenceQueue(next);
        lastPostedRef.current = { type: eventType, at: now };
        lastValidRef.current = eventType === 'ENTER' ? 'ENTER' : 'EXIT';
        setLastValidEventType(lastValidRef.current);
        const msg =
          eventType === 'ENTER'
            ? 'Inside campus (offline): auto punch-in queued for sync.'
            : 'Outside campus (offline): exit event queued for sync.';
        setLastAction(msg);
        onToastRef.current?.(msg, 'info');
        return;
      }

      inFlightRef.current = true;
      try {
        const res = await apiFetch<{
          event: GeofenceEventDTO;
          summary: DailyPermissionSummaryDTO;
          deduplicated: boolean;
          autoPunchInApplied?: boolean;
        }>('/api/geofence/events', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        lastPostedRef.current = { type: eventType, at: now };

        if (
          res.event.status !== 'IGNORED_DUPLICATE' &&
          res.event.status !== 'LOW_ACCURACY' &&
          res.event.status !== 'OUTSIDE_GEOFENCE'
        ) {
          lastValidRef.current = res.event.eventType;
          setLastValidEventType(res.event.eventType);

          if (res.event.eventType === 'ENTER') {
            const msg = res.autoPunchInApplied
              ? `Auto punch-in marked at ${res.event.eventTimeIst} IST (${res.event.distanceM ?? 0}m from campus).`
              : `Campus entry verified at ${res.event.eventTimeIst} IST.`;
            setLastAction(msg);
            onToastRef.current?.(msg, 'success');
          } else if (res.event.eventType === 'RE_ENTER') {
            const msg = `Campus re-entry recorded at ${res.event.eventTimeIst} IST.`;
            setLastAction(msg);
            onToastRef.current?.(msg, 'success');
          } else if (res.event.eventType === 'EXIT') {
            const msg = `Campus exit recorded at ${res.event.eventTimeIst} IST (pending return).`;
            setLastAction(msg);
            onToastRef.current?.(msg, 'info');
          }
          onEventRecordedRef.current?.();
        }
      } catch (err) {
        setLastError((err as Error).message);
      } finally {
        inFlightRef.current = false;
      }
    },
    [],
  );

  const evaluatePosition = useCallback(
    (pos: GeolocationPosition) => {
      const cfg = configRef.current;
      const nowIso = new Date().toISOString();
      setLastCheckedAt(nowIso);

      if (
        !cfg?.geofenceEnabled ||
        cfg.campusLatitude === null ||
        cfg.campusLongitude === null ||
        !Number.isFinite(cfg.campusLatitude) ||
        !Number.isFinite(cfg.campusLongitude)
      ) {
        setStatus('unconfigured');
        return;
      }

      const acc = Math.max(0, Math.round(pos.coords.accuracy || 0));
      setAccuracyM(acc);

      const evalRes = evaluateGeofenceReading({
        campusLatitude: cfg.campusLatitude,
        campusLongitude: cfg.campusLongitude,
        radiusMeters: cfg.geofenceRadiusMeters > 0 ? cfg.geofenceRadiusMeters : 200,
        maxAccuracyMeters: cfg.geofenceMaxAccuracyMeters > 0 ? cfg.geofenceMaxAccuracyMeters : 150,
        hysteresisMeters: cfg.geofenceHysteresisMeters ?? 25,
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracyMeters: acc,
      });

      setDistanceM(evalRes.distanceMeters);

      if (!evalRes.isReliable) {
        outsideConfirmRef.current = null;
        setStatus('low_accuracy');
        setLastError(evalRes.reason);
        return;
      }

      setLastError(null);

      // Ensure today's event state was fetched before auto-triggering
      const todayIst = getIstDateStr();
      if (stateLoadedDateRef.current !== todayIst) {
        lastPosRef.current = pos;
        void refreshState();
        return;
      }

      const lastState = lastValidRef.current;

      if (evalRes.insideState === 'INSIDE') {
        outsideConfirmRef.current = null;
        setStatus('inside');
        if (!lastState || lastState === 'EXIT') {
          void submitAutoTransition('ENTER', {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyM: acc,
          });
        }
        return;
      }

      if (evalRes.insideState === 'BUFFER') {
        // Keep stable state inside hysteresis buffer
        setStatus(lastState === 'ENTER' || lastState === 'RE_ENTER' ? 'inside' : 'outside');
        return;
      }

      // OUTSIDE
      setStatus('outside');
      if (lastState === 'ENTER' || lastState === 'RE_ENTER') {
        const now = Date.now();
        if (!outsideConfirmRef.current) {
          outsideConfirmRef.current = { count: 1, firstAt: now };
        } else {
          const elapsed = now - outsideConfirmRef.current.firstAt;
          outsideConfirmRef.current.count += 1;
          if (outsideConfirmRef.current.count >= 2 && elapsed >= 10_000) {
            outsideConfirmRef.current = null;
            void submitAutoTransition('EXIT', {
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracyM: acc,
            });
          }
        }
      } else {
        outsideConfirmRef.current = null;
      }
    },
    [refreshState, submitAutoTransition],
  );

  useEffect(() => {
    evaluateRef.current = evaluatePosition;
  }, [evaluatePosition]);

  const handleGeoError = useCallback((err: GeolocationPositionError) => {
    setStatus('error');
    if (err.code === err.PERMISSION_DENIED) {
      setLastError('Location permission denied. Enable GPS access to auto-mark attendance.');
    } else if (err.code === err.POSITION_UNAVAILABLE) {
      setLastError('Device GPS position unavailable. Ensure location services are turned on.');
    } else {
      setLastError('GPS lookup timed out. Waiting for next signal.');
    }
  }, []);

  const checkNow = useCallback(() => {
    if (!active || !autoEnabled) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('error');
      setLastError('Geolocation is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(evaluatePosition, handleGeoError, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    });
  }, [active, autoEnabled, evaluatePosition, handleGeoError]);

  // Initial load + online queue sync
  useEffect(() => {
    if (!active) return;
    void refreshState();
    void syncOfflineQueue();

    const onOnline = () => {
      void syncOfflineQueue();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [active, refreshState, syncOfflineQueue]);

  // Live watchPosition while app is open and geofence is enabled
  useEffect(() => {
    if (!active) {
      setStatus('off');
      return;
    }

    const configured = Boolean(
      config?.geofenceEnabled &&
        config.campusLatitude !== null &&
        config.campusLongitude !== null &&
        Number.isFinite(config.campusLatitude) &&
        Number.isFinite(config.campusLongitude),
    );

    if (!configured) {
      setStatus('unconfigured');
      setDistanceM(null);
      setLastError(null);
      return;
    }

    if (!autoEnabled) {
      setStatus('paused');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('error');
      setLastError('Geolocation is not supported in this browser.');
      return;
    }

    setStatus('watching');
    setLastError(null);

    const watchId = navigator.geolocation.watchPosition(evaluatePosition, handleGeoError, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 10000,
    });

    // Immediate fresh fix so entering campus with phone locked -> unlocking app triggers right away
    navigator.geolocation.getCurrentPosition(evaluatePosition, handleGeoError, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 5000,
    });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshState();
        void syncOfflineQueue();
        navigator.geolocation.getCurrentPosition(evaluatePosition, handleGeoError, {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 0,
        });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    active,
    autoEnabled,
    config?.geofenceEnabled,
    config?.campusLatitude,
    config?.campusLongitude,
    config?.geofenceRadiusMeters,
    config?.geofenceMaxAccuracyMeters,
    config?.geofenceHysteresisMeters,
    evaluatePosition,
    handleGeoError,
    refreshState,
    syncOfflineQueue,
  ]);

  return {
    autoEnabled,
    setAutoEnabled,
    status,
    config,
    distanceM,
    accuracyM,
    lastCheckedAt,
    lastAction,
    lastError,
    lastValidEventType,
    checkNow,
    refreshState,
    syncOfflineQueue,
  };
}
