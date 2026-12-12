/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Building2,
  CheckSquare,
  Crown,
  FolderArchive,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Send,
  Shield,
  X,
} from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { CommunicationsCenter } from './components/CommunicationsCenter';
import { CouncilOverview } from './components/CouncilOverview';
import { EmergencyBanner } from './components/EmergencyBanner';
import { HighCouncilCenter } from './components/HighCouncilCenter';
import { LoginScreen } from './components/LoginScreen';
import { TasksAndArchive } from './components/TasksAndArchive';
import { UnitWorkspace } from './components/UnitWorkspace';
import { apiFetch, formatCurrency, setAuthToken } from './lib/api';
import type {
  Council,
  DevelopmentRecord,
  EmergencyBroadcast,
  PortalUser,
  RoleDefinition,
  Unit,
} from './types/portal';

type NavView =
  | { type: 'dashboard' }
  | { type: 'unit'; unitId: number }
  | { type: 'council'; councilId: number }
  | { type: 'notifications' }
  | { type: 'directives' }
  | { type: 'correspondence' }
  | { type: 'tasks' }
  | { type: 'archive' }
  | { type: 'high_council' }
  | { type: 'admin' };

interface DirectoryUser {
  id: number;
  username: string;
  full_name: string;
  role_title: string;
  council_id: number | null;
  unit_id: number | null;
  custom_title: string;
}

interface DashboardPayload {
  unreadNotifications: number;
  activeEmergencies: EmergencyBroadcast[];
  myOpenTasks: number;
  unitMonthlyDevelopments: number;
  unitMonthlySalesCount: number;
  unitMonthlyRevenue: number;
  recentDevelopments: DevelopmentRecord[];
}

export default function App() {
  const [user, setUser] = useState<PortalUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [councils, setCouncils] = useState<Council[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [roles, setRoles] = useState<RoleDefinition[]>([]);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [view, setView] = useState<NavView>({ type: 'dashboard' });
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Change password modal
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwFeedback, setPwFeedback] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  const loadStructureAndDashboard = useCallback(async () => {
    if (!token) return;
    try {
      const [sRes, dRes] = await Promise.all([
        apiFetch<{
          councils: Council[];
          units: Unit[];
          roles: RoleDefinition[];
          directory: DirectoryUser[];
          me: PortalUser;
        }>('/api/structure'),
        apiFetch<DashboardPayload>('/api/dashboard'),
      ]);
      setCouncils(sRes.councils);
      setUnits(sRes.units);
      setRoles(sRes.roles);
      setDirectory(sRes.directory);
      setUser(sRes.me);
      setDashboard(dRes);
    } catch {
      // Session expired or invalid
      setAuthToken(null);
      setToken(null);
      setUser(null);
    }
  }, [token]);

  useEffect(() => {
    if (token) {
      loadStructureAndDashboard();
    }
  }, [token, loadStructureAndDashboard]);

  // WebSocket real-time connection for emergency alerts & notifications
  useEffect(() => {
    if (!token) return;
    let closedByUser = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data || '{}')) as { event?: string };
          if (
            msg.event === 'emergency:created' ||
            msg.event === 'emergency:closed' ||
            msg.event === 'notification:created'
          ) {
            loadStructureAndDashboard();
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (!closedByUser) {
          reconnectTimer = setTimeout(connect, 4000);
        }
      };
    };

    connect();
    return () => {
      closedByUser = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [token, loadStructureAndDashboard]);

  // Immediately close this tab's server session when the tab/browser is closed or refreshed
  useEffect(() => {
    if (!token) return;
    const handlePageHide = () => {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        keepalive: true,
      }).catch(() => {
        // ignore
      });
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [token]);

  const handleAuthenticated = (loggedUser: PortalUser, rawToken: string) => {
    setAuthToken(rawToken);
    setToken(rawToken);
    setUser(loggedUser);
    if (loggedUser.scope === 'unit_head' && loggedUser.unit_id) {
      setView({ type: 'unit', unitId: loggedUser.unit_id });
    } else if (loggedUser.scope === 'council_chair' && loggedUser.council_id) {
      setView({ type: 'council', councilId: loggedUser.council_id });
    } else if (loggedUser.scope === 'high_council') {
      setView({ type: 'high_council' });
    } else {
      setView({ type: 'dashboard' });
    }
    if (loggedUser.must_change_password) {
      setPwModalOpen(true);
    }
  };

  const handleLogout = () => {
    const activeToken = token;
    wsRef.current?.close();
    wsRef.current = null;
    setAuthToken(null);
    setToken(null);
    setUser(null);
    setDashboard(null);
    if (activeToken) {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${activeToken}` },
        keepalive: true,
      }).catch(() => {
        // ignore
      });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwFeedback(null);
    try {
      const res = await apiFetch<{ user: PortalUser }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: currentPw, new_password: newPw }),
      });
      setUser(res.user);
      setCurrentPw('');
      setNewPw('');
      setPwModalOpen(false);
    } catch (err) {
      setPwFeedback(err instanceof Error ? err.message : 'Şifre değiştirilemedi.');
    }
  };

  const visibleCouncils = useMemo(() => {
    if (!user) return [];
    if (user.scope === 'top_executive' || user.scope === 'high_council') return councils;
    if (user.council_id) return councils.filter((c) => c.id === user.council_id);
    return [];
  }, [user, councils]);

  const visibleUnits = useMemo(() => {
    if (!user) return [];
    if (user.scope === 'top_executive' || user.scope === 'high_council') return units;
    if (user.scope === 'council_chair' && user.council_id) {
      return units.filter((u) => u.council_id === user.council_id);
    }
    if (user.unit_id) return units.filter((u) => u.id === user.unit_id);
    return [];
  }, [user, units]);

  const breadcrumb = useMemo(() => {
    if (view.type === 'dashboard') return 'Ana Panel';
    if (view.type === 'unit') {
      const u = units.find((item) => item.id === view.unitId);
      return u ? `${u.council_name} / ${u.name}` : 'Birim Paneli';
    }
    if (view.type === 'council') {
      const c = councils.find((item) => item.id === view.councilId);
      return c ? c.name : 'Kurul Paneli';
    }
    if (view.type === 'notifications') return 'Ortak Bildirimler';
    if (view.type === 'directives') return 'Talimatlar';
    if (view.type === 'correspondence') return 'Kurullar Arası Yazışma';
    if (view.type === 'tasks') return 'Görev Takibi';
    if (view.type === 'archive') return 'Dijital Arşiv';
    if (view.type === 'high_council') return 'Yüksek Konsey Kayıtları';
    if (view.type === 'admin') return 'Yönetici Paneli';
    return 'Portal';
  }, [view, units, councils]);

  if (!user || !token) {
    return <LoginScreen onAuthenticated={handleAuthenticated} />;
  }

  const isFullViewer = user.scope === 'top_executive' || user.scope === 'high_council';
  const myUnit = user.unit_id ? units.find((u) => u.id === user.unit_id) : undefined;

  const navigate = (next: NavView) => {
    setView(next);
    setSidebarOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#09080A] text-[#F3EFE8] flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/70 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[272px] bg-[#0E0C10] border-r border-[#241D25] flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-5 border-b border-[#241D25] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/WhatsApp_Image_2026-12-11_at_8.21.11_PM_81aeca6a.jpeg"
              alt="The Witches Community"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-lg object-cover border border-[#C8A45D]/40 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-serif text-sm font-semibold tracking-wide text-[#F8F3EA] truncate">
                THE WITCHES
              </div>
              <div className="text-[10px] tracking-[0.16em] text-[#C8A45D] truncate">
                COMMUNITY PORTAL
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-[#A89F97]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* User Identity Block */}
        <div className="px-5 py-4 border-b border-[#1E1820] text-xs space-y-1">
          <div className="font-semibold text-[#F8F3EA] truncate">{user.full_name}</div>
          <div className="text-[#E2C483] truncate">{user.custom_title || user.role_title}</div>
          <div className="text-[#8E847C] truncate">
            {user.council_name || 'Üst Yönetim'}
            {user.unit_name ? ` · ${user.unit_name}` : ''}
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5 text-xs">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => navigate({ type: 'dashboard' })}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'dashboard'
                  ? 'bg-[#7C1D30] text-[#F8F3EA]'
                  : 'text-[#BFB5AC] hover:bg-[#17131A] hover:text-[#F3EFE8]'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              <span>Ana Panel</span>
            </button>

            <button
              type="button"
              onClick={() => navigate({ type: 'notifications' })}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'notifications'
                  ? 'bg-[#7C1D30] text-[#F8F3EA]'
                  : 'text-[#BFB5AC] hover:bg-[#17131A] hover:text-[#F3EFE8]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Bell className="w-4 h-4 shrink-0" />
                <span>Ortak Bildirimler</span>
              </span>
              {dashboard && dashboard.unreadNotifications > 0 && (
                <span className="font-mono tabular-nums text-[#E2C483]">
                  {dashboard.unreadNotifications}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate({ type: 'directives' })}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'directives'
                  ? 'bg-[#7C1D30] text-[#F8F3EA]'
                  : 'text-[#BFB5AC] hover:bg-[#17131A] hover:text-[#F3EFE8]'
              }`}
            >
              <Send className="w-4 h-4 shrink-0" />
              <span>Talimatlar</span>
            </button>

            <button
              type="button"
              onClick={() => navigate({ type: 'correspondence' })}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'correspondence'
                  ? 'bg-[#7C1D30] text-[#F8F3EA]'
                  : 'text-[#BFB5AC] hover:bg-[#17131A] hover:text-[#F3EFE8]'
              }`}
            >
              <Mail className="w-4 h-4 shrink-0" />
              <span>Yazışma Sistemi</span>
            </button>

            <button
              type="button"
              onClick={() => navigate({ type: 'tasks' })}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'tasks'
                  ? 'bg-[#7C1D30] text-[#F8F3EA]'
                  : 'text-[#BFB5AC] hover:bg-[#17131A] hover:text-[#F3EFE8]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <CheckSquare className="w-4 h-4 shrink-0" />
                <span>Görev Takibi</span>
              </span>
              {dashboard && dashboard.myOpenTasks > 0 && (
                <span className="font-mono tabular-nums text-[#C8A45D]">
                  {dashboard.myOpenTasks}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate({ type: 'archive' })}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'archive'
                  ? 'bg-[#7C1D30] text-[#F8F3EA]'
                  : 'text-[#BFB5AC] hover:bg-[#17131A] hover:text-[#F3EFE8]'
              }`}
            >
              <FolderArchive className="w-4 h-4 shrink-0" />
              <span>Dijital Arşiv</span>
            </button>
          </div>

          {/* Scoped Unit Workspace */}
          {myUnit && (
            <div className="space-y-1">
              <div className="px-3 text-[11px] font-semibold tracking-wider text-[#8E847C]">
                BİRİM PANELİM
              </div>
              <button
                type="button"
                onClick={() => navigate({ type: 'unit', unitId: myUnit.id })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'unit' && view.unitId === myUnit.id
                    ? 'bg-[#7C1D30] text-[#F8F3EA]'
                    : 'text-[#E2C483] hover:bg-[#17131A]'
                }`}
              >
                <Building2 className="w-4 h-4 shrink-0" />
                <span className="truncate">{myUnit.name}</span>
              </button>
            </div>
          )}

          {/* Councils & Units Hierarchy */}
          {(isFullViewer || user.scope === 'council_chair') && (
            <div className="space-y-2">
              <div className="px-3 text-[11px] font-semibold tracking-wider text-[#8E847C]">
                KURULLAR VE BİRİMLER
              </div>
              {visibleCouncils.map((c) => {
                const cUnits = visibleUnits.filter((u) => u.council_id === c.id);
                return (
                  <div key={c.id} className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => navigate({ type: 'council', councilId: c.id })}
                      className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                        view.type === 'council' && view.councilId === c.id
                          ? 'bg-[#7C1D30] text-[#F8F3EA]'
                          : 'text-[#E2C483] hover:bg-[#17131A]'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate font-medium">{c.name}</span>
                    </button>
                    <div className="pl-5 space-y-0.5">
                      {cUnits.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => navigate({ type: 'unit', unitId: u.id })}
                          className={`w-full px-2.5 py-1.5 rounded-md text-left truncate transition-colors cursor-pointer ${
                            view.type === 'unit' && view.unitId === u.id
                              ? 'bg-[#25161D] text-[#F8F3EA] border border-[#C8A45D]/40'
                              : 'text-[#A89F97] hover:text-[#F3EFE8] hover:bg-[#151118]'
                          }`}
                        >
                          {u.name}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* High Council & Admin */}
          {isFullViewer && (
            <div className="space-y-1 pt-2 border-t border-[#1E1820]">
              <div className="px-3 text-[11px] font-semibold tracking-wider text-[#8E847C]">
                YÜKSEK KONSEY VE YÖNETİM
              </div>
              <button
                type="button"
                onClick={() => navigate({ type: 'high_council' })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'high_council'
                    ? 'bg-[#7C1D30] text-[#F8F3EA]'
                    : 'text-[#E2C483] hover:bg-[#17131A]'
                }`}
              >
                <Crown className="w-4 h-4 shrink-0" />
                <span>Yüksek Konsey Arşivi</span>
              </button>
              <button
                type="button"
                onClick={() => navigate({ type: 'admin' })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'admin'
                    ? 'bg-[#7C1D30] text-[#F8F3EA]'
                    : 'text-[#BFB5AC] hover:bg-[#17131A] hover:text-[#F3EFE8]'
                }`}
              >
                <Shield className="w-4 h-4 shrink-0" />
                <span>Yönetici Paneli</span>
              </button>
            </div>
          )}
        </nav>

        {/* Bottom Actions */}
        <div className="p-3 border-t border-[#241D25] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setPwModalOpen(true)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#141117] text-[#BFB5AC] hover:text-[#F3EFE8] cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Şifre Değiştir</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs rounded-lg border border-rose-500/30 bg-[#1B0E13] text-rose-200 hover:bg-rose-950/60 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Çıkış</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="h-16 px-4 sm:px-8 border-b border-[#241D25] bg-[#0C0A0E] flex items-center justify-between gap-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#2A2229] text-[#F3EFE8]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-xs sm:text-sm font-medium text-[#BFB5AC] truncate">
              {breadcrumb}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate({ type: 'notifications' })}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#2D232A] bg-[#120F14] text-[#E2C483] hover:border-[#C8A45D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Bildirimler ({dashboard?.unreadNotifications ?? 0})</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-8 max-w-[1320px] w-full mx-auto">
          {dashboard && (
            <EmergencyBanner
              emergencies={dashboard.activeEmergencies}
              currentUser={user}
              onUpdated={loadStructureAndDashboard}
            />
          )}

          {view.type === 'dashboard' && (
            <div className="space-y-6">
              <div className="border-b border-[#261F27] pb-5">
                <div className="text-xs text-[#C8A45D] mb-1">
                  {user.custom_title || user.role_title}
                </div>
                <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#F8F3EA]">
                  Hoş Geldiniz, {user.full_name}
                </h1>
                <p className="text-sm text-[#A89F97] mt-1">
                  The Witches Community kurumsal çalışma merkeziniz.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-4">
                  <div className="text-xs text-[#A89F97]">Okunmamış Bildirimler</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-[#E2C483] mt-1">
                    {dashboard?.unreadNotifications ?? 0}
                  </div>
                </div>
                <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-4">
                  <div className="text-xs text-[#A89F97]">Açık Görevlerim</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-[#F8F3EA] mt-1">
                    {dashboard?.myOpenTasks ?? 0}
                  </div>
                </div>
                {user.unit_id ? (
                  <>
                    <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-4">
                      <div className="text-xs text-[#A89F97]">Bu Ay Birim Gelişmeleri</div>
                      <div className="font-mono tabular-nums text-2xl font-semibold text-[#F8F3EA] mt-1">
                        {dashboard?.unitMonthlyDevelopments ?? 0}
                      </div>
                    </div>
                    <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-4">
                      <div className="text-xs text-[#A89F97]">Bu Ay Birim Geliri</div>
                      <div className="font-mono tabular-nums text-2xl font-semibold text-[#E2C483] mt-1">
                        {formatCurrency(dashboard?.unitMonthlyRevenue ?? 0)}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-4">
                      <div className="text-xs text-[#A89F97]">Yetkili Kurullar</div>
                      <div className="font-mono tabular-nums text-2xl font-semibold text-[#F8F3EA] mt-1">
                        {visibleCouncils.length}
                      </div>
                    </div>
                    <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-4">
                      <div className="text-xs text-[#A89F97]">Yetkili Birimler</div>
                      <div className="font-mono tabular-nums text-2xl font-semibold text-[#F8F3EA] mt-1">
                        {visibleUnits.length}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Scoped Quick Access */}
              <div className="space-y-3">
                <h2 className="font-serif text-xl font-semibold text-[#F8F3EA]">
                  Yetki Alanınızdaki Kurul ve Birimler
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {visibleUnits.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => navigate({ type: 'unit', unitId: u.id })}
                      className="text-left border border-[#261F27] bg-[#110F14] hover:border-[#C8A45D]/50 rounded-xl p-5 transition-colors cursor-pointer"
                    >
                      <div className="text-xs text-[#C8A45D] mb-1">{u.council_name}</div>
                      <div className="font-serif text-xl font-semibold text-[#F8F3EA]">{u.name}</div>
                      <p className="text-xs text-[#A89F97] mt-1 line-clamp-2">{u.description}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Recent Developments */}
              {dashboard && dashboard.recentDevelopments.length > 0 && (
                <div className="space-y-3">
                  <h2 className="font-serif text-xl font-semibold text-[#F8F3EA]">
                    Son Faaliyet ve Gelişmeler
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {dashboard.recentDevelopments.map((d) => (
                      <div
                        key={d.id}
                        className="border border-[#261F27] bg-[#110F14] rounded-xl p-4 space-y-1.5"
                      >
                        <div className="text-xs text-[#A89F97]">
                          <span className="text-[#C8A45D]">{d.unit_name}</span> ·{' '}
                          <span className="font-mono">{d.event_date}</span> · {d.author_name}
                        </div>
                        <div className="font-serif text-lg font-semibold text-[#F8F3EA]">
                          {d.title}
                        </div>
                        {d.description && <p className="text-xs text-[#BFB5AC]">{d.description}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {view.type === 'unit' && (() => {
            const targetUnit = units.find((u) => u.id === view.unitId);
            if (!targetUnit) return null;
            return (
              <UnitWorkspace
                unit={targetUnit}
                councils={councils}
                units={units}
                currentUser={user}
                onDataChanged={loadStructureAndDashboard}
              />
            );
          })()}

          {view.type === 'council' && (() => {
            const targetCouncil = councils.find((c) => c.id === view.councilId);
            if (!targetCouncil) return null;
            return (
              <CouncilOverview
                council={targetCouncil}
                councils={councils}
                allUnits={units}
                currentUser={user}
                onDataChanged={loadStructureAndDashboard}
              />
            );
          })()}

          {(view.type === 'notifications' ||
            view.type === 'directives' ||
            view.type === 'correspondence') && (
            <CommunicationsCenter
              initialSection={view.type}
              councils={councils}
              units={units}
              currentUser={user}
              onDataChanged={loadStructureAndDashboard}
            />
          )}

          {(view.type === 'tasks' || view.type === 'archive') && (
            <TasksAndArchive
              mode={view.type}
              councils={councils}
              units={units}
              directory={directory}
              currentUser={user}
              onDataChanged={loadStructureAndDashboard}
            />
          )}

          {view.type === 'high_council' && isFullViewer && <HighCouncilCenter />}

          {view.type === 'admin' && isFullViewer && (
            <AdminPanel
              councils={councils}
              units={units}
              roles={roles}
              currentUser={user}
              onStructureChanged={loadStructureAndDashboard}
            />
          )}
        </main>
      </div>

      {/* Change Password Modal */}
      {pwModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => !user.must_change_password && setPwModalOpen(false)}
        >
          <form
            onSubmit={handleChangePassword}
            onClick={(e) => e.stopPropagation()}
            className="max-w-md w-full bg-[#110F14] border border-[#C8A45D]/40 rounded-xl p-6 space-y-4"
          >
            <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
              {user.must_change_password
                ? 'Güvenlik Gereği Geçici Şifrenizi Güncelleyin'
                : 'Hesap Şifresini Değiştir'}
            </h3>
            <input
              type="password"
              required
              placeholder="Mevcut şifre"
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Yeni şifre (en az 6 karakter)"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
            />
            {pwFeedback && <p className="text-xs text-rose-400">{pwFeedback}</p>}
            <div className="flex justify-end gap-2">
              {!user.must_change_password && (
                <button
                  type="button"
                  onClick={() => setPwModalOpen(false)}
                  className="px-4 py-2 text-xs rounded-lg border border-[#342931] text-[#BFB5AC]"
                >
                  İptal
                </button>
              )}
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#7C1D30] text-[#F8F3EA]"
              >
                Şifreyi Güncelle
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
