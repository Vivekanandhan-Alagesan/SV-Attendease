import React, { useEffect, useState } from 'react';
import { Copy, Check, Download, Smartphone, WifiOff } from 'lucide-react';
import { Modal, Button } from './ui/Primitives';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export function PWAInstallButton({
  variant = 'compact',
  className = '',
}: {
  variant?: 'compact' | 'menu';
  className?: string;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isInstalled) {
    return null;
  }

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked in restricted contexts
    }
  };

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setGuideOpen(true);
    }
  };

  return (
    <>
      {variant === 'menu' ? (
        <button
          type="button"
          onClick={handleClick}
          className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-left cursor-pointer whitespace-nowrap ${className}`}
        >
          <Download className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400" />
          <span>{isInstallable ? 'Install App' : 'Get Mobile App'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          title={isInstallable ? 'Install SV AttendEase on your device' : 'Install on Android or package as APK'}
          className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${className}`}
        >
          {isInstallable ? (
            <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          ) : (
            <Smartphone className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
          )}
          <span className="hidden sm:inline">{isInstallable ? 'Install App' : 'Mobile App'}</span>
        </button>
      )}

      <Modal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        title={isIOS ? 'Install SV AttendEase on iPhone / iPad' : 'Install SV AttendEase on Android / APK'}
        subtitle="Full-screen standalone app with offline shell and home screen icon"
        maxWidth="max-w-md"
      >
        <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
          {isIOS ? (
            <ol className="list-decimal pl-5 space-y-2 leading-relaxed">
              <li>Open this link in <strong>Safari</strong> on your iPhone or iPad.</li>
              <li>Tap the <strong>Share</strong> icon in the browser toolbar.</li>
              <li>Select <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
            </ol>
          ) : (
            <div className="space-y-4">
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 uppercase tracking-wide mb-1.5">
                  Install Directly on Android
                </h4>
                <ol className="list-decimal pl-5 space-y-1.5 text-xs leading-relaxed">
                  <li>Open the published SV AttendEase link in <strong>Google Chrome</strong> on Android.</li>
                  <li>Tap the <strong>three-dot menu</strong> in the top right corner.</li>
                  <li>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
                </ol>
              </div>
              <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 uppercase tracking-wide mb-1.5">
                  Export a Standalone .apk Package
                </h4>
                <p className="text-xs leading-relaxed">
                  To build a signed standalone Android <code className="font-mono text-[11px]">.apk</code> or <code className="font-mono text-[11px]">.aab</code> package, paste your published app URL into <strong>PWABuilder</strong> (pwabuilder.com) or run Google&apos;s <strong>Bubblewrap CLI</strong> using this app&apos;s manifest and icons.
                </p>
              </div>
            </div>
          )}

          {appUrl && (
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
              <span className="text-xs font-mono truncate flex-1 text-slate-700 dark:text-slate-200">
                {appUrl}
              </span>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}

          <div className="flex justify-end pt-1">
            <Button type="button" variant="primary" size="sm" onClick={() => setGuideOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

export function MobileInstallBanner() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('leavedesk-install-banner-dismissed') === '1';
    } catch {
      return false;
    }
  });
  const [guideOpen, setGuideOpen] = useState(false);

  if (isInstalled || dismissed) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem('leavedesk-install-banner-dismissed', '1');
    } catch {
      // ignore storage errors
    }
  };

  const handleAction = async () => {
    if (isInstallable) {
      await install();
    } else {
      setGuideOpen(true);
    }
  };

  return (
    <>
      <div className="lg:hidden mb-4 flex items-center justify-between gap-3 rounded-xl border border-blue-200/80 dark:border-blue-900/70 bg-blue-50/90 dark:bg-blue-950/40 px-3.5 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/assets/aistudio/SV_AttendEase_Logo_under_1MB_79b42972.webp"
            alt="SV AttendEase"
            className="w-8 h-8 rounded-[22%] object-cover shrink-0 bg-white"
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              Install SV AttendEase App
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
              {isIOS ? 'Add to Home Screen in Safari' : 'Quick full-screen access on your phone'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleAction}
            className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Install
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss install banner"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-blue-100 dark:hover:bg-blue-900/40 cursor-pointer"
          >
            <span aria-hidden="true" className="text-sm leading-none">×</span>
          </button>
        </div>
      </div>

      <Modal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        title={isIOS ? 'Install on iPhone / iPad' : 'Install on Android'}
        subtitle="Add SV AttendEase to your home screen for a native full-screen experience"
        maxWidth="max-w-md"
      >
        <div className="space-y-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          {isIOS ? (
            <ol className="list-decimal pl-5 space-y-2">
              <li>Tap the <strong>Share</strong> icon in Safari&apos;s bottom toolbar.</li>
              <li>Scroll and tap <strong>Add to Home Screen</strong>.</li>
              <li>Tap <strong>Add</strong> to launch SV AttendEase full-screen.</li>
            </ol>
          ) : (
            <ol className="list-decimal pl-5 space-y-2">
              <li>Open this link in <strong>Google Chrome</strong> on your phone.</li>
              <li>Tap the <strong>three-dot menu</strong> in the top-right corner.</li>
              <li>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
            </ol>
          )}
          <div className="flex justify-end">
            <Button type="button" variant="primary" size="sm" onClick={() => setGuideOpen(false)}>
              Got it
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline — Reconnect to mark or sync attendance.</span>
    </div>
  );
}
