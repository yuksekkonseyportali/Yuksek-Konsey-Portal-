import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Camera,
  CheckCircle2,
  Crown,
  Edit3,
  Eye,
  EyeOff,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  Council,
  PortalUser,
  RosterCategory,
  RosterMember,
  Unit,
} from '../types/portal';
import {
  compressImageToFile,
  fetchFileObjectUrl,
  isQueenUser,
  listRosterMembers,
  createRosterMember,
  updateRosterMember,
  softArchiveRosterMember,
  syncRosterFromUsersAndInvites,
  uploadFilesToFirestore,
} from '../lib/portalStore';
import { QueenAssistantAuditPanel } from './QueenAssistantAuditPanel';

interface ManagementRosterViewProps {
  currentUser: PortalUser;
  councils: Council[];
  units: Unit[];
  onOpenOfficialNotes?: (uid: string) => void;
}

const CATEGORY_LABELS: Record<RosterCategory, string> = {
  top_executive: 'En Üst Yetkili (Prens / Prenses / Kraliçe)',
  high_council: 'Yüksek Konsey / Üst Kurul',
  council_chair: 'Kurul Başkanı',
  unit_head: 'Birim Başkanı',
  unit_member: 'Birim Üyesi',
};

function RosterAvatar({
  photoFileId,
  fullName,
  sizeClass = 'h-20 w-20',
  onZoom,
}: {
  photoFileId?: string;
  fullName: string;
  sizeClass?: string;
  onZoom?: (url: string, fullName: string) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (!photoFileId) {
      setUrl(null);
      return;
    }
    fetchFileObjectUrl(photoFileId)
      .then((objectUrl) => {
        if (!active) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        createdUrl = objectUrl;
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setUrl(null);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [photoFileId]);

  const initials = (fullName || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  if (url) {
    return onZoom ? (
      <button
        type="button"
        onClick={() => onZoom(url, fullName)}
        className={`${sizeClass} shrink-0 overflow-hidden rounded-xl border border-[#C4C9D4]/45 shadow-md hover:border-white transition-colors cursor-pointer`}
        title="Fotoğrafı büyüt"
      >
        <img src={url} alt={fullName} className="h-full w-full object-cover" />
      </button>
    ) : (
      <img
        src={url}
        alt={fullName}
        className={`${sizeClass} shrink-0 rounded-xl border border-[#C4C9D4]/40 object-cover shadow-md`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-xl border border-[#C4C9D4]/35 bg-[#17131E] text-base font-semibold text-white`}
    >
      {initials || '?'}
    </div>
  );
}

export const ManagementRosterView: React.FC<ManagementRosterViewProps> = ({
  currentUser,
  councils,
  units,
  onOpenOfficialNotes,
}) => {
  const isTopExec = currentUser.scope === 'top_executive';
  const isQueen = isQueenUser(currentUser);
  const [section, setSection] = useState<'roster' | 'assistant_logs'>('roster');
  const [inspectAssistantUid, setInspectAssistantUid] = useState<string | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState<{ url: string; fullName: string } | null>(null);
  const [members, setMembers] = useState<RosterMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [councilFilter, setCouncilFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  // Modal state (Add / Edit)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<RosterMember | null>(null);
  const [roleCategory, setRoleCategory] = useState<RosterCategory>('unit_member');
  const [councilId, setCouncilId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [fullName, setFullName] = useState('');
  const [title, setTitle] = useState('');
  const [seniority, setSeniority] = useState<'' | 'kidemli' | 'kidemsiz'>('kidemsiz');
  const [birthDate, setBirthDate] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [photoFileId, setPhotoFileId] = useState('');
  const [notes, setNotes] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);

  // Soft-archive confirmation
  const [archivingTarget, setArchivingTarget] = useState<RosterMember | null>(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archivingBusy, setArchivingBusy] = useState(false);

  const loadMembers = async () => {
    setLoading(true);
    setError('');
    try {
      const list = await listRosterMembers();
      setMembers(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yönetim kadrosu yüklenemedi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isTopExec) {
      void loadMembers();
    }
  }, [isTopExec]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (!showArchived && m.is_archived === 1) return false;
      if (councilFilter && m.council_id !== councilFilter) return false;
      if (q) {
        const hay = `${m.full_name} ${m.title} ${m.email} ${m.phone} ${m.council_name} ${m.unit_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [members, showArchived, councilFilter, search]);

  const stats = useMemo(() => {
    const active = members.filter((m) => m.is_archived === 0);
    return {
      total: active.length,
      topExec: active.filter((m) => m.role_category === 'top_executive').length,
      chairsAndHigh: active.filter(
        (m) => m.role_category === 'council_chair' || m.role_category === 'high_council'
      ).length,
      unitHeads: active.filter((m) => m.role_category === 'unit_head').length,
      unitMembers: active.filter((m) => m.role_category === 'unit_member').length,
      seniorMembers: active.filter(
        (m) => m.role_category === 'unit_member' && m.seniority === 'kidemli'
      ).length,
    };
  }, [members]);

  if (!isTopExec) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-6 text-center text-rose-200">
        Bu alan yalnızca en üst makam (Cadıların Kraliçesi / Prens / Prenses) yetkisine açıktır.
      </div>
    );
  }

  const openCreateModal = (preset?: {
    role_category?: RosterCategory;
    council_id?: string;
    unit_id?: string;
    title?: string;
  }) => {
    setEditingMember(null);
    const cat = preset?.role_category || 'unit_member';
    setRoleCategory(cat);
    const presetUnit = preset?.unit_id ? units.find((u) => u.id === preset.unit_id) : undefined;
    const resolvedCouncil = preset?.council_id || presetUnit?.council_id || '';
    setCouncilId(resolvedCouncil);
    setUnitId(preset?.unit_id || '');
    setFullName('');
    setTitle(
      preset?.title ||
        (cat === 'unit_member' && presetUnit ? `${presetUnit.name} Üyesi` : '')
    );
    setSeniority(cat === 'unit_member' ? 'kidemsiz' : '');
    setBirthDate('');
    setPhone('');
    setEmail('');
    setPhotoFileId('');
    setNotes('');
    setModalOpen(true);
  };

  const openEditModal = (member: RosterMember) => {
    setEditingMember(member);
    setRoleCategory(member.role_category);
    setCouncilId(member.council_id || '');
    setUnitId(member.unit_id || '');
    setFullName(member.full_name || '');
    setTitle(member.title || '');
    setSeniority(member.seniority || (member.role_category === 'unit_member' ? 'kidemsiz' : ''));
    setBirthDate(member.birth_date || '');
    setPhone(member.phone || '');
    setEmail(member.email || '');
    setPhotoFileId(member.photo_file_id || '');
    setNotes(member.notes || '');
    setModalOpen(true);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    setError('');
    try {
      const compressed = await compressImageToFile(file, 512);
      const uploaded = await uploadFilesToFirestore(
        [compressed],
        {
          category: 'kadro_fotograf',
          visibility: 'roster',
          council_id: councilId || null,
          unit_id: unitId || null,
        },
        currentUser
      );
      if (uploaded[0]) {
        setPhotoFileId(uploaded[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fotoğraf yüklenemedi.');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !title.trim()) {
      setError('Yetkili isim soyismi ve unvan zorunludur.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (editingMember) {
        await updateRosterMember(currentUser, editingMember, councils, units, {
          role_category: roleCategory,
          council_id: councilId,
          unit_id: unitId,
          full_name: fullName,
          title,
          seniority: roleCategory === 'unit_member' ? seniority || 'kidemsiz' : '',
          birth_date: birthDate,
          phone,
          email,
          photo_file_id: photoFileId,
          notes,
        });
        setNotice(`"${fullName}" yetkili bilgileri güncellendi.`);
      } else {
        await createRosterMember(currentUser, councils, units, {
          role_category: roleCategory,
          council_id: councilId,
          unit_id: unitId,
          full_name: fullName,
          title,
          seniority: roleCategory === 'unit_member' ? seniority || 'kidemsiz' : '',
          birth_date: birthDate,
          phone,
          email,
          photo_file_id: photoFileId,
          notes,
        });
        setNotice(`"${fullName}" yönetim kadrosuna eklendi.`);
      }
      setModalOpen(false);
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kadro kaydı kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setError('');
    setNotice('');
    try {
      const count = await syncRosterFromUsersAndInvites(currentUser, councils, units);
      setNotice(
        count > 0
          ? `${count} yetkili kullanıcı ve davetlerden yönetim kadrosuna eşitlendi.`
          : 'Tüm aktif kullanıcılar ve davetler zaten kadro ile güncel.'
      );
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eşitleme sırasında hata oluştu.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSoftArchive = async () => {
    if (!archivingTarget) return;
    setArchivingBusy(true);
    setError('');
    try {
      await softArchiveRosterMember(
        currentUser,
        archivingTarget,
        archiveReason || 'Üst makam tarafından kadrodan arşivlendi'
      );
      setNotice(
        `"${archivingTarget.full_name}" silindi olarak işaretlendi ve Sistem Hareketleri arşivine kaydedildi.`
      );
      setArchivingTarget(null);
      setArchiveReason('');
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Arşivleme başarısız.');
    } finally {
      setArchivingBusy(false);
    }
  };

  const modalUnits = councilId ? units.filter((u) => u.council_id === councilId) : units;

  const renderMemberCard = (m: RosterMember) => (
    <div
      key={m.id}
      className={`rounded-xl border p-4 transition-colors ${
        m.is_archived === 1
          ? 'border-rose-500/35 bg-rose-950/20 opacity-80'
          : 'border-[#C4C9D4]/25 bg-[#070609] hover:border-white/50'
      }`}
    >
      <div className="flex items-start gap-4">
        <RosterAvatar
          photoFileId={m.photo_file_id}
          fullName={m.full_name}
          sizeClass="h-20 w-20"
          onZoom={(url, name) => setZoomPhoto({ url, fullName: name })}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-white">{m.full_name}</h4>
              <p className="text-xs font-medium text-[#D1D5DB]">{m.title}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {m.role_category === 'unit_member' && (
                <span
                  className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                    m.seniority === 'kidemli'
                      ? 'border-white/50 bg-[#EAECEF] text-[#09080C] font-semibold'
                      : 'border-[#C4C9D4]/30 bg-[#17131E] text-[#D1D5DB]'
                  }`}
                >
                  {m.seniority === 'kidemli' ? 'Kıdemli Üye' : 'Kıdemsiz Üye'}
                </span>
              )}
              {m.is_archived === 1 && (
                <span className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-200">
                  Silindi İşaretli
                </span>
              )}
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-1.5 text-xs text-[#E5E7EB] sm:grid-cols-3">
            <div className="flex items-center gap-1.5 truncate">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
              <span>{m.birth_date || 'Doğum tarihi girilmedi'}</span>
            </div>
            <div className="flex items-center gap-1.5 truncate">
              <Phone className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
              <span>{m.phone || 'Telefon girilmedi'}</span>
            </div>
            <div className="flex items-center gap-1.5 truncate">
              <Mail className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
              <span className="truncate">{m.email || 'E-posta girilmedi'}</span>
            </div>
          </div>

          {m.notes && (
            <p className="mt-2 rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] px-2.5 py-1.5 text-xs text-[#D1D5DB]">
              {m.notes}
            </p>
          )}

          {m.is_archived === 1 && m.archive_reason && (
            <p className="mt-2 text-xs text-rose-300/90">
              Arşivleyen: {m.archived_by_name} · Sebep: {m.archive_reason}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openEditModal(m)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] px-2.5 py-1 text-xs font-medium text-white hover:border-white cursor-pointer"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Bilgileri Düzenle
            </button>
            {isQueen && onOpenOfficialNotes && m.linked_uid && (
              <button
                type="button"
                onClick={() => onOpenOfficialNotes(m.linked_uid)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECEF]/50 bg-[#17131E] px-2.5 py-1 text-xs font-medium text-[#EAECEF] hover:border-white cursor-pointer"
              >
                <BookOpen className="h-3.5 w-3.5" />
                Notlar Kontrolü
              </button>
            )}
            {isQueen && m.linked_uid && (
              <button
                type="button"
                onClick={() => {
                  setInspectAssistantUid(m.linked_uid);
                  setSection('assistant_logs');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/45 bg-[#46034D] px-2.5 py-1 text-xs font-medium text-white hover:border-white cursor-pointer"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Sohbet &amp; Kayıtlar
              </button>
            )}
            {m.is_archived === 0 && (
              <button
                type="button"
                onClick={() => {
                  setArchivingTarget(m);
                  setArchiveReason('');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/35 px-2.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-900/45 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Silindi İşaretle
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const topExecMembers = filteredMembers.filter((m) => m.role_category === 'top_executive');
  const highCouncilMembers = filteredMembers.filter((m) => m.role_category === 'high_council');
  const visibleCouncils = councilFilter
    ? councils.filter((c) => c.id === councilFilter)
    : councils;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-[#C4C9D4]/30 bg-[#0E0C12] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#E5E7EB]">
            <Crown className="h-4 w-4 text-[#EAECEF]" />
            En Üst Makam — Gizli Yönetim Kadrosu Takibi
          </div>
          <h2 className="mt-1 font-serif text-2xl font-bold text-white">Yönetim Kadrosu</h2>
          <p className="mt-1 text-xs text-[#B8BDC7]">
            Kurul başkanları, birim başkanları ve birim üyelerinin kimlik, iletişim, fotoğraf ve kıdem bilgilerini buradan yönetin. Hiçbir kayıt kalıcı olarak silinmez.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isQueen && (
            <div className="flex gap-1 rounded-lg border border-[#C4C9D4]/25 bg-[#070609] p-1">
              <button
                type="button"
                onClick={() => setSection('roster')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  section === 'roster'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#D1D5DB] hover:text-white'
                }`}
              >
                Kadro Listesi
              </button>
              <button
                type="button"
                onClick={() => setSection('assistant_logs')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  section === 'assistant_logs'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#D1D5DB] hover:text-white'
                }`}
              >
                Asistan Kayıtları
              </button>
            </div>
          )}
          {section === 'roster' && (
            <>
              <button
                type="button"
                onClick={handleSync}
                disabled={syncing}
                className="inline-flex items-center gap-2 rounded-lg border border-[#C4C9D4]/35 bg-[#070609] px-3.5 py-2 text-xs font-medium text-white hover:border-white disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Eşitleniyor...' : 'Kullanıcı ve Davetlerden Eşitle'}
              </button>
              <button
                type="button"
                onClick={() => openCreateModal({ role_category: 'unit_member' })}
                className="inline-flex items-center gap-2 rounded-lg bg-[#EAECEF] border border-white px-3.5 py-2 text-xs font-semibold text-[#09080C] hover:bg-white cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Yeni Yetkili Ekle
              </button>
            </>
          )}
        </div>
      </div>

      {section === 'assistant_logs' && isQueen ? (
        <QueenAssistantAuditPanel
          currentUser={currentUser}
          initialOwnerUid={inspectAssistantUid}
        />
      ) : (
        <>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3.5">
          <div className="text-[11px] text-[#B8BDC7]">Aktif Kadro</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-white">{stats.total}</div>
        </div>
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3.5">
          <div className="text-[11px] text-[#B8BDC7]">En Üst Yönetim</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[#EAECEF]">{stats.topExec}</div>
        </div>
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3.5">
          <div className="text-[11px] text-[#B8BDC7]">Yüksek & Kurul Başkanı</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-white">{stats.chairsAndHigh}</div>
        </div>
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3.5">
          <div className="text-[11px] text-[#B8BDC7]">Birim Başkanı</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-emerald-300">{stats.unitHeads}</div>
        </div>
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3.5">
          <div className="text-[11px] text-[#B8BDC7]">Birim Üyesi (Kıdemli)</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-white">
            {stats.unitMembers} <span className="text-xs font-normal text-[#D1D5DB]">({stats.seniorMembers})</span>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-4 py-3 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="İsim, unvan, e-posta, telefon veya birim ara..."
            className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] py-2 pl-9 pr-3 text-xs text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
          />
        </div>
        <select
          value={councilFilter}
          onChange={(e) => setCouncilFilter(e.target.value)}
          className="rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
        >
          <option value="">Tüm Kurullar</option>
          {councils.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setShowArchived((prev) => !prev)}
          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
            showArchived
              ? 'border-white bg-[#EAECEF] text-[#09080C] font-semibold'
              : 'border-[#C4C9D4]/30 bg-[#070609] text-[#D1D5DB] hover:text-white'
          }`}
        >
          {showArchived ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          {showArchived ? 'Arşivlenenler Gösteriliyor' : 'Arşivlenenleri Göster'}
        </button>
      </div>

      {loading ? (
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-8 text-center text-xs text-[#9CA3AF]">
          Yönetim kadrosu yükleniyor...
        </div>
      ) : (
        <div className="space-y-6">
          {/* Top Executive & High Council Section */}
          {!councilFilter && (
            <div className="rounded-2xl border border-[#C4C9D4]/30 bg-[#0E0C12] p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Crown className="h-4 w-4 text-[#EAECEF]" />
                  <h3 className="text-base font-bold text-white">
                    En Üst Makam ve Yüksek Konsey Üyeleri
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => openCreateModal({ role_category: 'high_council' })}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white bg-[#EAECEF] px-3 py-1.5 text-xs font-semibold text-[#09080C] hover:bg-white cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Üst Yönetim Ekle
                </button>
              </div>
              {topExecMembers.length === 0 && highCouncilMembers.length === 0 ? (
                <p className="text-xs text-[#9CA3AF]">
                  Henüz üst makam kadro kaydı bulunmuyor. &ldquo;Kullanıcı ve Davetlerden Eşitle&rdquo; butonunu kullanabilir veya yeni kayıt ekleyebilirsiniz.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {topExecMembers.map(renderMemberCard)}
                  {highCouncilMembers.map(renderMemberCard)}
                </div>
              )}
            </div>
          )}

          {/* Councils and their Units */}
          {visibleCouncils.map((council) => {
            const councilChairs = filteredMembers.filter(
              (m) => m.role_category === 'council_chair' && m.council_id === council.id
            );
            const councilUnits = units.filter((u) => u.council_id === council.id);

            return (
              <div
                key={council.id}
                className="rounded-2xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-5"
              >
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#C4C9D4]/20 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-[#D1D5DB]" />
                      <h3 className="text-base font-bold text-white">{council.name}</h3>
                    </div>
                    <p className="mt-0.5 text-xs text-[#9CA3AF]">
                      Başkanlık Makamı: {council.chair_role_title}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      openCreateModal({
                        role_category: 'council_chair',
                        council_id: council.id,
                        title: council.chair_role_title,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/35 bg-[#070609] px-3 py-1.5 text-xs font-medium text-white hover:border-white cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Kurul Başkanı Ekle
                  </button>
                </div>

                {/* Council Chair Cards */}
                <div className="mb-5">
                  <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#E5E7EB]">
                    Kurul Başkanı
                  </div>
                  {councilChairs.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#C4C9D4]/25 bg-[#070609] p-3 text-xs text-[#9CA3AF]">
                      Bu kurul için henüz başkan atanmamış.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {councilChairs.map(renderMemberCard)}
                    </div>
                  )}
                </div>

                {/* Units under this Council */}
                <div className="space-y-4">
                  {councilUnits.map((unit) => {
                    const unitHeads = filteredMembers.filter(
                      (m) => m.role_category === 'unit_head' && m.unit_id === unit.id
                    );
                    const unitMembersList = filteredMembers.filter(
                      (m) => m.role_category === 'unit_member' && m.unit_id === unit.id
                    );

                    return (
                      <div
                        key={unit.id}
                        className="rounded-xl border border-[#C4C9D4]/20 bg-[#0B090E] p-4"
                      >
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <Users className="h-4 w-4 text-[#EAECEF]" />
                              <h4 className="text-sm font-bold text-white">{unit.name}</h4>
                              <span className="rounded border border-[#C4C9D4]/25 bg-[#17131E] px-2 py-0.5 text-[11px] text-[#D1D5DB]">
                                {unitHeads.length} Başkan · {unitMembersList.length} Üye
                              </span>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                openCreateModal({
                                  role_category: 'unit_head',
                                  council_id: council.id,
                                  unit_id: unit.id,
                                  title: unit.head_role_title,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-[#C4C9D4]/35 bg-[#070609] px-2.5 py-1 text-[11px] font-medium text-white hover:border-white cursor-pointer"
                            >
                              <Plus className="h-3 w-3" />
                              Birim Başkanı Ekle
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openCreateModal({
                                  role_category: 'unit_member',
                                  council_id: council.id,
                                  unit_id: unit.id,
                                  title: `${unit.name} Üyesi`,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-white bg-[#EAECEF] px-2.5 py-1 text-[11px] font-semibold text-[#09080C] hover:bg-white cursor-pointer"
                            >
                              <Plus className="h-3 w-3" />
                              Yeni Birim Üyesi Ekle
                            </button>
                          </div>
                        </div>

                        {/* Unit Head */}
                        <div className="mb-3">
                          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#D1D5DB]">
                            {unit.head_role_title || 'Birim Başkanı'}
                          </div>
                          {unitHeads.length === 0 ? (
                            <div className="rounded-lg border border-dashed border-[#C4C9D4]/20 px-3 py-2 text-xs text-[#9CA3AF]">
                              Henüz birim başkanı atanmamış.
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                              {unitHeads.map(renderMemberCard)}
                            </div>
                          )}
                        </div>

                        {/* Unit Members (Unlimited) */}
                        <div>
                          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#D1D5DB]">
                            Birim Üyeleri ({unitMembersList.length})
                          </div>
                          {unitMembersList.length === 0 ? (
                            <div className="rounded-lg border border-dashed border-[#C4C9D4]/20 px-3 py-2 text-xs text-[#9CA3AF]">
                              Bu birime henüz üye eklenmemiş. &ldquo;Yeni Birim Üyesi Ekle&rdquo; butonuyla sınırsız sayıda kıdemli veya kıdemsiz üye ekleyebilirsiniz.
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                              {unitMembersList.map(renderMemberCard)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#C4C9D4]/40 bg-[#0E0C12] p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-[#C4C9D4]/20 pb-3">
              <h3 className="text-base font-bold text-white">
                {editingMember ? 'Yetkili Kadro Bilgilerini Düzenle' : 'Yönetim Kadrosuna Yeni Yetkili Ekle'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-[#9CA3AF] hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              {/* Photo Row */}
              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[#C4C9D4]/25 bg-[#070609] p-3.5">
                <RosterAvatar
                  photoFileId={photoFileId}
                  fullName={fullName || 'Yetkili'}
                  sizeClass="h-16 w-16"
                />
                <div className="flex-1">
                  <div className="text-xs font-semibold text-white">Yetkili Fotoğrafı</div>
                  <p className="text-[11px] text-[#9CA3AF]">
                    Fotoğraf kartlarda doğrudan görünür ve tıklanınca büyütülür.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#C4C9D4]/35 bg-[#0E0C12] px-3 py-1.5 text-xs font-medium text-white hover:border-white">
                      <Camera className="h-3.5 w-3.5" />
                      {uploadingPhoto ? 'Fotoğraf Yükleniyor...' : photoFileId ? 'Fotoğrafı Değiştir' : 'Fotoğraf Yükle'}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoUpload}
                        disabled={uploadingPhoto}
                        className="hidden"
                      />
                    </label>
                    {photoFileId && (
                      <button
                        type="button"
                        onClick={() => setPhotoFileId('')}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-950/35 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/45 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                        Fotoğrafı Kaldır
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Kadro Konumu</label>
                  <select
                    value={roleCategory}
                    onChange={(e) => {
                      const next = e.target.value as RosterCategory;
                      setRoleCategory(next);
                      if (next === 'unit_member' && !seniority) setSeniority('kidemsiz');
                    }}
                    className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                  >
                    {(Object.keys(CATEGORY_LABELS) as RosterCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Yetkili İsim Soyismi *</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Örn: Selin Ayaz"
                    className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Unvan *</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Örn: Denetim Birimi Üyesi"
                    className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
                  />
                </div>

                {roleCategory === 'unit_member' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Kıdem Durumu</label>
                    <select
                      value={seniority || 'kidemsiz'}
                      onChange={(e) => setSeniority(e.target.value as 'kidemli' | 'kidemsiz')}
                      className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                    >
                      <option value="kidemli">Kıdemli</option>
                      <option value="kidemsiz">Kıdemsiz</option>
                    </select>
                  </div>
                )}

                {(roleCategory === 'council_chair' ||
                  roleCategory === 'unit_head' ||
                  roleCategory === 'unit_member') && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Bağlı Kurul</label>
                    <select
                      value={councilId}
                      onChange={(e) => {
                        setCouncilId(e.target.value);
                        setUnitId('');
                      }}
                      className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                    >
                      <option value="">Kurul Seçiniz</option>
                      {councils.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {(roleCategory === 'unit_head' || roleCategory === 'unit_member') && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Bağlı Birim</label>
                    <select
                      value={unitId}
                      onChange={(e) => {
                        const uid = e.target.value;
                        setUnitId(uid);
                        const uObj = units.find((u) => u.id === uid);
                        if (uObj && !councilId) setCouncilId(uObj.council_id);
                      }}
                      className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                    >
                      <option value="">Birim Seçiniz</option>
                      {modalUnits.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Doğum Tarihi</label>
                  <input
                    type="date"
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Telefon Numarası</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+90 5XX XXX XX XX"
                    className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Yetkili E-posta Adresi</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="ornek@gmail.com"
                    className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">Özel Notlar</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Yetkili görevi, başlangıç tarihi veya ek açıklamalar..."
                    className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-[#C4C9D4]/20 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] px-4 py-2 text-xs text-[#E5E7EB] hover:border-white cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingPhoto}
                  className="rounded-lg bg-[#EAECEF] border border-white px-4 py-2 text-xs font-semibold text-[#09080C] hover:bg-white disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Kaydediliyor...' : editingMember ? 'Değişiklikleri Kaydet' : 'Kadroya Ekle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Soft-Archive Modal */}
      {archivingTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-[#0E0C12] p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-rose-200">Kadro Kaydını Silindi Olarak İşaretle</h3>
            <p className="mt-2 text-xs text-[#E5E7EB]">
              <span className="font-semibold text-white">{archivingTarget.full_name}</span> ({archivingTarget.title}) kaydı hiçbir veri silinmeden arşivlenecek ve Sistem Hareketlerine işlenecektir.
            </p>
            <input
              type="text"
              value={archiveReason}
              onChange={(e) => setArchiveReason(e.target.value)}
              placeholder="Arşivleme / görev sonu açıklaması (isteğe bağlı)"
              className="mt-3 w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-xs text-white placeholder:text-[#9CA3AF] focus:border-rose-400 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setArchivingTarget(null)}
                className="rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] px-3 py-1.5 text-xs text-[#E5E7EB] hover:border-white cursor-pointer"
              >
                İptal
              </button>
              <button
                type="button"
                onClick={handleSoftArchive}
                disabled={archivingBusy}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50 cursor-pointer"
              >
                {archivingBusy ? 'İşaretleniyor...' : 'Silindi İşaretle'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Photo Lightbox Modal */}
      {zoomPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setZoomPhoto(null)}
        >
          <div
            className="max-w-2xl w-full rounded-2xl border border-[#C4C9D4]/40 bg-[#0E0C12] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#C4C9D4]/25 px-4 py-3">
              <span className="text-sm font-semibold text-white">{zoomPhoto.fullName}</span>
              <button
                type="button"
                onClick={() => setZoomPhoto(null)}
                className="rounded-lg p-1 text-[#9CA3AF] hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center justify-center bg-[#070609] p-4">
              <img
                src={zoomPhoto.url}
                alt={zoomPhoto.fullName}
                className="max-h-[75vh] rounded-xl object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
