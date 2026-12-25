/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  Activity,
  Award,
  Bell,
  BookOpen,
  Building2,
  CheckSquare,
  Crown,
  FileCheck2,
  FolderArchive,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  MapPin,
  Menu,
  PhoneCall,
  Send,
  Shield,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { AssistantView } from './components/AssistantView';
import { CommunicationsCenter } from './components/CommunicationsCenter';
import { CouncilOverview } from './components/CouncilOverview';
import { EmergencyBanner } from './components/EmergencyBanner';
import { ExamResultsView } from './components/ExamResultsView';
import { HighCouncilCenter } from './components/HighCouncilCenter';
import HighCouncilRoomView from './components/HighCouncilRoomView';
import { LoginScreen } from './components/LoginScreen';
import { ManagementRosterView } from './components/ManagementRosterView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OrganizationsView } from './components/OrganizationsView';
import { PersonalNotesView } from './components/PersonalNotesView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SystemMovementsView } from './components/SystemMovementsView';
import { TaskPoolView } from './components/TaskPoolView';
import { TaskResponsesView } from './components/TaskResponsesView';
import { TasksAndArchive } from './components/TasksAndArchive';
import { UnitWorkspace } from './components/UnitWorkspace';
import { auth, PortalErrorBoundary } from './lib/firebase';
import { checkMyHighCouncilMembership } from './lib/highCouncilClient';
import {
  canUserManageTaskPool,
  checkAndSendOverdueSaleReminders,
  type DashboardPayload,
  fetchDashboard,
  fetchStructure,
  formatCurrency,
  hasUnitAuditPermission,
  isFullViewerUser,
  isHighAdminUser,
  isProvinceLeaderUser,
  isRestrictedUnitMember,
  resolveSignedInSession,
  signOutPortal,
  subscribeEmergencies,
  subscribeMyNotifications,
} from './lib/portalStore';
import type {
  Council,
  DirectoryUser,
  PortalUser,
  RoleDefinition,
  Unit,
} from './types/portal';

type NavView =
  | { type: 'dashboard' }
  | { type: 'unit'; unitId: string }
  | { type: 'council'; councilId: string }
  | { type: 'notifications' }
  | { type: 'directives' }
  | { type: 'correspondence' }
  | { type: 'tasks' }
  | { type: 'task_responses' }
  | { type: 'task_pool' }
  | { type: 'archive' }
  | { type: 'high_council' }
  | { type: 'high_council_room' }
  | { type: 'system_movements' }
  | { type: 'management_roster' }
  | { type: 'exam_results' }
  | { type: 'organizations' }
  | { type: 'personal_notes'; inspectUid?: string }
  | { type: 'assistant' }
  | { type: 'admin' };

function PortalShell() {
  const [user, setUser] = useState<PortalUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [bootstrapFbUser, setBootstrapFbUser] = useState<FirebaseUser | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [councils, setCouncils] = useState<Council[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [roles, setRoles] = useState<RoleDefinition[]>([]);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [view, setView] = useState<NavView>({ type: 'dashboard' });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isInvitedHcMember, setIsInvitedHcMember] = useState(false);

  const initializedViewUidRef = useRef<string | null>(null);
  const overdueCheckUidRef = useRef<string | null>(null);

  const applyInitialViewForUser = useCallback((loggedUser: PortalUser) => {
    if (initializedViewUidRef.current === loggedUser.uid) return;
    initializedViewUidRef.current = loggedUser.uid;
    if (isRestrictedUnitMember(loggedUser)) {
      setView({ type: 'tasks' });
    } else if (loggedUser.scope === 'unit_head' && loggedUser.unit_id) {
      setView({ type: 'unit', unitId: loggedUser.unit_id });
    } else if (loggedUser.scope === 'council_chair' && loggedUser.council_id) {
      setView({ type: 'council', councilId: loggedUser.council_id });
    } else if (loggedUser.scope === 'high_council') {
      setView({ type: 'high_council' });
    } else {
      setView({ type: 'dashboard' });
    }
  }, []);

  const loadStructureAndDashboard = useCallback(
    async (targetUser?: PortalUser | null) => {
      const activeUser = targetUser ?? user;
      if (!activeUser) return;
      try {
        const [sRes, dRes] = await Promise.all([
          fetchStructure(),
          fetchDashboard(activeUser),
        ]);
        setCouncils(sRes.councils);
        setUnits(sRes.units);
        setRoles(sRes.roles);
        setDirectory(sRes.directory);
        setDashboard(dRes);
      } catch (err) {
        console.error('Portal verileri yüklenemedi:', err);
      }
    },
    [user]
  );

  // Firebase Auth persistent session listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        initializedViewUidRef.current = null;
        setUser(null);
        setBootstrapFbUser(null);
        setDashboard(null);
        setCheckingAuth(false);
        return;
      }

      setCheckingAuth(true);
      try {
        const res = await resolveSignedInSession(fbUser);
        if (res.status === 'authenticated') {
          setBootstrapFbUser(null);
          setAuthNotice(null);
          setUser(res.user);
          applyInitialViewForUser(res.user);
        } else if (res.status === 'needs_bootstrap') {
          setUser(null);
          setBootstrapFbUser(res.fbUser);
          setAuthNotice(null);
        } else if (res.status === 'uninvited') {
          setUser(null);
          setBootstrapFbUser(null);
          setAuthNotice(
            `"${res.email}" Google hesabı yetkili listesinde tanımlı değil. Yönetici Panelinden davet edilmelidir.`
          );
        } else if (res.status === 'disabled') {
          setUser(null);
          setBootstrapFbUser(null);
          setAuthNotice(res.reason);
        }
      } catch (err) {
        setUser(null);
        setBootstrapFbUser(null);
        setAuthNotice(
          err instanceof Error ? err.message : 'Google oturum doğrulaması tamamlanamadı.'
        );
      } finally {
        setCheckingAuth(false);
      }
    });
    return () => unsub();
  }, [applyInitialViewForUser]);

  // Load portal data when authenticated user changes
  useEffect(() => {
    if (user) {
      loadStructureAndDashboard(user);
      if (overdueCheckUidRef.current !== user.uid) {
        overdueCheckUidRef.current = user.uid;
        void checkAndSendOverdueSaleReminders(user).then((sent) => {
          if (sent > 0) void loadStructureAndDashboard(user);
        });
      }
    }
  }, [user, loadStructureAndDashboard]);

  // Firestore real-time listeners for emergency alerts & notifications
  useEffect(() => {
    if (!user) return;
    const unsubEmerg = subscribeEmergencies(user, () => {
      void loadStructureAndDashboard(user);
    });
    const unsubNotifs = subscribeMyNotifications(user, () => {
      void loadStructureAndDashboard(user);
    });
    return () => {
      unsubEmerg();
      unsubNotifs();
    };
  }, [user, loadStructureAndDashboard]);

  const handleAuthenticated = (loggedUser: PortalUser) => {
    setBootstrapFbUser(null);
    setAuthNotice(null);
    setUser(loggedUser);
    applyInitialViewForUser(loggedUser);
  };

  useEffect(() => {
    if (!user) {
      setIsInvitedHcMember(false);
      return;
    }
    if (isFullViewerUser(user)) {
      setIsInvitedHcMember(true);
      return;
    }
    let cancelled = false;
    void checkMyHighCouncilMembership(user).then((allowed) => {
      if (!cancelled) setIsInvitedHcMember(allowed);
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleLogout = async () => {
    const active = user;
    initializedViewUidRef.current = null;
    overdueCheckUidRef.current = null;
    setUser(null);
    setBootstrapFbUser(null);
    setDashboard(null);
    setIsInvitedHcMember(false);
    await signOutPortal(active);
  };

  const visibleCouncils = useMemo(() => {
    if (!user) return [];
    if (isFullViewerUser(user)) return councils;
    if (isRestrictedUnitMember(user) && !hasUnitAuditPermission(user)) return [];
    if (user.council_id) return councils.filter((c) => c.id === user.council_id);
    return [];
  }, [user, councils]);

  const visibleUnits = useMemo(() => {
    if (!user) return [];
    if (isFullViewerUser(user)) return units;
    if (isRestrictedUnitMember(user) && !hasUnitAuditPermission(user)) return [];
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
    if (view.type === 'task_responses') return 'Görev Cevapları';
    if (view.type === 'task_pool') return 'Görev Havuzu';
    if (view.type === 'archive') return 'Dijital Arşiv';
    if (view.type === 'high_council') return 'Yüksek Konsey Arşivi';
    if (view.type === 'high_council_room') return 'Yüksek Konsey Odası';
    if (view.type === 'system_movements') return 'Sistem Hareketleri';
    if (view.type === 'management_roster') return 'Yönetim Kadrosu';
    if (view.type === 'exam_results') return 'Sınav Sonuçları';
    if (view.type === 'organizations') return 'Teşkilatlar';
    if (view.type === 'personal_notes') return 'Notlarım';
    if (view.type === 'assistant') return 'Asistan';
    if (view.type === 'admin') return 'Yönetici Paneli';
    return 'Portal';
  }, [view, units, councils]);

  if (!user) {
    return (
      <LoginScreen
        onAuthenticated={handleAuthenticated}
        bootstrapFbUser={bootstrapFbUser}
        onBootstrapComplete={handleAuthenticated}
        authNotice={authNotice}
        checkingAuth={checkingAuth}
      />
    );
  }

  const isTopExecutive = user.scope === 'top_executive';
  const isFullViewer = isFullViewerUser(user);
  const canViewExams = isHighAdminUser(user);
  const isUnitMemberRole = isRestrictedUnitMember(user);
  const canAccessOrganizations = !isUnitMemberRole || isProvinceLeaderUser(user);
  const canManageTaskPool = canUserManageTaskPool(user);
  const canViewMyUnitAudit = hasUnitAuditPermission(user);
  const myUnit = user.unit_id ? units.find((u) => u.id === user.unit_id) : undefined;

  const navigate = (next: NavView) => {
    setView(next);
    setSidebarOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#680571] text-white flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/70 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[272px] bg-[#46034D] border-r border-[#C4C9D4]/25 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-5 border-b border-[#C4C9D4]/20 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/WhatsApp_Image_2026-12-11_at_8.21.11_PM_81aeca6a.jpeg"
              alt="The Witches Community"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-lg object-cover border border-[#C4C9D4]/50 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-serif text-sm font-semibold tracking-wide text-white truncate">
                THE WITCHES
              </div>
              <div className="text-[10px] tracking-[0.16em] text-[#D1D5DB] truncate">
                COMMUNITY PORTAL
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-[#D1D5DB] hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* User Identity Block */}
        <div className="px-5 py-4 border-b border-[#C4C9D4]/20 text-xs space-y-1">
          <div className="font-semibold text-white truncate">{user.full_name}</div>
          <div className="text-[#E5E7EB] truncate">{user.custom_title || user.role_title}</div>
          <div className="text-[#D1D5DB] truncate">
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
                  ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                  : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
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
                  ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                  : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Bell className="w-4 h-4 shrink-0" />
                <span>Ortak Bildirimler</span>
              </span>
              {dashboard && dashboard.unreadNotifications > 0 && (
                <span className="font-mono tabular-nums font-semibold">
                  {dashboard.unreadNotifications}
                </span>
              )}
            </button>

            {!isUnitMemberRole && (
              <>
                <button
                  type="button"
                  onClick={() => navigate({ type: 'directives' })}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                    view.type === 'directives'
                      ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                      : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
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
                      ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                      : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                  }`}
                >
                  <Mail className="w-4 h-4 shrink-0" />
                  <span>Yazışma Sistemi</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => navigate({ type: 'tasks' })}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'tasks'
                  ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                  : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <CheckSquare className="w-4 h-4 shrink-0" />
                <span>Görev Takibi</span>
              </span>
              {dashboard && dashboard.myOpenTasks > 0 && (
                <span className="font-mono tabular-nums font-semibold">
                  {dashboard.myOpenTasks}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate({ type: 'task_responses' })}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'task_responses'
                  ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                  : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
              }`}
            >
              <FileCheck2 className="w-4 h-4 shrink-0" />
              <span>Görev Cevapları</span>
            </button>

            {canManageTaskPool && (
              <button
                type="button"
                onClick={() => navigate({ type: 'task_pool' })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'task_pool'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                }`}
              >
                <Layers className="w-4 h-4 shrink-0" />
                <span>Görev Havuzu</span>
              </button>
            )}

            {!isUnitMemberRole && (
              <button
                type="button"
                onClick={() => navigate({ type: 'archive' })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'archive'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                }`}
              >
                <FolderArchive className="w-4 h-4 shrink-0" />
                <span>Dijital Arşiv</span>
              </button>
            )}

            {canAccessOrganizations && (
              <button
                type="button"
                onClick={() => navigate({ type: 'organizations' })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'organizations'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                }`}
              >
                <MapPin className="w-4 h-4 shrink-0" />
                <span>Teşkilatlar</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate({ type: 'personal_notes' })}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'personal_notes'
                  ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                  : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
              }`}
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <span>Notlarım</span>
            </button>
            <button
              type="button"
              onClick={() => navigate({ type: 'assistant' })}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                view.type === 'assistant'
                  ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                  : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
              }`}
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>Asistan</span>
            </button>
          </div>

          {/* Scoped Unit Workspace */}
          {myUnit && (!isUnitMemberRole || canViewMyUnitAudit) && (
            <div className="space-y-1">
              <div className="px-3 text-[11px] font-semibold tracking-wider text-[#D1D5DB]">
                {isUnitMemberRole ? 'BİRİM DENETİM PANELİM' : 'BİRİM PANELİM'}
              </div>
              <button
                type="button"
                onClick={() => navigate({ type: 'unit', unitId: myUnit.id })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'unit' && view.unitId === myUnit.id
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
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
              <div className="px-3 text-[11px] font-semibold tracking-wider text-[#D1D5DB]">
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
                          ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                          : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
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
                              ? 'bg-[#0B090E] text-white border border-white/60 font-medium'
                              : 'text-[#D1D5DB] hover:text-white hover:bg-[#0E0C12]'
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

          {/* Executive Roster & Exam Results (Strictly Role-Scoped) */}
          {(isTopExecutive || canViewExams) && (
            <div className="space-y-1 pt-2 border-t border-[#C4C9D4]/20">
              <div className="px-3 text-[11px] font-semibold tracking-wider text-[#D1D5DB]">
                ÜST YÖNETİM & SINAVLAR
              </div>
              {isTopExecutive && (
                <button
                  type="button"
                  onClick={() => navigate({ type: 'management_roster' })}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                    view.type === 'management_roster'
                      ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                      : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                  }`}
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span>Yönetim Kadrosu</span>
                </button>
              )}
              {canViewExams && (
                <button
                  type="button"
                  onClick={() => navigate({ type: 'exam_results' })}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                    view.type === 'exam_results'
                      ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                      : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                  }`}
                >
                  <Award className="w-4 h-4 shrink-0" />
                  <span>Sınav Sonuçları</span>
                </button>
              )}
            </div>
          )}

          {/* High Council & Admin */}
          {isFullViewer && (
            <div className="space-y-1 pt-2 border-t border-[#C4C9D4]/20">
              <div className="px-3 text-[11px] font-semibold tracking-wider text-[#D1D5DB]">
                YÜKSEK KONSEY VE YÖNETİM
              </div>
              <button
                type="button"
                onClick={() => navigate({ type: 'high_council' })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'high_council'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                }`}
              >
                <Crown className="w-4 h-4 shrink-0" />
                <span>Yüksek Konsey Arşivi</span>
              </button>
              <button
                type="button"
                onClick={() => navigate({ type: 'system_movements' })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'system_movements'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                }`}
              >
                <Activity className="w-4 h-4 shrink-0" />
                <span>Sistem Hareketleri</span>
              </button>
              <button
                type="button"
                onClick={() => navigate({ type: 'admin' })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'admin'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                }`}
              >
                <Shield className="w-4 h-4 shrink-0" />
                <span>Yönetici Paneli</span>
              </button>
            </div>
          )}

          {/* Invited High Council Room Member Entry (Room & History Only) */}
          {!isFullViewer && isInvitedHcMember && (
            <div className="space-y-1 pt-2 border-t border-[#C4C9D4]/20">
              <div className="px-3 text-[11px] font-semibold tracking-wider text-[#D1D5DB]">
                ÖZEL ODA
              </div>
              <button
                type="button"
                onClick={() => navigate({ type: 'high_council_room' })}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left cursor-pointer ${
                  view.type === 'high_council_room'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#E5E7EB] hover:bg-[#0E0C12] hover:text-white'
                }`}
              >
                <PhoneCall className="w-4 h-4 shrink-0" />
                <span>Yüksek Konsey Odası</span>
              </button>
            </div>
          )}
        </nav>

        {/* Bottom Actions */}
        <div className="p-3 border-t border-[#C4C9D4]/20">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#C4C9D4]/35 bg-[#0B090E] text-white hover:border-white cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Çıkış</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#680571]">
        {/* Top Bar Contract */}
        <header className="h-16 px-4 sm:px-8 border-b border-[#C4C9D4]/25 bg-[#46034D] flex items-center justify-between gap-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#C4C9D4]/35 bg-[#0B090E] text-white"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-xs sm:text-sm font-medium text-[#E5E7EB] truncate">
              {breadcrumb}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={() => navigate({ type: 'notifications' })}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#C4C9D4]/35 bg-[#0B090E] text-white hover:border-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
              onUpdated={() => loadStructureAndDashboard(user)}
            />
          )}

          {view.type === 'dashboard' && (
            <div className="space-y-6">
              <div className="border-b border-[#C4C9D4]/25 pb-5">
                <div className="text-xs text-[#E5E7EB] mb-1">
                  {user.custom_title || user.role_title}
                </div>
                <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-white">
                  Hoş Geldiniz, {user.full_name}
                </h1>
                <p className="text-sm text-[#D1D5DB] mt-1">
                  The Witches Community kalıcı kurumsal çalışma merkeziniz.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                  <div className="text-xs text-[#D1D5DB]">Okunmamış Bildirimler</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                    {dashboard?.unreadNotifications ?? 0}
                  </div>
                </div>
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                  <div className="text-xs text-[#D1D5DB]">Açık Görevlerim</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                    {dashboard?.myOpenTasks ?? 0}
                  </div>
                </div>
                {!isUnitMemberRole && (
                  user.unit_id ? (
                    <>
                      <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                        <div className="text-xs text-[#D1D5DB]">Bu Ay Birim Gelişmeleri</div>
                        <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                          {dashboard?.unitMonthlyDevelopments ?? 0}
                        </div>
                      </div>
                      <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                        <div className="text-xs text-[#D1D5DB]">Bu Ay Birim Geliri</div>
                        <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                          {formatCurrency(dashboard?.unitMonthlyRevenue ?? 0)}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                        <div className="text-xs text-[#D1D5DB]">Yetkili Kurullar</div>
                        <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                          {visibleCouncils.length}
                        </div>
                      </div>
                      <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                        <div className="text-xs text-[#D1D5DB]">Yetkili Birimler</div>
                        <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                          {visibleUnits.length}
                        </div>
                      </div>
                    </>
                  )
                )}
              </div>

              {isUnitMemberRole && (
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="font-serif text-xl font-semibold text-white">
                      Size Atanan Görevler
                    </div>
                    <p className="text-xs text-[#B8BDC7]">
                      Birim üyesi hesabınızla yalnızca size atanan görevleri takip edebilir ve yanıt gönderebilirsiniz.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate({ type: 'tasks' })}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                  >
                    Görevlerime Git
                  </button>
                </div>
              )}

              {/* Scoped Quick Access */}
              {(!isUnitMemberRole || canViewMyUnitAudit) && visibleUnits.length > 0 && (
                <div className="space-y-3">
                  <h2 className="font-serif text-xl font-semibold text-white">
                    {isUnitMemberRole ? 'Birim Denetim Erişiminiz (Salt Okunur)' : 'Yetki Alanınızdaki Kurul ve Birimler'}
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {visibleUnits.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => navigate({ type: 'unit', unitId: u.id })}
                        className="text-left border border-[#C4C9D4]/25 bg-[#0E0C12] hover:border-white/70 rounded-xl p-5 transition-colors cursor-pointer"
                      >
                        <div className="text-xs text-[#D1D5DB] mb-1">{u.council_name}</div>
                        <div className="font-serif text-xl font-semibold text-white">{u.name}</div>
                        <p className="text-xs text-[#B8BDC7] mt-1 line-clamp-2">{u.description}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Recent Developments */}
              {(!isUnitMemberRole || canViewMyUnitAudit) &&
                dashboard &&
                dashboard.recentDevelopments.length > 0 && (
                  <div className="space-y-3">
                    <h2 className="font-serif text-xl font-semibold text-white">
                      Son Faaliyet ve Gelişmeler
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {dashboard.recentDevelopments.map((d) => (
                        <div
                          key={d.id}
                          className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4 space-y-1.5"
                        >
                          <div className="text-xs text-[#B8BDC7]">
                            <span className="text-[#E5E7EB] font-medium">{d.unit_name}</span> ·{' '}
                            <span className="font-mono">{d.event_date}</span> · {d.author_name}
                          </div>
                          <div className="font-serif text-lg font-semibold text-white">
                            {d.title}
                          </div>
                          {d.description && <p className="text-xs text-[#D1D5DB]">{d.description}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>
          )}

          {view.type === 'unit' && (() => {
            if (isUnitMemberRole && (!canViewMyUnitAudit || view.unitId !== user.unit_id)) {
              return (
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#D1D5DB]">
                  Bu birim paneline erişim yetkiniz bulunmamaktadır.
                </div>
              );
            }
            const targetUnit = units.find((u) => u.id === view.unitId);
            if (!targetUnit) return null;
            return (
              <UnitWorkspace
                key={targetUnit.id}
                unit={targetUnit}
                councils={councils}
                units={units}
                directory={directory}
                currentUser={user}
                readOnly={isUnitMemberRole}
                onDataChanged={() => loadStructureAndDashboard(user)}
              />
            );
          })()}

          {view.type === 'council' && !isUnitMemberRole && (() => {
            const targetCouncil = councils.find((c) => c.id === view.councilId);
            if (!targetCouncil) return null;
            return (
              <CouncilOverview
                council={targetCouncil}
                councils={councils}
                allUnits={units}
                currentUser={user}
                onDataChanged={() => loadStructureAndDashboard(user)}
              />
            );
          })()}

          {(view.type === 'notifications' ||
            (!isUnitMemberRole && (view.type === 'directives' || view.type === 'correspondence'))) && (
            <CommunicationsCenter
              initialSection={view.type}
              councils={councils}
              units={units}
              currentUser={user}
              onDataChanged={() => loadStructureAndDashboard(user)}
            />
          )}

          {(view.type === 'tasks' || (view.type === 'archive' && !isUnitMemberRole)) && (
            <TasksAndArchive
              mode={view.type}
              councils={councils}
              units={units}
              directory={directory}
              currentUser={user}
              onDataChanged={() => loadStructureAndDashboard(user)}
              onOpenTaskResponses={() => navigate({ type: 'task_responses' })}
            />
          )}

          {view.type === 'task_responses' && (
            <TaskResponsesView
              currentUser={user}
              onOpenTasks={() => navigate({ type: 'tasks' })}
            />
          )}

          {view.type === 'task_pool' && canManageTaskPool && (
            <TaskPoolView
              councils={councils}
              units={units}
              directory={directory}
              currentUser={user}
              onDataChanged={() => loadStructureAndDashboard(user)}
              onOpenTasks={() => navigate({ type: 'tasks' })}
            />
          )}

          {view.type === 'management_roster' && isTopExecutive && (
            <ManagementRosterView
              currentUser={user}
              councils={councils}
              units={units}
              onOpenOfficialNotes={(uid) => navigate({ type: 'personal_notes', inspectUid: uid })}
            />
          )}

          {view.type === 'exam_results' && canViewExams && (
            <ExamResultsView
              currentUser={user}
              councils={councils}
              units={units}
            />
          )}

          {view.type === 'organizations' && canAccessOrganizations && (
            <OrganizationsView
              currentUser={user}
              directory={directory}
              onDataChanged={() => loadStructureAndDashboard(user)}
            />
          )}

          {view.type === 'personal_notes' && (
            <PersonalNotesView
              currentUser={user}
              directory={directory}
              initialInspectUid={view.inspectUid}
            />
          )}

          {view.type === 'assistant' && (
            <AssistantView
              currentUser={user}
              councils={councils}
              units={units}
              directory={directory}
              onPortalDataChanged={() => void loadStructureAndDashboard(user)}
            />
          )}

          {view.type === 'high_council' && isFullViewer && (
            <HighCouncilCenter
              currentUser={user}
              directory={directory}
              onOpenCouncil={(councilId) => navigate({ type: 'council', councilId })}
              onOpenUnit={(unitId) => navigate({ type: 'unit', unitId })}
            />
          )}

          {view.type === 'high_council_room' && (isFullViewer || isInvitedHcMember) && (
            <HighCouncilRoomView
              currentUser={user}
              directory={directory}
              initialTab="room"
            />
          )}

          {view.type === 'system_movements' && isFullViewer && (
            <SystemMovementsView currentUser={user} />
          )}

          {view.type === 'admin' && isFullViewer && (
            <AdminPanel
              councils={councils}
              units={units}
              roles={roles}
              currentUser={user}
              onStructureChanged={() => loadStructureAndDashboard(user)}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <PortalErrorBoundary>
      <PortalShell />
      <OfflineIndicator />
    </PortalErrorBoundary>
  );
}
