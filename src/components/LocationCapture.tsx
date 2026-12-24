import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, MapPin, RefreshCw } from 'lucide-react';
import { calculateDistanceMeters, cn, formatDistanceMeters } from '../lib/utils';
import type { CampusGeofenceConfigDTO, PunchLocationInput } from '../shared/types';

export type LiveLocationState =
  | 'idle'
  | 'acquiring'
  | 'verified'
  | 'recorded'
  | 'outside'
  | 'low_accuracy'
  | 'error';

export function useLiveLocation(
  config: CampusGeofenceConfigDTO | null | undefined,
  active: boolean,
) {
  const [state, setState] = useState<LiveLocationState>('idle');
  const [location, setLocation] = useState<PunchLocationInput | null>(null);
  const [distanceM, setDistanceM] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const geofenceActive = Boolean(
    config?.geofenceEnabled &&
      config.campusLatitude !== null &&
      config.campusLongitude !== null &&
      Number.isFinite(config.campusLatitude) &&
      Number.isFinite(config.campusLongitude),
  );

  const capture = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocation(null);
      setDistanceM(null);
      setState('error');
      setError('Location services are not available in this browser.');
      return;
    }

    setState('acquiring');
    setError(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLoc: PunchLocationInput = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: Math.max(0, Math.round(pos.coords.accuracy || 0)),
        };
        setLocation(nextLoc);

        const hasCampus =
          config &&
          config.campusLatitude !== null &&
          config.campusLongitude !== null &&
          Number.isFinite(config.campusLatitude) &&
          Number.isFinite(config.campusLongitude);

        const dist = hasCampus
          ? calculateDistanceMeters(
              nextLoc.latitude,
              nextLoc.longitude,
              config.campusLatitude!,
              config.campusLongitude!,
            )
          : null;
        setDistanceM(dist);

        if (config?.geofenceEnabled && hasCampus) {
          const maxAcc = config.geofenceMaxAccuracyMeters > 0 ? config.geofenceMaxAccuracyMeters : 150;
          const radius = config.geofenceRadiusMeters > 0 ? config.geofenceRadiusMeters : 200;

          if (nextLoc.accuracy > maxAcc) {
            setState('low_accuracy');
            setError(
              `GPS accuracy is ±${nextLoc.accuracy}m (requires ±${maxAcc}m or better). Move near a window or outdoors and retry.`,
            );
            return;
          }
          if (dist !== null && dist > radius) {
            setState('outside');
            setError(
              `You are ${formatDistanceMeters(dist)} from ${config.campusName} (allowed radius: ${radius}m).`,
            );
            return;
          }
          setState('verified');
          setError(null);
        } else {
          setState('recorded');
          setError(null);
        }
      },
      (geoErr) => {
        setLocation(null);
        setDistanceM(null);
        setState('error');
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setError('Location permission was denied. Allow GPS access in your browser/app settings to punch.');
        } else if (geoErr.code === geoErr.POSITION_UNAVAILABLE) {
          setError('Current GPS position could not be determined. Check that device location is turned on.');
        } else {
          setError('GPS lookup timed out. Tap Retry GPS to acquire a fresh fix.');
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }, [config]);

  useEffect(() => {
    if (active) {
      capture();
    } else {
      setState('idle');
      setError(null);
    }
  }, [active, capture]);

  const canPunch = !geofenceActive || state === 'verified';

  return {
    state,
    location,
    distanceM,
    error,
    geofenceActive,
    canPunch,
    capture,
  };
}

export function LocationStatusCard({
  config,
  gps,
}: {
  config: CampusGeofenceConfigDTO;
  gps: ReturnType<typeof useLiveLocation>;
}) {
  const { state, location, distanceM, error, geofenceActive, capture } = gps;

  const toneClass =
    state === 'verified'
      ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
      : state === 'outside' || state === 'error'
        ? 'border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
        : state === 'low_accuracy'
          ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
          : 'border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300';

  const Icon =
    state === 'acquiring'
      ? Loader2
      : state === 'verified' || state === 'recorded'
        ? CheckCircle2
        : state === 'outside' || state === 'low_accuracy' || state === 'error'
          ? AlertCircle
          : MapPin;

  return (
    <div className={cn('rounded-lg border px-3 py-2.5 text-xs transition-colors', toneClass)}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <Icon className={cn('w-4 h-4 shrink-0 mt-0.5', state === 'acquiring' && 'animate-spin')} />
          <div className="min-w-0 space-y-0.5">
            <div className="font-medium leading-tight">
              {state === 'acquiring' && 'Acquiring live GPS location...'}
              {state === 'verified' && `Inside ${config.campusName}`}
              {state === 'recorded' && 'Live GPS location captured'}
              {state === 'outside' && `Outside ${config.campusName}`}
              {state === 'low_accuracy' && 'GPS signal too weak'}
              {state === 'error' && (geofenceActive ? 'Live GPS required' : 'Location unavailable')}
              {state === 'idle' && 'Preparing GPS check...'}
            </div>
            <div className="text-[11px] opacity-85 font-mono tabular-nums leading-snug">
              {state === 'verified' &&
                `${distanceM !== null ? `${formatDistanceMeters(distanceM)} away` : 'On campus'} · limit ${config.geofenceRadiusMeters}m · ±${location?.accuracy ?? 0}m`}
              {state === 'recorded' &&
                `${distanceM !== null ? `${formatDistanceMeters(distanceM)} from campus · ` : ''}±${location?.accuracy ?? 0}m accuracy (optional check)`}
              {state === 'acquiring' &&
                (geofenceActive
                  ? `Verifying against ${config.campusName} (${config.geofenceRadiusMeters}m radius)`
                  : 'Capturing coordinates for audit record')}
              {(state === 'outside' || state === 'low_accuracy' || state === 'error') && error}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={capture}
          disabled={state === 'acquiring'}
          className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border border-current/25 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50 shrink-0 cursor-pointer"
        >
          <RefreshCw className={cn('w-3 h-3', state === 'acquiring' && 'animate-spin')} />
          Retry GPS
        </button>
      </div>
    </div>
  );
}

export function formatPunchLocationLabel(
  status: string | null | undefined,
  distanceM: number | null | undefined,
): string {
  if (!status) return '—';
  if (status === 'Manual Edit') return 'Manual Edit';
  if (distanceM !== null && distanceM !== undefined && Number.isFinite(distanceM)) {
    return `${status} · ${formatDistanceMeters(distanceM)}`;
  }
  return status;
}

export function getLocationStatusColorClass(status: string | null | undefined): string {
  switch (status) {
    case 'Verified':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Recorded':
      return 'text-slate-600 dark:text-slate-300';
    case 'Manual Edit':
      return 'text-amber-700 dark:text-amber-400';
    default:
      return 'text-slate-400 dark:text-slate-500';
  }
}
