import React, { useCallback, useEffect, useState } from 'react';
import {
  DatabaseBackup,
  Mail,
  Plus,
  Shield,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import {
  createCouncil,
  createRoleDef,
  createUnit,
  createUserInvite,
  downloadFullJsonBackup,
  formatDateTime,
  getAdminOverview,
  listInvites,
  listUsers,
  toggleInviteActive,
  updateUserAccount,
} from '../lib/portalStore';
import type {
  Council,
  PortalUser,
  RoleDefinition,
  RoleScope,
  SecurityEventRecord,
  Unit,
  UserInvite,
} from '../types/portal';

interface AdminPanelProps {
  councils: Council[];
  units: Unit[];
  roles: RoleDefinition[];
  currentUser: PortalUser;
  onStructureChanged: () => void;
}

interface AdminStats {
  totalUsers: number;
  activeUsers: number;
  pendingInvites: number;
  totalCouncils: number;
  totalUnits: number;
  totalDevelopments: number;
  totalSales: number;
  totalReports: number;
  totalTasks: number;
  totalArchiveDocs: number;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  councils,
  units,
  roles,
  currentUser,
  onStructureChanged,
}) => {
  const isExecutive = currentUser.scope === 'top_executive';
  const [tab, setTab] = useState<'users' | 'structure' | 'security'>('users');
  const [users, setUsers] = useState<PortalUser[]>([]);
  const [invites, setInvites] = useState<UserInvite[]>([]);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [securityEvents, setSecurityEvents] = useState<SecurityEventRecord[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Invite creation form
  const [newEmail, setNewEmail] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRoleKey, setNewRoleKey] = useState<string>(roles[0]?.role_key || 'queen');
  const [newCouncilId, setNewCouncilId] = useState<string>('');
  const [newUnitId, setNewUnitId] = useState<string>('');
  const [newCustomTitle, setNewCustomTitle] = useState(roles[0]?.title || '');
  const [newSeniority, setNewSeniority] = useState<'' | 'kidemli' | 'kidemsiz'>('');

  // Edit user modal
  const [editingUser, setEditingUser] = useState<PortalUser | null>(null);
  const [editRoleKey, setEditRoleKey] = useState('');
  const [editCouncilId, setEditCouncilId] = useState<string>('');
  const [editUnitId, setEditUnitId] = useState<string>('');
  const [editTitle, setEditTitle] = useState('');

  // New council & unit forms
  const [councilName, setCouncilName] = useState('');
  const [councilChairTitle, setCouncilChairTitle] = useState('');
  const [councilDesc, setCouncilDesc] = useState('');

  const [unitCouncilId, setUnitCouncilId] = useState<string>(councils[0]?.id || '');
  const [unitName, setUnitName] = useState('');
  const [unitHeadTitle, setUnitHeadTitle] = useState('');
  const [unitPanelType, setUnitPanelType] = useState('advisory');
  const [unitDesc, setUnitDesc] = useState('');

  const [customRoleTitle, setCustomRoleTitle] = useState('');
  const [customRoleScope, setCustomRoleScope] = useState<RoleScope>('unit_head');

  useEffect(() => {
    if (!unitCouncilId && councils.length > 0) {
      setUnitCouncilId(councils[0].id);
    }
  }, [councils, unitCouncilId]);

  const loadAdmin = useCallback(async () => {
    try {
      const [uList, invList, ov] = await Promise.all([
        listUsers(),
        listInvites(),
        getAdminOverview(),
      ]);
      setUsers(uList);
      setInvites(invList);
      setStats(ov.stats);
      setSecurityEvents(ov.securityEvents);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Yönetim verileri yüklenemedi.',
      });
    }
  }, []);

  useEffect(() => {
    loadAdmin();
  }, [loadAdmin]);

  const handleRoleChangeInCreate = (rk: string) => {
    setNewRoleKey(rk);
    const found = roles.find((r) => r.role_key === rk);
    if (found) {
      setNewCouncilId(found.council_id || '');
      setNewUnitId(found.unit_id || '');
      setNewCustomTitle(found.title);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await createUserInvite(currentUser, roles, councils, units, {
        email: newEmail,
        username: newUsername,
        full_name: newFullName,
        role_key: newRoleKey,
        council_id: newCouncilId,
        unit_id: newUnitId,
        custom_title: newCustomTitle,
        seniority: newSeniority,
      });
      setNewEmail('');
      setNewUsername('');
      setNewFullName('');
      setNewSeniority('');
      await loadAdmin();
      onStructureChanged();
      setFeedback({
        type: 'ok',
        text: 'Google e-posta daveti oluşturuldu. Yetkili bu Google hesabıyla giriş yaptığında profili otomatik tanımlanacaktır.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Davet oluşturulamadı.',
      });
    }
  };

  const handleToggleInvite = async (inv: UserInvite) => {
    setFeedback(null);
    try {
      await toggleInviteActive(currentUser, inv);
      await loadAdmin();
      setFeedback({
        type: 'ok',
        text: `${inv.email} daveti ${inv.is_active ? 'pasifleştirildi' : 'aktifleştirildi'}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Davet durumu güncellenemedi.',
      });
    }
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setFeedback(null);
    try {
      await updateUserAccount(currentUser, editingUser, roles, councils, units, {
        role_key: editRoleKey,
        council_id: editCouncilId || '',
        unit_id: editUnitId || '',
        custom_title: editTitle,
      });
      setEditingUser(null);
      await loadAdmin();
      onStructureChanged();
      setFeedback({ type: 'ok', text: 'Yetkili hesabı ve izinleri güncellendi.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Güncelleme başarısız.',
      });
    }
  };

  const handleToggleUserFlag = async (
    u: PortalUser,
    patch: { is_active?: number; is_archived?: number }
  ) => {
    setFeedback(null);
    try {
      await updateUserAccount(currentUser, u, roles, councils, units, patch);
      await loadAdmin();
      onStructureChanged();
      setFeedback({
        type: 'ok',
        text: patch.is_archived
          ? `${u.full_name} silindi olarak işaretlendi (arşiv ve sistem hareketlerinde korunur).`
          : `${u.full_name} hesap durumu güncellendi.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'İşlem başarısız.' });
    }
  };

  const handleAddCouncil = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await createCouncil(currentUser, {
        name: councilName,
        chair_role_title: councilChairTitle,
        description: councilDesc,
      });
      setCouncilName('');
      setCouncilChairTitle('');
      setCouncilDesc('');
      await loadAdmin();
      onStructureChanged();
      setFeedback({ type: 'ok', text: 'Yeni kurul ve başkanlık rolü kalıcı olarak eklendi.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Kurul eklenemedi.' });
    }
  };

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await createUnit(currentUser, councils, {
        council_id: unitCouncilId,
        name: unitName,
        head_role_title: unitHeadTitle,
        panel_type: unitPanelType,
        description: unitDesc,
      });
      setUnitName('');
      setUnitHeadTitle('');
      setUnitDesc('');
      await loadAdmin();
      onStructureChanged();
      setFeedback({ type: 'ok', text: 'Yeni birim ve birim başkanı rolü kalıcı olarak eklendi.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Birim eklenemedi.' });
    }
  };

  const handleAddCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await createRoleDef(currentUser, {
        title: customRoleTitle,
        scope: customRoleScope,
      });
      setCustomRoleTitle('');
      await loadAdmin();
      onStructureChanged();
      setFeedback({ type: 'ok', text: 'Yeni rol tanımı kalıcı olarak eklendi.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Rol eklenemedi.' });
    }
  };

  const handleBackup = async () => {
    setFeedback(null);
    try {
      await downloadFullJsonBackup(currentUser);
      setFeedback({ type: 'ok', text: 'Tam sistem yedeği JSON olarak indirildi.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Yedek indirilemedi.' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#261F27] pb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#C8A45D] mb-1">
            <Shield className="w-4 h-4" />
            <span>ÜST YÖNETİM KONTROL MERKEZİ</span>
          </div>
          <h2 className="font-serif text-3xl font-semibold text-[#F8F3EA]">Yönetici Paneli</h2>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
              tab === 'users'
                ? 'bg-[#7C1D30] border-[#C8A45D]/40 text-[#F8F3EA]'
                : 'bg-[#110F14] border-[#261F27] text-[#A89F97]'
            }`}
          >
            Yetkili & Google Davet Yönetimi
          </button>
          <button
            type="button"
            onClick={() => setTab('structure')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
              tab === 'structure'
                ? 'bg-[#7C1D30] border-[#C8A45D]/40 text-[#F8F3EA]'
                : 'bg-[#110F14] border-[#261F27] text-[#A89F97]'
            }`}
          >
            Kurul, Birim & Rol Ekle
          </button>
          <button
            type="button"
            onClick={() => setTab('security')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
              tab === 'security'
                ? 'bg-[#7C1D30] border-[#C8A45D]/40 text-[#F8F3EA]'
                : 'bg-[#110F14] border-[#261F27] text-[#A89F97]'
            }`}
          >
            Güvenlik & Sistem Yedeği ({securityEvents.length})
          </button>
        </div>
      </div>

      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-3.5">
            <div className="text-[#8E847C]">Aktif Yetkili</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-[#F8F3EA] mt-0.5">
              {stats.activeUsers} / {stats.totalUsers}
            </div>
          </div>
          <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-3.5">
            <div className="text-[#8E847C]">Bekleyen Davet</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-[#E2C483] mt-0.5">
              {stats.pendingInvites}
            </div>
          </div>
          <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-3.5">
            <div className="text-[#8E847C]">Kurul / Birim</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-[#F8F3EA] mt-0.5">
              {stats.totalCouncils} / {stats.totalUnits}
            </div>
          </div>
          <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-3.5">
            <div className="text-[#8E847C]">Rapor & Gelişme</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-[#F8F3EA] mt-0.5">
              {stats.totalReports + stats.totalDevelopments}
            </div>
          </div>
          <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-3.5">
            <div className="text-[#8E847C]">Satış & Arşiv</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-[#F8F3EA] mt-0.5">
              {stats.totalSales} / {stats.totalArchiveDocs}
            </div>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/30 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB: USERS & GOOGLE INVITES */}
      {tab === 'users' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {isExecutive && (
              <form
                onSubmit={handleCreateInvite}
                className="lg:col-span-4 border border-[#2A2229] bg-[#110F14] rounded-xl p-5 space-y-3.5"
              >
                <div className="flex items-center gap-2 text-[#E2C483]">
                  <UserPlus className="w-4 h-4" />
                  <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
                    Google E-posta Daveti Oluştur
                  </h3>
                </div>
                <p className="text-[11px] text-[#A89F97] leading-relaxed">
                  Yetkilinin giriş yapacağı Google e-posta adresini tanımlayın. Site güncellemelerinde
                  kullanıcı hesapları asla silinmez ve birden fazla cihazdan giriş yapılabilir.
                </p>

                <div>
                  <label className="block text-xs text-[#BFB5AC] mb-1">Google E-posta Adresi</label>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="yetkili@gmail.com"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#BFB5AC] mb-1">Ad Soyad</label>
                    <input
                      type="text"
                      required
                      value={newFullName}
                      onChange={(e) => setNewFullName(e.target.value)}
                      placeholder="Yetkili adı"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#BFB5AC] mb-1">Kullanıcı Adı</label>
                    <input
                      type="text"
                      required
                      value={newUsername}
                      onChange={(e) => setNewUsername(e.target.value)}
                      placeholder="kullanici_adi"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-[#BFB5AC] mb-1">Rol Seçimi</label>
                  <select
                    value={newRoleKey}
                    onChange={(e) => handleRoleChangeInCreate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                  >
                    {roles.map((r) => (
                      <option key={r.role_key} value={r.role_key}>
                        {r.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#BFB5AC] mb-1">Bağlı Kurul</label>
                    <select
                      value={newCouncilId}
                      onChange={(e) => setNewCouncilId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                    >
                      <option value="">Kurul Yok / Üst Yönetim</option>
                      {councils.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#BFB5AC] mb-1">Bağlı Birim</label>
                    <select
                      value={newUnitId}
                      onChange={(e) => setNewUnitId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                    >
                      <option value="">Birim Yok</option>
                      {units.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#BFB5AC] mb-1">Görev ve Unvan</label>
                    <input
                      type="text"
                      value={newCustomTitle}
                      onChange={(e) => setNewCustomTitle(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#BFB5AC] mb-1">Kıdem (Üyeler İçin)</label>
                    <select
                      value={newSeniority}
                      onChange={(e) =>
                        setNewSeniority(e.target.value as '' | 'kidemli' | 'kidemsiz')
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                    >
                      <option value="">Belirtilmemiş</option>
                      <option value="kidemli">Kıdemli</option>
                      <option value="kidemsiz">Kıdemsiz</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#7C1D30] hover:bg-[#93243A] text-[#F8F3EA] border border-[#C8A45D]/40 cursor-pointer"
                >
                  Google Yetkili Davetini Oluştur
                </button>
              </form>
            )}

            <div className={`${isExecutive ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-6`}>
              <div className="space-y-3">
                <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
                  Kayıtlı Yetkili Hesapları ({users.length})
                </h3>
                <div className="border border-[#261F27] bg-[#110F14] rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#261F27] text-[#A89F97]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Yetkili</th>
                        <th className="px-4 py-3 font-medium">Rol / Kurul / Birim</th>
                        <th className="px-4 py-3 font-medium">Durum</th>
                        {isExecutive && <th className="px-4 py-3 font-medium text-right">İşlemler</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E1920]">
                      {users.map((u) => (
                        <tr key={u.uid} className="hover:bg-[#16121A]">
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#F3EFE8]">{u.full_name}</div>
                            <div className="text-[11px] text-[#8E847C] font-mono">@{u.username}</div>
                            {u.email && (
                              <div className="text-[11px] text-[#C8A45D]/90">{u.email}</div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-[#E2C483]">{u.custom_title || u.role_title}</div>
                            <div className="text-[11px] text-[#8E847C]">
                              {u.council_name || 'Üst Yönetim'}
                              {u.unit_name ? ` / ${u.unit_name}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3 space-y-0.5">
                            <div
                              className={
                                u.is_archived
                                  ? 'text-[#8E847C]'
                                  : u.is_active
                                    ? 'text-emerald-400'
                                    : 'text-rose-400'
                              }
                            >
                              {u.is_archived ? 'Silindi (Arşivde)' : u.is_active ? 'Aktif' : 'Pasif'}
                            </div>
                            {u.last_login_at && (
                              <div className="text-[10px] text-[#786F68] font-mono">
                                Son giriş: {formatDateTime(u.last_login_at)}
                              </div>
                            )}
                          </td>
                          {isExecutive && (
                            <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingUser(u);
                                  setEditRoleKey(u.role_key);
                                  setEditCouncilId(u.council_id || '');
                                  setEditUnitId(u.unit_id || '');
                                  setEditTitle(u.custom_title || u.role_title);
                                }}
                                className="px-2.5 py-1 rounded border border-[#342931] bg-[#0B090D] text-[#E2C483] cursor-pointer"
                              >
                                Düzenle
                              </button>
                              {u.uid !== currentUser.uid && !u.is_archived && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleToggleUserFlag(u, { is_active: u.is_active ? 0 : 1 })
                                    }
                                    className="px-2 py-1 rounded border border-[#342931] text-[#BFB5AC] cursor-pointer"
                                    title={u.is_active ? 'Pasif Yap' : 'Aktif Yap'}
                                  >
                                    {u.is_active ? (
                                      <UserX className="w-3.5 h-3.5 inline" />
                                    ) : (
                                      <UserCheck className="w-3.5 h-3.5 inline" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleUserFlag(u, { is_archived: 1 })}
                                    className="px-2.5 py-1 rounded border border-rose-500/30 text-rose-300 cursor-pointer"
                                  >
                                    Arşivle
                                  </button>
                                </>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Invites table */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-[#C8A45D]" />
                  <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
                    Bekleyen ve Geçmiş Google Davetleri ({invites.length})
                  </h3>
                </div>
                {invites.length === 0 ? (
                  <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-5 text-xs text-[#8E847C]">
                    Henüz tanımlanmış e-posta daveti bulunmamaktadır.
                  </div>
                ) : (
                  <div className="border border-[#261F27] bg-[#110F14] rounded-xl overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#261F27] text-[#A89F97]">
                        <tr>
                          <th className="px-4 py-3 font-medium">E-posta / Ad Soyad</th>
                          <th className="px-4 py-3 font-medium">Hedef Rol / Birim</th>
                          <th className="px-4 py-3 font-medium">Davet Durumu</th>
                          {isExecutive && <th className="px-4 py-3 font-medium text-right">İşlem</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1E1920]">
                        {invites.map((inv) => {
                          const statusLabel = inv.consumed_uid
                            ? 'Katıldı'
                            : inv.is_active
                              ? 'Bekliyor'
                              : 'Pasif';
                          const statusColor = inv.consumed_uid
                            ? 'text-emerald-400'
                            : inv.is_active
                              ? 'text-[#E2C483]'
                              : 'text-rose-400';

                          return (
                            <tr key={inv.id} className="hover:bg-[#16121A]">
                              <td className="px-4 py-3">
                                <div className="font-medium text-[#F3EFE8]">{inv.email}</div>
                                <div className="text-[11px] text-[#8E847C]">
                                  {inv.full_name} (@{inv.username})
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <div className="text-[#E2C483]">
                                  {inv.custom_title || inv.role_title}
                                  {inv.seniority
                                    ? ` · ${inv.seniority === 'kidemli' ? 'Kıdemli' : 'Kıdemsiz'}`
                                    : ''}
                                </div>
                                <div className="text-[11px] text-[#8E847C]">
                                  {inv.council_name || 'Üst Yönetim'}
                                  {inv.unit_name ? ` / ${inv.unit_name}` : ''}
                                </div>
                              </td>
                              <td className={`px-4 py-3 font-medium ${statusColor}`}>
                                {statusLabel}
                              </td>
                              {isExecutive && (
                                <td className="px-4 py-3 text-right">
                                  {!inv.consumed_uid && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleInvite(inv)}
                                      className="px-2.5 py-1 rounded border border-[#342931] bg-[#0B090D] text-[#BFB5AC] hover:border-[#C8A45D] cursor-pointer"
                                    >
                                      {inv.is_active ? 'Pasifleştir' : 'Aktifleştir'}
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: STRUCTURE */}
      {tab === 'structure' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {isExecutive && (
            <>
              <form
                onSubmit={handleAddCouncil}
                className="border border-[#2A2229] bg-[#110F14] rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center gap-2 text-[#E2C483]">
                  <Plus className="w-4 h-4" />
                  <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
                    Yeni Kurul Ekle
                  </h3>
                </div>
                <input
                  type="text"
                  required
                  placeholder="Kurul adı"
                  value={councilName}
                  onChange={(e) => setCouncilName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                />
                <input
                  type="text"
                  placeholder="Kurul başkanı unvanı"
                  value={councilChairTitle}
                  onChange={(e) => setCouncilChairTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                />
                <textarea
                  rows={2}
                  placeholder="Kurul açıklaması"
                  value={councilDesc}
                  onChange={(e) => setCouncilDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                />
                <button
                  type="submit"
                  className="w-full py-2 text-xs font-semibold rounded-lg bg-[#7C1D30] text-[#F8F3EA] border border-[#C8A45D]/40 cursor-pointer"
                >
                  Kurul Ekle
                </button>
              </form>

              <form
                onSubmit={handleAddUnit}
                className="border border-[#2A2229] bg-[#110F14] rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center gap-2 text-[#E2C483]">
                  <Plus className="w-4 h-4" />
                  <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
                    Yeni Birim Ekle
                  </h3>
                </div>
                <select
                  value={unitCouncilId}
                  onChange={(e) => setUnitCouncilId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                >
                  {councils.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  placeholder="Birim adı"
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                />
                <input
                  type="text"
                  placeholder="Birim başkanı unvanı"
                  value={unitHeadTitle}
                  onChange={(e) => setUnitHeadTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                />
                <select
                  value={unitPanelType}
                  onChange={(e) => setUnitPanelType(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                >
                  <option value="advisory">Danışmanlık & Satış Paneli</option>
                  <option value="academy">Eğitim & Satış Paneli</option>
                  <option value="store">Mağaza & Stok Paneli</option>
                  <option value="intel_internal">İstihbarat Rapor Paneli</option>
                </select>
                <textarea
                  rows={2}
                  placeholder="Birim açıklaması"
                  value={unitDesc}
                  onChange={(e) => setUnitDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                />
                <button
                  type="submit"
                  className="w-full py-2 text-xs font-semibold rounded-lg bg-[#7C1D30] text-[#F8F3EA] border border-[#C8A45D]/40 cursor-pointer"
                >
                  Birim Ekle
                </button>
              </form>

              <form
                onSubmit={handleAddCustomRole}
                className="border border-[#2A2229] bg-[#110F14] rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center gap-2 text-[#E2C483]">
                  <Plus className="w-4 h-4" />
                  <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
                    Yeni Rol Tanımla
                  </h3>
                </div>
                <input
                  type="text"
                  required
                  placeholder="Rol unvanı (ör. Kıdemli Birim Üyesi)"
                  value={customRoleTitle}
                  onChange={(e) => setCustomRoleTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                />
                <select
                  value={customRoleScope}
                  onChange={(e) => setCustomRoleScope(e.target.value as RoleScope)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                >
                  <option value="unit_head">Birim Kapsamı</option>
                  <option value="council_chair">Kurul Kapsamı</option>
                  <option value="high_council">Yüksek Konsey Gözetimi</option>
                  <option value="top_executive">Üst Düzey Tam Erişim</option>
                  <option value="custom">Birim Üyesi / Özel Görev</option>
                </select>
                <button
                  type="submit"
                  className="w-full py-2 text-xs font-semibold rounded-lg bg-[#7C1D30] text-[#F8F3EA] border border-[#C8A45D]/40 cursor-pointer"
                >
                  Rol Ekle
                </button>
              </form>
            </>
          )}
        </div>
      )}

      {/* TAB: SECURITY & BACKUP */}
      {tab === 'security' && (
        <div className="space-y-6">
          {isExecutive && (
            <div className="border border-[#C8A45D]/40 bg-[#120F15] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="font-serif text-xl font-semibold text-[#E2C483]">
                  Kalıcı Bulut Veritabanı Tam Yedeği
                </h3>
                <p className="text-xs text-[#A89F97] mt-0.5">
                  Tüm kullanıcıları, davetleri, yönetim kadrosunu, sınav sonuçlarını, kurul
                  kayıtlarını ve sistem hareketlerini tek JSON dosyası olarak indirir.
                </p>
              </div>
              <button
                type="button"
                onClick={handleBackup}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#7C1D30] text-[#F8F3EA] border border-[#C8A45D]/40 cursor-pointer"
              >
                <DatabaseBackup className="w-4 h-4" />
                <span>Tam Sistem Yedeği İndir (JSON)</span>
              </button>
            </div>
          )}

          <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-5 space-y-3">
            <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
              Güvenlik ve Yetkisiz Erişim Kayıtları ({securityEvents.length})
            </h3>
            {securityEvents.length === 0 ? (
              <p className="text-xs text-[#8E847C]">Güvenlik olayı bulunmamaktadır.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {securityEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-3 rounded-lg border border-[#221C22] bg-[#0B090D] space-y-1"
                  >
                    <div className="flex justify-between">
                      <span className="font-mono text-rose-300">{ev.event_type}</span>
                      <span className="font-mono text-[#8E847C]">
                        {formatDateTime(ev.created_at)}
                      </span>
                    </div>
                    <div className="text-[#D8CFC4]">{ev.detail}</div>
                    {ev.username && (
                      <div className="text-[11px] text-[#786F68]">Kullanıcı: {ev.username}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* EDIT USER MODAL */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setEditingUser(null)}
        >
          <form
            onSubmit={handleSaveUserEdit}
            onClick={(e) => e.stopPropagation()}
            className="max-w-md w-full bg-[#110F14] border border-[#C8A45D]/40 rounded-xl p-6 space-y-3.5"
          >
            <h4 className="font-serif text-xl font-semibold text-[#F8F3EA]">
              Yetkili Düzenle: {editingUser.full_name} (@{editingUser.username})
            </h4>
            <div>
              <label className="block text-xs text-[#BFB5AC] mb-1">Rol</label>
              <select
                value={editRoleKey}
                onChange={(e) => setEditRoleKey(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
              >
                {roles.map((r) => (
                  <option key={r.role_key} value={r.role_key}>
                    {r.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-[#BFB5AC] mb-1">Kurul</label>
                <select
                  value={editCouncilId}
                  onChange={(e) => setEditCouncilId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                >
                  <option value="">Kurul Yok</option>
                  {councils.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#BFB5AC] mb-1">Birim</label>
                <select
                  value={editUnitId}
                  onChange={(e) => setEditUnitId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                >
                  <option value="">Birim Yok</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs text-[#BFB5AC] mb-1">Unvan</label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="px-4 py-2 text-xs rounded-lg border border-[#342931] text-[#BFB5AC]"
              >
                İptal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#7C1D30] text-[#F8F3EA]"
              >
                Değişiklikleri Kaydet
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
