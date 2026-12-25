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
  UNIT_AUDIT_VIEW_PERMISSION,
  createCouncil,
  createRoleDef,
  createUnit,
  createUserInvite,
  downloadFullJsonBackup,
  formatDateTime,
  getAdminOverview,
  isQueenUser,
  listInvites,
  listUsers,
  toggleInviteActive,
  updateUserAccount,
} from '../lib/portalStore';
import { QueenAssistantAuditPanel } from './QueenAssistantAuditPanel';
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
  const isQueen = isQueenUser(currentUser);
  const [tab, setTab] = useState<'users' | 'structure' | 'security' | 'assistant_logs'>('users');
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
  const [newExtraUnitAudit, setNewExtraUnitAudit] = useState(false);

  // Edit user modal
  const [editingUser, setEditingUser] = useState<PortalUser | null>(null);
  const [editRoleKey, setEditRoleKey] = useState('');
  const [editCouncilId, setEditCouncilId] = useState<string>('');
  const [editUnitId, setEditUnitId] = useState<string>('');
  const [editTitle, setEditTitle] = useState('');
  const [editExtraUnitAudit, setEditExtraUnitAudit] = useState(false);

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

  const selectedCreateRole = roles.find((r) => r.role_key === newRoleKey);
  const isCreateMemberRole =
    selectedCreateRole?.scope === 'unit_member' || selectedCreateRole?.scope === 'custom';

  const selectedEditRole = roles.find((r) => r.role_key === editRoleKey);
  const isEditMemberRole =
    selectedEditRole?.scope === 'unit_member' ||
    selectedEditRole?.scope === 'custom' ||
    editingUser?.scope === 'unit_member' ||
    editingUser?.scope === 'custom';

  const handleRoleChangeInCreate = (rk: string) => {
    setNewRoleKey(rk);
    const found = roles.find((r) => r.role_key === rk);
    if (found) {
      setNewCouncilId(found.council_id || '');
      setNewUnitId(found.unit_id || '');
      setNewCustomTitle(found.title);
      if (found.scope !== 'unit_member' && found.scope !== 'custom') {
        setNewExtraUnitAudit(false);
      }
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
        extra_unit_audit: isCreateMemberRole ? newExtraUnitAudit : false,
      });
      setNewEmail('');
      setNewUsername('');
      setNewFullName('');
      setNewSeniority('');
      setNewExtraUnitAudit(false);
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
        extra_unit_audit: isEditMemberRole ? editExtraUnitAudit : false,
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
      <div className="border-b border-[#C4C9D4]/25 pb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#E5E7EB] mb-1">
            <Shield className="w-4 h-4 text-[#D1D5DB]" />
            <span>ÜST YÖNETİM KONTROL MERKEZİ</span>
          </div>
          <h2 className="font-serif text-3xl font-semibold text-white">Yönetici Paneli</h2>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap transition-colors ${
              tab === 'users'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0B090E] border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white'
            }`}
          >
            Yetkili & Google Davet Yönetimi
          </button>
          <button
            type="button"
            onClick={() => setTab('structure')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap transition-colors ${
              tab === 'structure'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0B090E] border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white'
            }`}
          >
            Kurul, Birim & Rol Ekle
          </button>
          <button
            type="button"
            onClick={() => setTab('security')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap transition-colors ${
              tab === 'security'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0B090E] border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white'
            }`}
          >
            Güvenlik & Sistem Yedeği ({securityEvents.length})
          </button>
          {isQueen && (
            <button
              type="button"
              onClick={() => setTab('assistant_logs')}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap transition-colors ${
                tab === 'assistant_logs'
                  ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                  : 'bg-[#0B090E] border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white'
              }`}
            >
              Asistan Sohbet &amp; Kayıtları
            </button>
          )}
        </div>
      </div>

      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-3.5">
            <div className="text-[#B8BDC7]">Aktif Yetkili</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-white mt-0.5">
              {stats.activeUsers} / {stats.totalUsers}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-3.5">
            <div className="text-[#B8BDC7]">Bekleyen Davet</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-[#EAECEF] mt-0.5">
              {stats.pendingInvites}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-3.5">
            <div className="text-[#B8BDC7]">Kurul / Birim</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-white mt-0.5">
              {stats.totalCouncils} / {stats.totalUnits}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-3.5">
            <div className="text-[#B8BDC7]">Rapor & Gelişme</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-white mt-0.5">
              {stats.totalReports + stats.totalDevelopments}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-3.5">
            <div className="text-[#B8BDC7]">Satış & Arşiv</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-white mt-0.5">
              {stats.totalSales} / {stats.totalArchiveDocs}
            </div>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/50 text-rose-200'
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
                className="lg:col-span-4 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3.5"
              >
                <div className="flex items-center gap-2 text-[#EAECEF]">
                  <UserPlus className="w-4 h-4" />
                  <h3 className="font-serif text-xl font-semibold text-white">
                    Google E-posta Daveti Oluştur
                  </h3>
                </div>
                <p className="text-[11px] text-[#B8BDC7] leading-relaxed">
                  Yetkilinin giriş yapacağı Google e-posta adresini tanımlayın. Site güncellemelerinde
                  kullanıcı hesapları asla silinmez ve birden fazla cihazdan giriş yapılabilir.
                </p>

                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Google E-posta Adresi</label>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="yetkili@gmail.com"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Ad Soyad</label>
                    <input
                      type="text"
                      required
                      value={newFullName}
                      onChange={(e) => setNewFullName(e.target.value)}
                      placeholder="Yetkili adı"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Kullanıcı Adı</label>
                    <input
                      type="text"
                      required
                      value={newUsername}
                      onChange={(e) => setNewUsername(e.target.value)}
                      placeholder="kullanici_adi"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Rol Seçimi</label>
                  <select
                    value={newRoleKey}
                    onChange={(e) => handleRoleChangeInCreate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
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
                    <label className="block text-xs text-[#D1D5DB] mb-1">Bağlı Kurul</label>
                    <select
                      value={newCouncilId}
                      onChange={(e) => setNewCouncilId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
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
                    <label className="block text-xs text-[#D1D5DB] mb-1">Bağlı Birim</label>
                    <select
                      value={newUnitId}
                      required={isCreateMemberRole}
                      onChange={(e) => {
                        const uid = e.target.value;
                        setNewUnitId(uid);
                        const uObj = units.find((u) => u.id === uid);
                        if (uObj) {
                          setNewCouncilId(uObj.council_id);
                          if (selectedCreateRole?.scope === 'unit_member') {
                            setNewCustomTitle(`${uObj.name} Birim Üyesi`);
                          }
                        }
                      }}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    >
                      <option value="">{isCreateMemberRole ? 'Birim Seçiniz (Zorunlu)' : 'Birim Yok'}</option>
                      {units
                        .filter((u) => !newCouncilId || u.council_id === newCouncilId)
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Görev ve Unvan</label>
                    <input
                      type="text"
                      value={newCustomTitle}
                      onChange={(e) => setNewCustomTitle(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Kıdem (Üyeler İçin)</label>
                    <select
                      value={newSeniority}
                      onChange={(e) =>
                        setNewSeniority(e.target.value as '' | 'kidemli' | 'kidemsiz')
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    >
                      <option value="">Belirtilmemiş</option>
                      <option value="kidemli">Kıdemli</option>
                      <option value="kidemsiz">Kıdemsiz</option>
                    </select>
                  </div>
                </div>

                {isCreateMemberRole && (
                  <label className="flex items-start gap-2.5 rounded-lg border border-[#C4C9D4]/25 bg-[#070609] p-3 text-xs text-[#E5E7EB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newExtraUnitAudit}
                      onChange={(e) => setNewExtraUnitAudit(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-white cursor-pointer"
                    />
                    <span>
                      <strong className="block text-white">
                        Ekstra İzin: Kendi Biriminin Denetim Kısmını Görebilsin
                      </strong>
                      <span className="text-[11px] text-[#9CA3AF]">
                        Açılmazsa birim üyesi yalnızca kendisine atanan görevleri görür. Açılırsa kendi
                        biriminin denetim ve inceleme kayıtlarını salt okunur görebilir.
                      </span>
                    </span>
                  </label>
                )}

                <button
                  type="submit"
                  className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer"
                >
                  Google Yetkili Davetini Oluştur
                </button>
              </form>
            )}

            <div className={`${isExecutive ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-6`}>
              <div className="space-y-3">
                <h3 className="font-serif text-xl font-semibold text-white">
                  Kayıtlı Yetkili Hesapları ({users.length})
                </h3>
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#C4C9D4]/20 text-[#D1D5DB]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Yetkili</th>
                        <th className="px-4 py-3 font-medium">Rol / Kurul / Birim</th>
                        <th className="px-4 py-3 font-medium">Durum</th>
                        {isExecutive && <th className="px-4 py-3 font-medium text-right">İşlemler</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#C4C9D4]/15">
                      {users.map((u) => (
                        <tr key={u.uid} className="hover:bg-[#17131E]">
                          <td className="px-4 py-3">
                            <div className="font-medium text-white">{u.full_name}</div>
                            <div className="text-[11px] text-[#9CA3AF] font-mono">@{u.username}</div>
                            {u.email && (
                              <div className="text-[11px] text-[#D1D5DB]">{u.email}</div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-[#EAECEF]">{u.custom_title || u.role_title}</div>
                            <div className="text-[11px] text-[#9CA3AF]">
                              {u.council_name || 'Üst Yönetim'}
                              {u.unit_name ? ` / ${u.unit_name}` : ''}
                            </div>
                            {(u.scope === 'unit_member' || u.scope === 'custom') && (
                              <div className="mt-1 text-[10px] font-medium text-[#D1D5DB]">
                                {Array.isArray(u.permissions) &&
                                u.permissions.includes(UNIT_AUDIT_VIEW_PERMISSION)
                                  ? 'Ekstra İzin: Birim Denetimi Açık'
                                  : 'Salt Görev Erişimi'}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 space-y-0.5">
                            <div
                              className={
                                u.is_archived
                                  ? 'text-[#9CA3AF]'
                                  : u.is_active
                                    ? 'text-emerald-400'
                                    : 'text-rose-400'
                              }
                            >
                              {u.is_archived ? 'Silindi (Arşivde)' : u.is_active ? 'Aktif' : 'Pasif'}
                            </div>
                            {u.last_login_at && (
                              <div className="text-[10px] text-[#9CA3AF] font-mono">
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
                                  setEditExtraUnitAudit(
                                    Array.isArray(u.permissions) &&
                                      u.permissions.includes(UNIT_AUDIT_VIEW_PERMISSION)
                                  );
                                }}
                                className="px-2.5 py-1 rounded border border-[#C4C9D4]/35 bg-[#070609] text-white hover:border-white cursor-pointer"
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
                                    className="px-2 py-1 rounded border border-[#C4C9D4]/35 bg-[#070609] text-[#D1D5DB] hover:text-white cursor-pointer"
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
                                    className="px-2.5 py-1 rounded border border-rose-500/40 bg-rose-950/30 text-rose-200 hover:bg-rose-900/40 cursor-pointer"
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
                  <Mail className="w-4 h-4 text-[#D1D5DB]" />
                  <h3 className="font-serif text-xl font-semibold text-white">
                    Bekleyen ve Geçmiş Google Davetleri ({invites.length})
                  </h3>
                </div>
                {invites.length === 0 ? (
                  <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 text-xs text-[#9CA3AF]">
                    Henüz tanımlanmış e-posta daveti bulunmamaktadır.
                  </div>
                ) : (
                  <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#C4C9D4]/20 text-[#D1D5DB]">
                        <tr>
                          <th className="px-4 py-3 font-medium">E-posta / Ad Soyad</th>
                          <th className="px-4 py-3 font-medium">Hedef Rol / Birim</th>
                          <th className="px-4 py-3 font-medium">Davet Durumu</th>
                          {isExecutive && <th className="px-4 py-3 font-medium text-right">İşlem</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#C4C9D4]/15">
                        {invites.map((inv) => {
                          const statusLabel = inv.consumed_uid
                            ? 'Katıldı'
                            : inv.is_active
                              ? 'Bekliyor'
                              : 'Pasif';
                          const statusColor = inv.consumed_uid
                            ? 'text-emerald-400'
                            : inv.is_active
                              ? 'text-[#EAECEF]'
                              : 'text-rose-400';

                          return (
                            <tr key={inv.id} className="hover:bg-[#17131E]">
                              <td className="px-4 py-3">
                                <div className="font-medium text-white">{inv.email}</div>
                                <div className="text-[11px] text-[#9CA3AF]">
                                  {inv.full_name} (@{inv.username})
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <div className="text-[#EAECEF]">
                                  {inv.custom_title || inv.role_title}
                                  {inv.seniority
                                    ? ` · ${inv.seniority === 'kidemli' ? 'Kıdemli' : 'Kıdemsiz'}`
                                    : ''}
                                </div>
                                <div className="text-[11px] text-[#9CA3AF]">
                                  {inv.council_name || 'Üst Yönetim'}
                                  {inv.unit_name ? ` / ${inv.unit_name}` : ''}
                                </div>
                                {(inv.scope === 'unit_member' || inv.scope === 'custom') && (
                                  <div className="mt-0.5 text-[10px] text-[#D1D5DB]">
                                    {Array.isArray(inv.permissions) &&
                                    inv.permissions.includes(UNIT_AUDIT_VIEW_PERMISSION)
                                      ? 'Ekstra İzin: Birim Denetimi Açık'
                                      : 'Salt Görev Erişimi'}
                                  </div>
                                )}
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
                                      className="px-2.5 py-1 rounded border border-[#C4C9D4]/35 bg-[#070609] text-[#E5E7EB] hover:border-white cursor-pointer"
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
                className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center gap-2 text-[#EAECEF]">
                  <Plus className="w-4 h-4" />
                  <h3 className="font-serif text-xl font-semibold text-white">
                    Yeni Kurul Ekle
                  </h3>
                </div>
                <input
                  type="text"
                  required
                  placeholder="Kurul adı"
                  value={councilName}
                  onChange={(e) => setCouncilName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
                <input
                  type="text"
                  placeholder="Kurul başkanı unvanı"
                  value={councilChairTitle}
                  onChange={(e) => setCouncilChairTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
                <textarea
                  rows={2}
                  placeholder="Kurul açıklaması"
                  value={councilDesc}
                  onChange={(e) => setCouncilDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
                <button
                  type="submit"
                  className="w-full py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                >
                  Kurul Ekle
                </button>
              </form>

              <form
                onSubmit={handleAddUnit}
                className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center gap-2 text-[#EAECEF]">
                  <Plus className="w-4 h-4" />
                  <h3 className="font-serif text-xl font-semibold text-white">
                    Yeni Birim Ekle
                  </h3>
                </div>
                <select
                  value={unitCouncilId}
                  onChange={(e) => setUnitCouncilId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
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
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
                <input
                  type="text"
                  placeholder="Birim başkanı unvanı"
                  value={unitHeadTitle}
                  onChange={(e) => setUnitHeadTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
                <select
                  value={unitPanelType}
                  onChange={(e) => setUnitPanelType(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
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
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
                <button
                  type="submit"
                  className="w-full py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                >
                  Birim Ekle
                </button>
              </form>

              <form
                onSubmit={handleAddCustomRole}
                className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center gap-2 text-[#EAECEF]">
                  <Plus className="w-4 h-4" />
                  <h3 className="font-serif text-xl font-semibold text-white">
                    Yeni Rol Tanımla
                  </h3>
                </div>
                <input
                  type="text"
                  required
                  placeholder="Rol unvanı (ör. Kıdemli Birim Üyesi)"
                  value={customRoleTitle}
                  onChange={(e) => setCustomRoleTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
                <select
                  value={customRoleScope}
                  onChange={(e) => setCustomRoleScope(e.target.value as RoleScope)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="unit_head">Birim Kapsamı</option>
                  <option value="unit_member">Birim Üyesi</option>
                  <option value="council_chair">Kurul Kapsamı</option>
                  <option value="high_council">Yüksek Konsey Gözetimi</option>
                  <option value="top_executive">Üst Düzey Tam Erişim</option>
                  <option value="custom">Özel Görev</option>
                </select>
                <button
                  type="submit"
                  className="w-full py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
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
            <div className="border border-[#C4C9D4]/40 bg-[#0E0C12] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="font-serif text-xl font-semibold text-white">
                  Kalıcı Bulut Veritabanı Tam Yedeği
                </h3>
                <p className="text-xs text-[#B8BDC7] mt-0.5">
                  Tüm kullanıcıları, davetleri, yönetim kadrosunu, sınav sonuçlarını, kurul
                  kayıtlarını ve sistem hareketlerini tek JSON dosyası olarak indirir.
                </p>
              </div>
              <button
                type="button"
                onClick={handleBackup}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
              >
                <DatabaseBackup className="w-4 h-4" />
                <span>Tam Sistem Yedeği İndir (JSON)</span>
              </button>
            </div>
          )}

          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3">
            <h3 className="font-serif text-xl font-semibold text-white">
              Güvenlik ve Yetkisiz Erişim Kayıtları ({securityEvents.length})
            </h3>
            {securityEvents.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">Güvenlik olayı bulunmamaktadır.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {securityEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-3 rounded-lg border border-[#C4C9D4]/20 bg-[#070609] space-y-1"
                  >
                    <div className="flex justify-between">
                      <span className="font-mono text-rose-300">{ev.event_type}</span>
                      <span className="font-mono text-[#9CA3AF]">
                        {formatDateTime(ev.created_at)}
                      </span>
                    </div>
                    <div className="text-[#E5E7EB]">{ev.detail}</div>
                    {ev.username && (
                      <div className="text-[11px] text-[#9CA3AF]">Kullanıcı: {ev.username}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: QUEEN-ONLY ASSISTANT CHATS, CALL & VIDEO RECORDINGS */}
      {tab === 'assistant_logs' && isQueen && (
        <QueenAssistantAuditPanel currentUser={currentUser} />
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
            className="max-w-md w-full bg-[#0E0C12] border border-[#C4C9D4]/40 rounded-xl p-6 space-y-3.5"
          >
            <h4 className="font-serif text-xl font-semibold text-white">
              Yetkili Düzenle: {editingUser.full_name} (@{editingUser.username})
            </h4>
            <div>
              <label className="block text-xs text-[#D1D5DB] mb-1">Rol</label>
              <select
                value={editRoleKey}
                onChange={(e) => setEditRoleKey(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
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
                <label className="block text-xs text-[#D1D5DB] mb-1">Kurul</label>
                <select
                  value={editCouncilId}
                  onChange={(e) => setEditCouncilId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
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
                <label className="block text-xs text-[#D1D5DB] mb-1">Birim</label>
                <select
                  value={editUnitId}
                  onChange={(e) => setEditUnitId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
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
              <label className="block text-xs text-[#D1D5DB] mb-1">Unvan</label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
            </div>
            {isEditMemberRole && (
              <label className="flex items-start gap-2.5 rounded-lg border border-[#C4C9D4]/25 bg-[#070609] p-3 text-xs text-[#E5E7EB] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editExtraUnitAudit}
                  onChange={(e) => setEditExtraUnitAudit(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-white cursor-pointer"
                />
                <span>
                  <strong className="block text-white">
                    Ekstra İzin: Kendi Biriminin Denetim Kısmını Görebilsin
                  </strong>
                  <span className="text-[11px] text-[#9CA3AF]">
                    Açıkken bu üye kendi biriminin denetim ve inceleme kayıtlarını salt okunur
                    görüntüleyebilir.
                  </span>
                </span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] text-[#E5E7EB] hover:border-white cursor-pointer"
              >
                İptal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] cursor-pointer"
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
