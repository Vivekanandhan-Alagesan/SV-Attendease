import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import dayjs from 'dayjs';
import { Toaster, toast } from 'sonner';
import {
  AlertTriangle,
  BarChart3,
  Briefcase,
  Building2,
  CalendarDays,
  CalendarOff,
  ClipboardCheck,
  Clock,
  Contact,
  FileCheck2,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  Timer,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase';
import { cn, formatPayCycleRange } from './lib/utils';
import {
  ROLE_LABELS,
  canManageInstitutions,
  canManageVisibility,
  canViewAuditLogs,
  canViewLeaveApprovalsQueue,
  canViewTeamDashboard,
} from './shared/rbac';
import type {
  AuthStatusPayload,
  BootstrapPayload,
  HolidayDTO,
  NavModule,
  PolicySettingsDTO,
  PunchLocationInput,
} from './shared/types';
import { SignInView } from './components/SignInView';
import { PendingApprovalView } from './components/PendingApprovalView';
import { DashboardView } from './components/DashboardView';
import { DailyAttendanceView, HalfDayView, LateArrivalView } from './components/AttendanceModule';
import { BalancesAndCyclesView, LeavesView } from './components/LeavesModule';
import { CompOffView, OdView } from './components/OdCompOffModule';
import { HolidaysView } from './components/HolidaysModule';
import { HistoryView, ReportsView } from './components/HistoryReportsModule';
import { SettingsView } from './components/SettingsModule';
import { TeamDashboardView } from './components/TeamDashboardView';
import { StaffDirectoryView } from './components/StaffDirectoryView';
import { NotificationsBell } from './components/NotificationsBell';
import { GeofenceTrackerPanel } from './components/GeofenceTrackerPanel';
import { useAutoGeofenceMonitor } from './hooks/useAutoGeofenceMonitor';
import { PermissionModule } from './components/PermissionModule';
import { LeaveApprovalModule } from './components/LeaveApprovalModule';
import { AdminPlatformModule } from './components/AdminPlatformModule';
import { MobileInstallBanner, OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { LocationStatusCard, useLiveLocation } from './components/LocationCapture';
import { Button, ConfirmDialog, Field, Input, Modal, Select, Textarea } from './components/ui/Primitives';

const NAV_ITEMS: Array<{
  id: NavModule;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  teamAccess?: boolean;
  approvalsAccess?: boolean;
  platformAccess?: boolean;
  auditAccess?: boolean;
}> = [
  { id: 'team', label: 'Team Overview', icon: Users, teamAccess: true },
  { id: 'dashboard', label: 'My Dashboard', icon: LayoutDashboard },
  { id: 'directory', label: 'Staff Directory', icon: Contact },
  { id: 'attendance', label: 'Daily Attendance', icon: Clock },
  { id: 'permissions', label: 'Permissions', icon: Timer },
  { id: 'leaves', label: 'Leave Management', icon: CalendarOff },
  { id: 'approvals', label: 'Leave Approvals', icon: ClipboardCheck, approvalsAccess: true },
  { id: 'balances', label: 'Balances & Cycles', icon: Wallet },
  { id: 'late', label: 'Late Arrival', icon: Timer },
  { id: 'halfday', label: 'Half-Day', icon: AlertTriangle },
  { id: 'od', label: 'On Duty (OD)', icon: Briefcase },
  { id: 'compoff', label: 'Comp-Off', icon: FileCheck2 },
  { id: 'holidays', label: 'Holiday Calendar', icon: CalendarDays },
  { id: 'history', label: 'History & Audit', icon: History },
  { id: 'audit', label: 'System Audit Logs', icon: ShieldCheck, auditAccess: true },
  { id: 'institutions', label: 'Institutions & Access', icon: Building2, platformAccess: true },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const MOBILE_PRIMARY_MEMBER: NavModule[] = ['dashboard', 'attendance', 'leaves', 'holidays'];
const MOBILE_PRIMARY_OWNER: NavModule[] = ['team', 'dashboard', 'attendance', 'leaves'];

function getLocalToday(): string {
  return dayjs().format('YYYY-MM-DD');
}

function getLocalNowHHmm(): string {
  return dayjs().format('HH:mm');
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('leavedesk-theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
    } catch {
      // ignore storage errors
    }
    return false;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('leavedesk-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const [fbUser, setFbUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatusPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState<NavModule>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Quick Action Modals from Dashboard
  const [morningModal, setMorningModal] = useState(false);
  const [eveningModal, setEveningModal] = useState(false);
  const [quickTime, setQuickTime] = useState(getLocalNowHHmm);
  const [quickNote, setQuickNote] = useState('');
  const [quickEarlyConfirm, setQuickEarlyConfirm] = useState<{ open: boolean; message: string }>({
    open: false,
    message: '',
  });
  const [quickBusy, setQuickBusy] = useState(false);
  const quickGps = useLiveLocation(data?.settings, morningModal || eveningModal);

  const initialRoutedRef = useRef(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const statusRes = await authFetch('/api/auth/status');
      if (!statusRes.ok) {
        const err = await statusRes.json().catch(() => ({ error: 'Failed to verify account status' }));
        throw new Error(err.error || 'Failed to verify account status');
      }
      const nextStatus = (await statusRes.json()) as AuthStatusPayload;
      setAuthStatus(nextStatus);
      if (nextStatus.approvalStatus !== 'approved') {
        setData(null);
        return;
      }

      const res = await authFetch(`/api/bootstrap?today=${encodeURIComponent(getLocalToday())}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Failed to load data' }));
        throw new Error(err.error || 'Failed to load workspace data');
      }
      const payload = (await res.json()) as BootstrapPayload;
      setData(payload);
      if (!initialRoutedRef.current) {
        setActiveModule(canViewTeamDashboard(payload.user.role) ? 'team' : 'dashboard');
        initialRoutedRef.current = true;
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Unable to load workspace');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      setAuthReady(true);
      if (u) {
        loadWorkspace();
      } else {
        setData(null);
        setAuthStatus(null);
      }
    });
    return () => unsub();
  }, [loadWorkspace]);

  const handleGeofenceToast = useCallback((msg: string, tone?: 'success' | 'error' | 'info') => {
    if (tone === 'error') toast.error(msg);
    else if (tone === 'info') toast.info(msg);
    else toast.success(msg);
  }, []);

  const geofenceMonitor = useAutoGeofenceMonitor({
    active: Boolean(data),
    settingsGeofence: data?.settings ?? null,
    onEventRecorded: () => {
      void loadWorkspace();
    },
    onToast: handleGeofenceToast,
  });

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Sign-in was cancelled or failed.');
    }
  };

  const handleSignOut = async () => {
    await logOut();
    initialRoutedRef.current = false;
    setData(null);
    setAuthStatus(null);
    setActiveModule('dashboard');
  };

  // --- API MUTATION HELPERS ---

  const mutate = async (
    url: string,
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    body: unknown,
    successMsg: string,
  ): Promise<{ ok: boolean; error?: string; code?: string }> => {
    try {
      const res = await authFetch(url, {
        method,
        body: method === 'DELETE' ? undefined : JSON.stringify({ ...(body as Record<string, unknown>), referenceDate: getLocalToday() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.code === 'EARLY_EXIT_CONFIRM_REQUIRED') {
          return { ok: false, error: json.error, code: json.code };
        }
        toast.error(json.error || 'Action could not be completed');
        return { ok: false, error: json.error };
      }
      setData(json as BootstrapPayload);
      toast.success(successMsg);
      return { ok: true };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Network error';
      toast.error(msg);
      return { ok: false, error: msg };
    }
  };

  const handleMarkMorning = async (p: {
    date: string;
    morningTime: string;
    notes: string;
    location?: PunchLocationInput;
  }) => {
    const res = await mutate('/api/attendance/morning', 'POST', p, `Morning attendance saved for ${p.date}.`);
    return res.ok;
  };

  const handleMarkEvening = async (p: {
    date: string;
    eveningTime: string;
    notes: string;
    allowEarlyExit?: boolean;
    location?: PunchLocationInput;
  }) => {
    const res = await mutate(
      '/api/attendance/evening',
      'POST',
      p,
      p.allowEarlyExit ? 'Early exit recorded as Half-Day Absent.' : `Evening attendance saved for ${p.date}.`,
    );
    if (res.code === 'EARLY_EXIT_CONFIRM_REQUIRED') {
      return { ok: false, needsEarlyExitConfirm: true, message: res.error };
    }
    return { ok: res.ok };
  };

  const handleEditAttendance = async (p: { date: string; morningTime: string | null; eveningTime: string | null; notes: string }) => {
    await mutate(`/api/attendance/${encodeURIComponent(p.date)}`, 'PUT', p, `Attendance for ${p.date} updated & balances recalculated.`);
  };

  const handleApplyLeave = async (p: {
    leaveType: 'EL' | 'CL' | 'COMP_OFF';
    durationType: 'FULL' | 'HALF';
    halfDaySession: 'MORNING' | 'AFTERNOON' | null;
    startDate: string;
    endDate: string;
    reason: string;
  }) => {
    const res = await mutate('/api/leaves', 'POST', p, 'Leave application saved and balances updated.');
    return res.ok;
  };

  const handleEditLeave = async (
    id: number,
    p: {
      leaveType: 'EL' | 'CL' | 'COMP_OFF';
      durationType: 'FULL' | 'HALF';
      halfDaySession: 'MORNING' | 'AFTERNOON' | null;
      startDate: string;
      endDate: string;
      reason: string;
    },
  ) => {
    const res = await mutate(`/api/leaves/${id}`, 'PUT', p, 'Leave updated and balances recalculated.');
    return res.ok;
  };

  const handleCancelLeave = async (id: number) => {
    await mutate(`/api/leaves/${id}/cancel`, 'POST', {}, 'Leave cancelled and balances recalculated.');
  };

  const handleCreateOd = async (p: {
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
  }) => {
    const res = await mutate('/api/od', 'POST', p, 'OD application saved.');
    return res.ok;
  };

  const handleUpdateOdStatus = async (id: number, status: 'Pending' | 'Approved' | 'Rejected', approvalReference?: string) => {
    await mutate(`/api/od/${id}`, 'PATCH', { status, approvalReference }, `OD status updated to ${status}.`);
  };

  const handleCreateCompOff = async (p: {
    transactionType: 'EARN' | 'USE';
    workDate: string;
    days: number;
    reason: string;
    status?: 'Pending' | 'Confirmed';
  }) => {
    const res = await mutate('/api/comp-off', 'POST', p, 'Comp-Off transaction saved.');
    return res.ok;
  };

  const handleUpdateCompOffStatus = async (id: number, status: 'Pending' | 'Confirmed' | 'Rejected') => {
    await mutate(`/api/comp-off/${id}`, 'PATCH', { status }, `Comp-Off status updated to ${status}.`);
  };

  const handleSaveHoliday = async (p: Omit<HolidayDTO, 'id' | 'createdAt' | 'updatedAt'> & { id?: number }) => {
    const res = p.id
      ? await mutate(`/api/holidays/${p.id}`, 'PUT', p, 'Holiday updated and calendar refreshed.')
      : await mutate('/api/holidays', 'POST', p, 'Holiday calendar updated.');
    return res.ok;
  };

  const handleDeleteHoliday = async (id: number) => {
    await mutate(`/api/holidays/${id}?today=${encodeURIComponent(getLocalToday())}`, 'DELETE', {}, 'Holiday entry removed and balances recalculated.');
  };

  const handleSaveSettings = async (s: PolicySettingsDTO) => {
    await mutate('/api/settings', 'PUT', s, 'Policy settings saved and ledger recalculated.');
  };

  const handleRecalculate = async () => {
    await mutate('/api/recalculate', 'POST', {}, 'All cycles, balances, and monthly summaries recalculated.');
  };

  const submitQuickMorning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickGps.canPunch) {
      toast.error(quickGps.error || 'Please verify your live campus GPS location before punching.');
      return;
    }
    setQuickBusy(true);
    try {
      const ok = await handleMarkMorning({
        date: getLocalToday(),
        morningTime: quickTime,
        notes: quickNote,
        ...(quickGps.location ? { location: quickGps.location } : {}),
      });
      if (ok) {
        setMorningModal(false);
        setQuickNote('');
      }
    } finally {
      setQuickBusy(false);
    }
  };

  const submitQuickEvening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickGps.canPunch) {
      toast.error(quickGps.error || 'Please verify your live campus GPS location before punching.');
      return;
    }
    setQuickBusy(true);
    try {
      const res = await handleMarkEvening({
        date: getLocalToday(),
        eveningTime: quickTime,
        notes: quickNote,
        allowEarlyExit: false,
        ...(quickGps.location ? { location: quickGps.location } : {}),
      });
      if (res.needsEarlyExitConfirm) {
        setQuickEarlyConfirm({ open: true, message: res.message || '' });
      } else if (res.ok) {
        setEveningModal(false);
        setQuickNote('');
      }
    } finally {
      setQuickBusy(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-3 text-sm text-slate-500">
        <img
          src="/assets/aistudio/SV_AttendEase_Logo_under_1MB_79b42972.webp"
          alt="SV AttendEase"
          className="w-14 h-14 rounded-[22%] object-cover bg-white shadow-sm"
        />
        <span>Loading SV AttendEase...</span>
      </div>
    );
  }

  if (!fbUser) {
    return (
      <>
        <Toaster position="top-right" richColors />
        <OfflineIndicator />
        <SignInView
          onSignIn={handleSignIn}
          darkMode={darkMode}
          onToggleDark={() => setDarkMode((d) => !d)}
          authError={authError}
        />
      </>
    );
  }

  if (authStatus && authStatus.approvalStatus !== 'approved') {
    return (
      <>
        <Toaster position="top-right" richColors />
        <OfflineIndicator />
        <PendingApprovalView
          status={authStatus}
          onStatusUpdated={setAuthStatus}
          onRefresh={loadWorkspace}
          onSignOut={handleSignOut}
        />
      </>
    );
  }

  const hasTeamAccess = data ? canViewTeamDashboard(data.user.role) : false;
  const hasApprovalsAccess = data ? canViewLeaveApprovalsQueue(data.user.role) : false;
  const hasPlatformAccess = data
    ? canManageInstitutions(data.user.role) || canManageVisibility(data.user.role)
    : false;
  const hasAuditAccess = data ? canViewAuditLogs(data.user.role) : false;
  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (item.teamAccess && !hasTeamAccess) return false;
    if (item.approvalsAccess && !hasApprovalsAccess) return false;
    if (item.platformAccess && !hasPlatformAccess) return false;
    if (item.auditAccess && !hasAuditAccess) return false;
    return true;
  });
  const mobilePrimary = hasTeamAccess ? MOBILE_PRIMARY_OWNER : MOBILE_PRIMARY_MEMBER;
  const activeNav = visibleNavItems.find((i) => i.id === activeModule) || visibleNavItems[0];

  const openSmartQuickPunch = () => {
    setQuickTime(getLocalNowHHmm());
    setQuickNote('');
    const todayRec = data?.attendance.find((a) => a.date === getLocalToday());
    if (todayRec?.morningTime && !todayRec?.eveningTime) {
      setEveningModal(true);
    } else {
      setMorningModal(true);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      <Toaster position="top-right" richColors />
      <OfflineIndicator />

      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 h-screen">
        <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
          <img
            src="/assets/aistudio/SV_AttendEase_Logo_under_1MB_79b42972.webp"
            alt="SV AttendEase"
            className="w-8 h-8 rounded-[22%] object-cover shrink-0 bg-white"
          />
          <span className="text-base font-bold tracking-tight whitespace-nowrap truncate">SV AttendEase</span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveModule(item.id)}
                className={cn(
                  'w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer whitespace-nowrap',
                  active
                    ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100',
                )}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {fbUser.photoURL ? (
              <img
                src={fbUser.photoURL}
                alt={fbUser.displayName || 'Employee'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-xs font-semibold shrink-0">
                {(fbUser.displayName || fbUser.email || 'E')[0].toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium truncate">{data?.settings.employeeName || fbUser.displayName || 'Employee'}</div>
              <div className="text-[11px] text-slate-500 truncate">
                {data?.settings.employeeId || fbUser.email}
                {' · '}
                {data ? ROLE_LABELS[data.user.role] : 'Employee'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[84vw] bg-white dark:bg-slate-900 h-full flex flex-col border-r border-slate-200 dark:border-slate-800 z-10 pt-safe pb-safe">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/assets/aistudio/SV_AttendEase_Logo_under_1MB_79b42972.webp"
                  alt="SV AttendEase"
                  className="w-8 h-8 rounded-[22%] object-cover shrink-0 bg-white"
                />
                <span className="text-base font-bold tracking-tight truncate">SV AttendEase</span>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1.5 rounded-lg cursor-pointer" aria-label="Close navigation">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
              {fbUser.photoURL ? (
                <img
                  src={fbUser.photoURL}
                  alt={fbUser.displayName || 'Teammate'}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-xs font-semibold shrink-0">
                  {(fbUser.displayName || fbUser.email || 'E')[0].toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold truncate">{data?.settings.employeeName || fbUser.displayName || 'Employee'}</div>
                <div className="text-[11px] text-slate-500 truncate">
                  {data?.settings.employeeId || fbUser.email}
                  {' · '}
                  {data ? ROLE_LABELS[data.user.role] : 'Employee'}
                </div>
                {data && (
                  <div className="text-[10px] text-slate-400 truncate mt-0.5">
                    Cycle: {formatPayCycleRange(data.currentMonthKey)}
                  </div>
                )}
              </div>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveModule(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={cn(
                      'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-left cursor-pointer',
                      active
                        ? 'bg-slate-900 text-white dark:bg-blue-600'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800',
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <PWAInstallButton variant="menu" />
              <button type="button" onClick={handleSignOut} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-rose-600 cursor-pointer">
                <LogOut className="w-4 h-4" /> Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 pt-safe min-h-14 px-4 sm:px-6 lg:px-8 border-b border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">Workspace</span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">{activeNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <NotificationsBell initialUnread={data?.unreadNotificationCount ?? 0} />
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={loadWorkspace}
              aria-label="Refresh workspace"
              className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <Button
              variant="primary"
              size="sm"
              className="whitespace-nowrap"
              onClick={openSmartQuickPunch}
            >
              <Clock className="w-3.5 h-3.5 sm:hidden" />
              <span className="hidden sm:inline">Quick Punch</span>
              <span className="sm:hidden">Punch</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-mobile-nav lg:pb-10 max-w-[1400px] w-full mx-auto">
          <MobileInstallBanner />
          {loadError && (
            <div className="mb-6 p-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 flex items-center justify-between gap-4 text-sm text-rose-800 dark:text-rose-200">
              <span>{loadError}</span>
              <Button variant="secondary" size="sm" onClick={loadWorkspace}>Retry</Button>
            </div>
          )}

          {!data && loading && (
            <div className="space-y-4">
              <div className="h-36 rounded-xl bg-slate-200/60 dark:bg-slate-800/60 animate-pulse" />
              <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-24 rounded-xl bg-slate-200/60 dark:bg-slate-800/60 animate-pulse" />
                ))}
              </div>
            </div>
          )}

          {data && (
            <>
              {activeModule === 'team' && hasTeamAccess && (
                <TeamDashboardView
                  currentDate={data.currentDate}
                  institutionName={data.settings.institutionName}
                  viewerRole={data.user.role}
                  viewerDepartment={data.user.department}
                  onWorkspaceRefresh={loadWorkspace}
                />
              )}
              {activeModule === 'dashboard' && (
                <DashboardView
                  data={data}
                  onNavigate={setActiveModule}
                  onQuickMorning={() => {
                    setQuickTime(getLocalNowHHmm());
                    setQuickNote('');
                    setMorningModal(true);
                  }}
                  onQuickEvening={() => {
                    setQuickTime(getLocalNowHHmm());
                    setQuickNote('');
                    setEveningModal(true);
                  }}
                  onOpenApplyLeave={() => setActiveModule('leaves')}
                  onOpenApplyOd={() => setActiveModule('od')}
                  onOpenMarkHoliday={() => setActiveModule('holidays')}
                  onEditAttendance={handleEditAttendance}
                  onSaveHoliday={async (p) => { await handleSaveHoliday(p); }}
                />
              )}
              {activeModule === 'directory' && <StaffDirectoryView />}
              {activeModule === 'attendance' && (
                <div className="space-y-6">
                  <DailyAttendanceView
                    data={data}
                    onMarkMorning={handleMarkMorning}
                    onMarkEvening={handleMarkEvening}
                    onEditAttendance={handleEditAttendance}
                  />
                  <GeofenceTrackerPanel
                    role={data.user.role}
                    monitor={geofenceMonitor}
                    onChanged={loadWorkspace}
                    onOpenSettings={() => setActiveModule('settings')}
                    onToast={handleGeofenceToast}
                  />
                </div>
              )}
              {activeModule === 'permissions' && (
                <PermissionModule
                  role={data.user.role}
                  onToast={(msg, tone) =>
                    tone === 'error' ? toast.error(msg) : toast.success(msg)
                  }
                />
              )}
              {activeModule === 'leaves' && (
                <LeavesView
                  data={data}
                  onApplyLeave={handleApplyLeave}
                  onEditLeave={handleEditLeave}
                  onCancelLeave={handleCancelLeave}
                />
              )}
              {activeModule === 'approvals' && hasApprovalsAccess && (
                <LeaveApprovalModule
                  role={data.user.role}
                  onChanged={loadWorkspace}
                  onToast={(msg, tone) =>
                    tone === 'error' ? toast.error(msg) : toast.success(msg)
                  }
                />
              )}
              {activeModule === 'institutions' && hasPlatformAccess && (
                <AdminPlatformModule
                  mode="institutions"
                  role={data.user.role}
                  onToast={(msg, tone) =>
                    tone === 'error' ? toast.error(msg) : toast.success(msg)
                  }
                />
              )}
              {activeModule === 'audit' && hasAuditAccess && (
                <AdminPlatformModule
                  mode="audit"
                  role={data.user.role}
                  onToast={(msg, tone) =>
                    tone === 'error' ? toast.error(msg) : toast.success(msg)
                  }
                />
              )}
              {activeModule === 'balances' && <BalancesAndCyclesView data={data} />}
              {activeModule === 'late' && <LateArrivalView data={data} />}
              {activeModule === 'halfday' && <HalfDayView data={data} />}
              {activeModule === 'od' && (
                <OdView
                  data={data}
                  onCreateOd={handleCreateOd}
                  onUpdateOdStatus={handleUpdateOdStatus}
                />
              )}
              {activeModule === 'compoff' && (
                <CompOffView
                  data={data}
                  onCreateCompOff={handleCreateCompOff}
                  onUpdateCompOffStatus={handleUpdateCompOffStatus}
                />
              )}
              {activeModule === 'holidays' && (
                <HolidaysView
                  data={data}
                  onSaveHoliday={handleSaveHoliday}
                  onDeleteHoliday={handleDeleteHoliday}
                  onEditAttendance={handleEditAttendance}
                />
              )}
              {activeModule === 'history' && <HistoryView data={data} />}
              {activeModule === 'reports' && <ReportsView data={data} />}
              {activeModule === 'settings' && (
                <SettingsView
                  data={data}
                  onSaveSettings={handleSaveSettings}
                  onRecalculate={handleRecalculate}
                  onCatalogChanged={loadWorkspace}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 pb-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 grid grid-cols-5">
        {mobilePrimary.map((id) => {
          const item = NAV_ITEMS.find((n) => n.id === id)!;
          const Icon = item.icon;
          const active = activeModule === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveModule(id)}
              className={cn(
                'relative min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer transition-colors',
                active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400',
              )}
            >
              {active && <span className="absolute top-0 left-4 right-4 h-0.5 rounded-full bg-blue-600 dark:bg-blue-400" />}
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-[68px]">{item.label.split(' ')[0]}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400 cursor-pointer"
        >
          <Menu className="w-4 h-4" />
          <span>More</span>
        </button>
      </nav>

      {/* Quick Morning Attendance Modal */}
      <Modal
        open={morningModal}
        onClose={() => setMorningModal(false)}
        title="Mark Morning Attendance"
        subtitle={`Date: ${getLocalToday()} · Standard: ${data?.settings.morningStandardTime || '08:00'} · Grace: ${data?.settings.grace1EndTime || '08:03'} / ${data?.settings.grace2EndTime || '08:10'}`}
        maxWidth="max-w-md"
      >
        <form onSubmit={submitQuickMorning} className="space-y-4">
          {data && <LocationStatusCard config={data.settings} gps={quickGps} />}
          <Field label="Arrival Time (24h)">
            <Input type="time" required value={quickTime} onChange={(e) => setQuickTime(e.target.value)} />
          </Field>
          <Field label="Notes (optional)">
            <Textarea rows={2} value={quickNote} onChange={(e) => setQuickNote(e.target.value)} placeholder="Optional remarks..." />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setMorningModal(false)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" disabled={quickBusy || !quickGps.canPunch}>
              {quickBusy ? 'Saving...' : 'Mark Morning'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Quick Evening Attendance Modal */}
      <Modal
        open={eveningModal}
        onClose={() => setEveningModal(false)}
        title="Mark Evening Attendance"
        subtitle={`Date: ${getLocalToday()} · Normal checkout opens at ${data?.settings.eveningStandardTime || '15:30'}`}
        maxWidth="max-w-md"
      >
        <form onSubmit={submitQuickEvening} className="space-y-4">
          {data && <LocationStatusCard config={data.settings} gps={quickGps} />}
          <Field label="Departure Time (24h)">
            <Input type="time" required value={quickTime} onChange={(e) => setQuickTime(e.target.value)} />
          </Field>
          <Field label="Notes (optional)">
            <Textarea rows={2} value={quickNote} onChange={(e) => setQuickNote(e.target.value)} placeholder="Optional remarks..." />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setEveningModal(false)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" disabled={quickBusy || !quickGps.canPunch}>
              {quickBusy ? 'Saving...' : 'Mark Evening'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={quickEarlyConfirm.open}
        title="Early Checkout Confirmation"
        message={quickEarlyConfirm.message}
        confirmLabel="Record Half-Day Absent"
        danger
        loading={quickBusy}
        onCancel={() => setQuickEarlyConfirm({ open: false, message: '' })}
        onConfirm={async () => {
          setQuickBusy(true);
          try {
            const res = await handleMarkEvening({
              date: getLocalToday(),
              eveningTime: quickTime,
              notes: quickNote,
              allowEarlyExit: true,
              ...(quickGps.location ? { location: quickGps.location } : {}),
            });
            if (res.ok) {
              setQuickEarlyConfirm({ open: false, message: '' });
              setEveningModal(false);
              setQuickNote('');
            }
          } finally {
            setQuickBusy(false);
          }
        }}
      />
    </div>
  );
}
