import React, { useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { Button } from './ui/Primitives';
import { PWAInstallButton } from './PWAControls';

export function SignInView({
  onSignIn,
  darkMode,
  onToggleDark,
  authError,
}: {
  onSignIn: () => Promise<void>;
  darkMode: boolean;
  onToggleDark: () => void;
  authError: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const handleClick = async () => {
    setBusy(true);
    try {
      await onSignIn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="flex items-center justify-between gap-8 px-6 lg:px-10 py-4 border-b border-slate-200/80 dark:border-slate-800">
        <div className="flex items-center gap-2.5 shrink-0">
          <img
            src="/assets/aistudio/SV_AttendEase_Logo_under_1MB_79b42972.webp"
            alt="SV AttendEase"
            className="w-8 h-8 rounded-[22%] object-cover shrink-0 bg-white"
          />
          <span className="text-lg font-bold tracking-tight whitespace-nowrap">SV AttendEase</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton variant="compact" />
          <button
            type="button"
            onClick={onToggleDark}
            aria-label="Toggle color theme"
            className="p-2 rounded-lg text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6 lg:p-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 rounded-2xl overflow-hidden bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 items-stretch">
          <div className="p-8 sm:p-12 flex flex-col justify-between gap-10">
            <div className="space-y-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Team Attendance Tracker · Read-Only Monitoring
              </p>
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 leading-tight [text-wrap:balance]">
                Every teammate marks their own attendance. Monitor the team clearly.
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-md">
                Teammates sign in with Google to punch morning and evening attendance, track EL/CL cycles, grace allowances, OD, and Comp-Off. The team monitor views everyone&apos;s live attendance in one dashboard with zero leave-approval interference.
              </p>
            </div>

            <div className="space-y-5">
              <div className="grid grid-cols-3 gap-4 border-t border-b border-slate-100 dark:border-slate-800 py-4 text-xs">
                <div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                    12 / yr
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">EL · Jan–Dec</div>
                </div>
                <div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                    12 / yr
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">CL · Jul–Jun</div>
                </div>
                <div>
                  <div className="font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                    3 + 3
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">8:03 &amp; 8:10 Grace</div>
                </div>
              </div>

              {authError && (
                <p className="text-xs text-rose-600 dark:text-rose-400 leading-relaxed">
                  {authError}
                </p>
              )}

              <Button
                variant="primary"
                size="lg"
                onClick={handleClick}
                disabled={busy}
                className="w-full justify-center"
              >
                {busy ? 'Signing in...' : 'Continue with Google'}
              </Button>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Sign in securely to access your personal attendance ledger, holiday overrides, and historical reports.
              </p>
            </div>
          </div>

          <div className="relative min-h-[280px] lg:min-h-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            {!imgFailed ? (
              <img
                src="/src/assets/images/signin_office_architecture_1797793987320.jpg"
                alt="Architectural corridor with 8:00 AM wall clock and morning daylight"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover lg:h-full"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-slate-200 via-slate-100 to-slate-300 dark:from-slate-800 dark:to-slate-900 flex items-center justify-center p-8 text-center">
                <div>
                  <div className="font-mono text-4xl font-semibold text-slate-700 dark:text-slate-200 tabular-nums">08:00</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">Standard Reporting Time</div>
                </div>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent flex flex-col justify-end p-8">
              <p className="text-xs text-slate-200 font-medium">Morning 8:00 AM · Evening 3:30 PM</p>
              <p className="text-sm text-white/95 mt-1 max-w-xs">
                Every attendance correction recalculates dependent balances, grace counters, and LOP summaries inside a single transaction.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
