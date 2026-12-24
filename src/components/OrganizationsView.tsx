import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Building2,
  CalendarPlus,
  Check,
  CheckCircle2,
  Edit3,
  MapPin,
  Plus,
  Search,
  Send,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  archiveProvinceEvent,
  archiveProvinceMember,
  canManageAllOrganizations,
  createProvinceEvent,
  createProvinceMember,
  formatCurrency,
  isProvinceLeaderUser,
  listProvinceEvents,
  listProvinceMembers,
  listProvinceOrganizations,
  saveProvinceOrganization,
  sendProvinceEvent,
  updateProvinceEvent,
  updateProvinceMember,
} from '../lib/portalStore';
import {
  getProvinceName,
  PROVINCE_BY_CODE,
  TURKEY_PROVINCES,
  TURKEY_REGIONS,
  type TurkeyProvince,
} from '../lib/turkeyProvinces';
import type {
  DirectoryUser,
  FileAttachment,
  PortalUser,
  ProvinceEvent,
  ProvinceEventStatus,
  ProvinceMember,
  ProvinceMemberRole,
  ProvinceOrganization,
  ProvinceOrgDesignation,
  ProvinceOrgStatus,
} from '../types/portal';
import { AttachmentList, AttachmentUploader } from './AttachmentField';

interface OrganizationsViewProps {
  currentUser: PortalUser;
  directory: DirectoryUser[];
  onDataChanged?: () => void;
}

type OrgTab = 'events' | 'provinces' | 'roster';

const ROLE_LABELS: Record<ProvinceMemberRole, string> = {
  bas_il_temsilcilik_baskani: 'Baş İl Temsilcilik Başkanı',
  il_baskani: 'İl Başkanı',
  baskan_yardimcisi: 'Başkan Yardımcısı',
  sorumlu: 'Birim / Alan Sorumlusu',
  teskilat_uyesi: 'Teşkilat Üyesi',
};

const ROLE_GROUP_TITLES: Record<ProvinceMemberRole, string> = {
  bas_il_temsilcilik_baskani: 'Baş İl Temsilcilik Başkanı',
  il_baskani: 'İl Başkanı',
  baskan_yardimcisi: 'Başkan Yardımcıları',
  sorumlu: 'Birim ve Alan Sorumluları',
  teskilat_uyesi: 'Teşkilat Üyeleri',
};

const ROLE_ORDER: ProvinceMemberRole[] = [
  'bas_il_temsilcilik_baskani',
  'il_baskani',
  'baskan_yardimcisi',
  'sorumlu',
  'teskilat_uyesi',
];

const DESIGNATION_LABELS: Record<ProvinceOrgDesignation, string> = {
  standart: 'İl Teşkilatı',
  bas_il_merkez: 'Baş İl Merkez',
  bas_il_temsilcilik: 'Baş İl Temsilcilik',
};

const ORG_STATUS_LABELS: Record<ProvinceOrgStatus, string> = {
  aktif: 'Aktif',
  kurulum: 'Kurulum Aşamasında',
  pasif: 'Pasif',
};

const EVENT_STATUSES: ProvinceEventStatus[] = [
  'Planlandı',
  'Yayınlandı',
  'Tamamlandı',
  'İptal',
];

interface ProvincePickerProps {
  selectedCodes: string[];
  onChange: (codes: string[]) => void;
}

const ProvincePicker81: React.FC<ProvincePickerProps> = ({ selectedCodes, onChange }) => {
  const [search, setSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState<string>('all');

  const visibleProvinces = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr');
    return TURKEY_PROVINCES.filter((p) => {
      if (regionFilter !== 'all' && p.region !== regionFilter) return false;
      if (q) {
        return `${p.code} ${p.name} ${p.region}`.toLocaleLowerCase('tr').includes(q);
      }
      return true;
    });
  }, [search, regionFilter]);

  const toggle = (code: string) => {
    onChange(
      selectedCodes.includes(code)
        ? selectedCodes.filter((c) => c !== code)
        : [...selectedCodes, code].sort()
    );
  };

  const selectAll81 = () => {
    onChange(TURKEY_PROVINCES.map((p) => p.code));
  };

  const selectVisible = () => {
    const set = new Set([...selectedCodes, ...visibleProvinces.map((p) => p.code)]);
    onChange(Array.from(set).sort());
  };

  const clearAll = () => {
    onChange([]);
  };

  return (
    <div className="border border-[#C4C9D4]/25 bg-[#070609] rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium text-white">
          Etkinliğin Gerçekleşeceği İller (81 İl Seçici)
          <span className="ml-2 font-mono tabular-nums text-[#B8BDC7]">
            {selectedCodes.length} / 81 seçili
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={selectVisible}
            className="px-2.5 py-1 text-[11px] rounded-md border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white cursor-pointer"
          >
            Görünenleri Seç ({visibleProvinces.length})
          </button>
          <button
            type="button"
            onClick={selectAll81}
            className="px-2.5 py-1 text-[11px] rounded-md border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white cursor-pointer"
          >
            81 İl Tümü
          </button>
          {selectedCodes.length > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="px-2.5 py-1 text-[11px] rounded-md border border-[#C4C9D4]/25 bg-[#0E0C12] text-amber-300 hover:border-amber-300 cursor-pointer"
            >
              Temizle
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="İl adı veya plaka kodu ara (ör: 34, İstanbul, İzmir)..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/25 bg-[#0E0C12] text-white placeholder:text-[#9CA3AF]"
          />
        </div>
        <select
          value={regionFilter}
          onChange={(e) => setRegionFilter(e.target.value)}
          className="px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/25 bg-[#0E0C12] text-white"
        >
          <option value="all">Tüm Bölgeler (7)</option>
          {TURKEY_REGIONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </div>

      <div className="max-h-60 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1.5 pr-1">
        {visibleProvinces.map((p) => {
          const isSelected = selectedCodes.includes(p.code);
          return (
            <button
              key={p.code}
              type="button"
              onClick={() => toggle(p.code)}
              className={`px-2.5 py-1.5 rounded-lg border text-left text-xs flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                  : 'bg-[#0E0C12] text-[#E5E7EB] border-[#C4C9D4]/20 hover:border-white/60'
              }`}
            >
              <span className="truncate">
                <span className="font-mono tabular-nums opacity-75 mr-1">{p.code}</span>
                {p.name}
              </span>
              {isSelected && <Check className="w-3 h-3 shrink-0" />}
            </button>
          );
        })}
      </div>

      {selectedCodes.length > 0 && (
        <div className="text-[11px] text-[#C4C9D4] pt-2 border-t border-[#C4C9D4]/15 leading-relaxed">
          <span className="text-[#9CA3AF]">Seçilen İller: </span>
          {selectedCodes
            .slice(0, 12)
            .map((c) => `${c} ${getProvinceName(c)}`)
            .join(', ')}
          {selectedCodes.length > 12 ? ` ve ${selectedCodes.length - 12} il daha` : ''}
        </div>
      )}
    </div>
  );
};

export const OrganizationsView: React.FC<OrganizationsViewProps> = ({
  currentUser,
  directory,
  onDataChanged,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const currentMonth = todayStr.slice(0, 7);
  const canManageAll = canManageAllOrganizations(currentUser);
  const isLeaderOnly = !canManageAll && isProvinceLeaderUser(currentUser);
  const leaderProvinceCode = isLeaderOnly ? currentUser.province_code || null : null;

  const [tab, setTab] = useState<OrgTab>(isLeaderOnly ? 'provinces' : 'events');
  const [selectedProvinceCode, setSelectedProvinceCode] = useState<string | null>(
    leaderProvinceCode
  );

  const [orgs, setOrgs] = useState<ProvinceOrganization[]>([]);
  const [members, setMembers] = useState<ProvinceMember[]>([]);
  const [events, setEvents] = useState<ProvinceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create Event Form State
  const [evTitle, setEvTitle] = useState('');
  const [evTopic, setEvTopic] = useState('');
  const [evDate, setEvDate] = useState(todayStr);
  const [evTime, setEvTime] = useState('19:00');
  const [evLocation, setEvLocation] = useState('');
  const [evOriginCode, setEvOriginCode] = useState('');
  const [evFee, setEvFee] = useState<string>('0');
  const [evFeeNotes, setEvFeeNotes] = useState('');
  const [evDesc, setEvDesc] = useState('');
  const [evProvinceCodes, setEvProvinceCodes] = useState<string[]>([]);
  const [evAttachments, setEvAttachments] = useState<FileAttachment[]>([]);
  const [savingEvent, setSavingEvent] = useState(false);

  // Event Filters
  const [evSearch, setEvSearch] = useState('');
  const [evFilterProvince, setEvFilterProvince] = useState('all');
  const [evFilterStatus, setEvFilterStatus] = useState('all');

  // Edit Event Modal State
  const [editingEvent, setEditingEvent] = useState<ProvinceEvent | null>(null);
  const [editEvTitle, setEditEvTitle] = useState('');
  const [editEvTopic, setEditEvTopic] = useState('');
  const [editEvDate, setEditEvDate] = useState('');
  const [editEvTime, setEditEvTime] = useState('');
  const [editEvLocation, setEditEvLocation] = useState('');
  const [editEvOriginCode, setEditEvOriginCode] = useState('');
  const [editEvFee, setEditEvFee] = useState('0');
  const [editEvFeeNotes, setEditEvFeeNotes] = useState('');
  const [editEvDesc, setEditEvDesc] = useState('');
  const [editEvStatus, setEditEvStatus] = useState<ProvinceEventStatus>('Planlandı');
  const [editEvProvinceCodes, setEditEvProvinceCodes] = useState<string[]>([]);
  const [editEvAttachments, setEditEvAttachments] = useState<FileAttachment[]>([]);
  const [savingEditEvent, setSavingEditEvent] = useState(false);

  // Province List Filters
  const [provSearch, setProvSearch] = useState('');
  const [provRegion, setProvRegion] = useState('all');
  const [provFilter, setProvFilter] = useState<
    | 'all'
    | 'with_members'
    | 'without_members'
    | 'with_chair'
    | 'without_chair'
    | 'bas_il_merkez'
    | 'bas_il_temsilcilik'
    | 'with_bas_baskan'
    | ProvinceOrgStatus
  >('all');

  // Province Org Metadata Editor State
  const [orgStatus, setOrgStatus] = useState<ProvinceOrgStatus>('kurulum');
  const [orgDesignation, setOrgDesignation] = useState<ProvinceOrgDesignation>('standart');
  const [orgAddress, setOrgAddress] = useState('');
  const [orgContact, setOrgContact] = useState('');
  const [orgNotes, setOrgNotes] = useState('');
  const [savingOrg, setSavingOrg] = useState(false);

  // Member Modal State
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<ProvinceMember | null>(null);
  const [memProvinceCode, setMemProvinceCode] = useState('34');
  const [memRole, setMemRole] = useState<ProvinceMemberRole>('teskilat_uyesi');
  const [memName, setMemName] = useState('');
  const [memTitle, setMemTitle] = useState('');
  const [memPhone, setMemPhone] = useState('');
  const [memEmail, setMemEmail] = useState('');
  const [memLinkedUid, setMemLinkedUid] = useState('');
  const [memNotes, setMemNotes] = useState('');
  const [savingMember, setSavingMember] = useState(false);

  // Global Roster Tab Filters
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterRoleFilter, setRosterRoleFilter] = useState<'all' | ProvinceMemberRole>('all');
  const [rosterProvinceFilter, setRosterProvinceFilter] = useState('all');

  const showSuccess = (text: string) => setNotice({ type: 'success', text });
  const showError = (err: unknown) =>
    setNotice({
      type: 'error',
      text: err instanceof Error ? err.message : 'İşlem tamamlanamadı.',
    });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [oList, mList, eList] = await Promise.all([
        listProvinceOrganizations(currentUser),
        listProvinceMembers(currentUser),
        listProvinceEvents(currentUser),
      ]);
      setOrgs(oList);
      setMembers(mList);
      setEvents(eList);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (isLeaderOnly && currentUser.province_code) {
      setSelectedProvinceCode(currentUser.province_code);
    }
  }, [isLeaderOnly, currentUser.province_code]);

  const activeMembers = useMemo(
    () => members.filter((m) => m.is_archived === 0),
    [members]
  );

  // Only show current month, future, or still-open events in Organizations panel;
  // past completed/canceled events are tracked in Budget & Resource Management's monthly/annual ledger.
  const activeEvents = useMemo(
    () =>
      events.filter(
        (e) =>
          e.is_archived === 0 &&
          ((e.event_date || '').slice(0, 7) >= currentMonth ||
            (e.status !== 'Tamamlandı' && e.status !== 'İptal'))
      ),
    [events, currentMonth]
  );

  const orgByCode = useMemo(() => {
    const map = new Map<string, ProvinceOrganization>();
    for (const o of orgs) map.set(o.province_code, o);
    return map;
  }, [orgs]);

  const membersByProvince = useMemo(() => {
    const map = new Map<string, ProvinceMember[]>();
    for (const m of activeMembers) {
      const list = map.get(m.province_code) || [];
      list.push(m);
      map.set(m.province_code, list);
    }
    return map;
  }, [activeMembers]);

  const eventCountByProvince = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of activeEvents) {
      const touched = new Set<string>(e.province_codes || []);
      if (e.origin_province_code) touched.add(e.origin_province_code);
      for (const code of touched) {
        map.set(code, (map.get(code) || 0) + 1);
      }
    }
    return map;
  }, [activeEvents]);

  // Sync org metadata editor when opening a province
  useEffect(() => {
    if (!selectedProvinceCode) return;
    const existing = orgByCode.get(selectedProvinceCode);
    setOrgStatus(existing?.status || 'kurulum');
    setOrgDesignation(existing?.designation || 'standart');
    setOrgAddress(existing?.address_note || '');
    setOrgContact(existing?.contact_note || '');
    setOrgNotes(existing?.notes || '');
  }, [selectedProvinceCode, orgByCode]);

  // KPIs
  const kpi = useMemo(() => {
    const staffedProvinces = new Set(activeMembers.map((m) => m.province_code)).size;
    const totalFees = activeEvents.reduce((sum, e) => sum + Number(e.fee_amount || 0), 0);
    return {
      totalProvinces: 81,
      staffedProvinces,
      activeMemberCount: activeMembers.length,
      activeEventCount: activeEvents.length,
      totalFees,
    };
  }, [activeMembers, activeEvents]);

  const filteredEvents = useMemo(() => {
    const q = evSearch.trim().toLocaleLowerCase('tr');
    return activeEvents.filter((e) => {
      if (evFilterStatus !== 'all' && e.status !== evFilterStatus) return false;
      if (evFilterProvince !== 'all') {
        const hit =
          (e.province_codes || []).includes(evFilterProvince) ||
          e.origin_province_code === evFilterProvince;
        if (!hit) return false;
      }
      if (q) {
        const hay = `${e.title} ${e.topic} ${e.description} ${e.location_detail} ${e.origin_province_name} ${(e.province_names || []).join(' ')}`.toLocaleLowerCase('tr');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeEvents, evSearch, evFilterProvince, evFilterStatus]);

  const filteredProvinces = useMemo(() => {
    const q = provSearch.trim().toLocaleLowerCase('tr');
    return TURKEY_PROVINCES.filter((p) => {
      if (provRegion !== 'all' && p.region !== provRegion) return false;
      const pMembers = membersByProvince.get(p.code) || [];
      const hasBasBaskan = pMembers.some((m) => m.role_type === 'bas_il_temsilcilik_baskani');
      const hasChair = hasBasBaskan || pMembers.some((m) => m.role_type === 'il_baskani');
      const org = orgByCode.get(p.code);
      const status: ProvinceOrgStatus = org?.status || 'kurulum';
      const designation: ProvinceOrgDesignation = org?.designation || 'standart';
      if (provFilter === 'with_members' && pMembers.length === 0) return false;
      if (provFilter === 'without_members' && pMembers.length > 0) return false;
      if (provFilter === 'with_chair' && !hasChair) return false;
      if (provFilter === 'without_chair' && hasChair) return false;
      if (provFilter === 'bas_il_merkez' && designation !== 'bas_il_merkez') return false;
      if (provFilter === 'bas_il_temsilcilik' && designation !== 'bas_il_temsilcilik') return false;
      if (provFilter === 'with_bas_baskan' && !hasBasBaskan) return false;
      if (provFilter === 'aktif' || provFilter === 'kurulum' || provFilter === 'pasif') {
        if (status !== provFilter) return false;
      }
      if (q) {
        const chairName =
          pMembers.find((m) => m.role_type === 'bas_il_temsilcilik_baskani')?.full_name ||
          pMembers.find((m) => m.role_type === 'il_baskani')?.full_name ||
          '';
        const hay = `${p.code} ${p.name} ${p.region} ${DESIGNATION_LABELS[designation]} ${chairName}`.toLocaleLowerCase('tr');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [provSearch, provRegion, provFilter, membersByProvince, orgByCode]);

  const filteredGlobalRoster = useMemo(() => {
    const q = rosterSearch.trim().toLocaleLowerCase('tr');
    return activeMembers.filter((m) => {
      if (rosterRoleFilter !== 'all' && m.role_type !== rosterRoleFilter) return false;
      if (rosterProvinceFilter !== 'all' && m.province_code !== rosterProvinceFilter) return false;
      if (q) {
        const hay = `${m.full_name} ${m.title} ${m.province_name} ${m.province_code} ${m.phone} ${m.email} ${ROLE_LABELS[m.role_type]}`.toLocaleLowerCase('tr');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeMembers, rosterSearch, rosterRoleFilter, rosterProvinceFilter]);

  const activeDirectory = useMemo(
    () => directory.filter((u) => u.is_active !== 0 && u.is_archived !== 1),
    [directory]
  );

  // Handlers
  const handleCreateEvent = async (sendNow: boolean) => {
    setNotice(null);
    if (!evTitle.trim()) {
      showError(new Error('Etkinlik başlığı zorunludur.'));
      return;
    }
    if (evProvinceCodes.length === 0) {
      showError(new Error('Lütfen etkinliğin gerçekleşeceği en az bir il seçin.'));
      return;
    }
    setSavingEvent(true);
    try {
      await createProvinceEvent(
        currentUser,
        {
          title: evTitle,
          topic: evTopic,
          description: evDesc,
          event_date: evDate,
          event_time: evTime,
          location_detail: evLocation,
          province_codes: evProvinceCodes,
          origin_province_code: evOriginCode,
          fee_amount: Number(evFee || 0),
          fee_notes: evFeeNotes,
          status: sendNow ? 'Yayınlandı' : 'Planlandı',
          attachment_ids: evAttachments.map((a) => a.id),
        },
        { sendNow, members: activeMembers }
      );
      setEvTitle('');
      setEvTopic('');
      setEvLocation('');
      setEvOriginCode('');
      setEvFee('0');
      setEvFeeNotes('');
      setEvDesc('');
      setEvProvinceCodes([]);
      setEvAttachments([]);
      await loadAll();
      onDataChanged?.();
      showSuccess(
        sendNow
          ? 'Etkinlik oluşturuldu ve seçilen illere gönderildi.'
          : 'Etkinlik taslak olarak kaydedildi.'
      );
    } catch (err) {
      showError(err);
    } finally {
      setSavingEvent(false);
    }
  };

  const openEditEvent = (ev: ProvinceEvent) => {
    setEditingEvent(ev);
    setEditEvTitle(ev.title);
    setEditEvTopic(ev.topic || '');
    setEditEvDate(ev.event_date || todayStr);
    setEditEvTime(ev.event_time || '');
    setEditEvLocation(ev.location_detail || '');
    setEditEvOriginCode(ev.origin_province_code || '');
    setEditEvFee(String(ev.fee_amount ?? 0));
    setEditEvFeeNotes(ev.fee_notes || '');
    setEditEvDesc(ev.description || '');
    setEditEvStatus(ev.status || 'Planlandı');
    setEditEvProvinceCodes([...(ev.province_codes || [])]);
    setEditEvAttachments([...(ev.attachments || [])]);
  };

  const handleSaveEditEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEvent) return;
    setSavingEditEvent(true);
    try {
      await updateProvinceEvent(currentUser, editingEvent, {
        title: editEvTitle,
        topic: editEvTopic,
        description: editEvDesc,
        event_date: editEvDate,
        event_time: editEvTime,
        location_detail: editEvLocation,
        province_codes: editEvProvinceCodes,
        origin_province_code: editEvOriginCode,
        fee_amount: Number(editEvFee || 0),
        fee_notes: editEvFeeNotes,
        status: editEvStatus,
        attachment_ids: editEvAttachments.map((a) => a.id),
      });
      setEditingEvent(null);
      await loadAll();
      onDataChanged?.();
      showSuccess('Etkinlik bilgileri güncellendi.');
    } catch (err) {
      showError(err);
    } finally {
      setSavingEditEvent(false);
    }
  };

  const handleSendEvent = async (ev: ProvinceEvent) => {
    try {
      const notified = await sendProvinceEvent(currentUser, ev, activeMembers);
      await loadAll();
      onDataChanged?.();
      showSuccess(
        `"${ev.title}" etkinliği ${ev.province_codes.length} ile iletildi${
          notified > 0 ? ` (${notified} bağlı hesaba bildirim gönderildi).` : '.'
        }`
      );
    } catch (err) {
      showError(err);
    }
  };

  const handleMarkEventComplete = async (ev: ProvinceEvent) => {
    try {
      await updateProvinceEvent(currentUser, ev, {
        title: ev.title,
        topic: ev.topic,
        description: ev.description,
        event_date: ev.event_date,
        event_time: ev.event_time,
        location_detail: ev.location_detail,
        province_codes: ev.province_codes,
        origin_province_code: ev.origin_province_code,
        fee_amount: ev.fee_amount,
        fee_notes: ev.fee_notes,
        status: 'Tamamlandı',
        attachment_ids: (ev.attachments || []).map((a) => a.id),
      });
      await loadAll();
      onDataChanged?.();
      showSuccess(`"${ev.title}" tamamlandı olarak işaretlendi.`);
    } catch (err) {
      showError(err);
    }
  };

  const handleArchiveEvent = async (ev: ProvinceEvent) => {
    try {
      await archiveProvinceEvent(currentUser, ev);
      await loadAll();
      onDataChanged?.();
      showSuccess(`"${ev.title}" arşive kaldırıldı.`);
    } catch (err) {
      showError(err);
    }
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProvinceCode) return;
    setSavingOrg(true);
    try {
      await saveProvinceOrganization(currentUser, {
        province_code: selectedProvinceCode,
        status: orgStatus,
        designation: orgDesignation,
        address_note: orgAddress,
        contact_note: orgContact,
        notes: orgNotes,
      });
      await loadAll();
      onDataChanged?.();
      showSuccess(`${getProvinceName(selectedProvinceCode)} teşkilat bilgileri kaydedildi.`);
    } catch (err) {
      showError(err);
    } finally {
      setSavingOrg(false);
    }
  };

  const openAddMember = (provinceCode: string, defaultRole: ProvinceMemberRole = 'teskilat_uyesi') => {
    setEditingMember(null);
    setMemProvinceCode(provinceCode);
    setMemRole(defaultRole);
    setMemName('');
    setMemTitle('');
    setMemPhone('');
    setMemEmail('');
    setMemLinkedUid('');
    setMemNotes('');
    setMemberModalOpen(true);
  };

  const openEditMember = (member: ProvinceMember) => {
    setEditingMember(member);
    setMemProvinceCode(member.province_code);
    setMemRole(member.role_type);
    setMemName(member.full_name);
    setMemTitle(member.title || '');
    setMemPhone(member.phone || '');
    setMemEmail(member.email || '');
    setMemLinkedUid(member.linked_uid || '');
    setMemNotes(member.notes || '');
    setMemberModalOpen(true);
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMember(true);
    try {
      if (editingMember) {
        await updateProvinceMember(currentUser, editingMember, {
          role_type: memRole,
          full_name: memName,
          title: memTitle,
          phone: memPhone,
          email: memEmail,
          linked_uid: memLinkedUid,
          notes: memNotes,
        });
        showSuccess(`${memName} bilgileri güncellendi.`);
      } else {
        await createProvinceMember(currentUser, {
          province_code: memProvinceCode,
          role_type: memRole,
          full_name: memName,
          title: memTitle,
          phone: memPhone,
          email: memEmail,
          linked_uid: memLinkedUid,
          notes: memNotes,
        });
        showSuccess(`${memName} ${getProvinceName(memProvinceCode)} kadrosuna eklendi.`);
      }
      setMemberModalOpen(false);
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      showError(err);
    } finally {
      setSavingMember(false);
    }
  };

  const handleArchiveMember = async (member: ProvinceMember) => {
    try {
      await archiveProvinceMember(currentUser, member);
      await loadAll();
      onDataChanged?.();
      showSuccess(`${member.full_name} kadrodan arşive alındı.`);
    } catch (err) {
      showError(err);
    }
  };

  const planEventForProvince = (code: string) => {
    setEvOriginCode(code);
    setEvProvinceCodes([code]);
    setSelectedProvinceCode(null);
    setTab('events');
  };

  const selectedProvince: TurkeyProvince | undefined = selectedProvinceCode
    ? PROVINCE_BY_CODE.get(selectedProvinceCode)
    : undefined;

  const selectedProvinceMembers = useMemo(
    () => (selectedProvinceCode ? membersByProvince.get(selectedProvinceCode) || [] : []),
    [selectedProvinceCode, membersByProvince]
  );

  const selectedProvinceEvents = useMemo(() => {
    if (!selectedProvinceCode) return [];
    return activeEvents.filter(
      (e) =>
        (e.province_codes || []).includes(selectedProvinceCode) ||
        e.origin_province_code === selectedProvinceCode
    );
  }, [selectedProvinceCode, activeEvents]);

  const renderEventCard = (ev: ProvinceEvent, highlightProvince?: string) => (
    <div
      key={ev.id}
      className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#B8BDC7]">
            <span className="font-mono tabular-nums text-white">{ev.event_date || '-'}</span>
            {ev.event_time && <span className="font-mono tabular-nums">{ev.event_time}</span>}
            <span>·</span>
            <span
              className={
                ev.status === 'Tamamlandı'
                  ? 'text-emerald-300 font-medium'
                  : ev.status === 'Yayınlandı'
                    ? 'text-white font-medium'
                    : ev.status === 'İptal'
                      ? 'text-rose-300 font-medium'
                      : 'text-amber-300 font-medium'
              }
            >
              {ev.status}
            </span>
            {ev.is_sent === 1 && (
              <>
                <span>·</span>
                <span className="text-emerald-300">İllere Gönderildi</span>
              </>
            )}
          </div>
          <h4 className="font-serif text-xl font-semibold text-white">{ev.title}</h4>
          {ev.topic && <div className="text-xs text-[#D1D5DB]">Konu: {ev.topic}</div>}
        </div>
        <div className="text-right shrink-0">
          <div className="text-[11px] text-[#9CA3AF]">Bilet / Etkinlik Geliri</div>
          <div className="font-mono tabular-nums text-lg font-semibold text-white">
            {ev.fee_amount > 0 ? formatCurrency(ev.fee_amount) : 'Ücretsiz'}
          </div>
        </div>
      </div>

      {ev.description && (
        <p className="text-xs text-[#E5E7EB] whitespace-pre-wrap leading-relaxed">
          {ev.description}
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2 border-t border-[#C4C9D4]/15">
        <div className="space-y-1">
          <div className="text-[#9CA3AF]">Kaynak / Düzenleyen İl Teşkilatı</div>
          <div className="text-white">
            {ev.origin_province_name
              ? (() => {
                  const desig = orgByCode.get(ev.origin_province_code)?.designation;
                  const suffix =
                    desig && desig !== 'standart' ? ` · ${DESIGNATION_LABELS[desig]}` : '';
                  return `${ev.origin_province_code} ${ev.origin_province_name}${suffix}`;
                })()
              : 'Genel Merkez'}
          </div>
        </div>
        <div className="space-y-1">
          <div className="text-[#9CA3AF]">Mekan / Konum</div>
          <div className="text-white">{ev.location_detail || 'Belirtilmedi'}</div>
        </div>
      </div>

      <div className="text-xs pt-2 border-t border-[#C4C9D4]/15 space-y-1">
        <div className="text-[#9CA3AF]">
          Gerçekleşeceği İller ({ev.province_codes?.length || 0} il)
          {highlightProvince && ev.origin_province_code === highlightProvince && (
            <span className="ml-2 text-emerald-300">· Bu il düzenleyen teşkilat</span>
          )}
        </div>
        <div className="text-[#E5E7EB] leading-relaxed">
          {(ev.province_codes || []).map((c) => `${c} ${getProvinceName(c)}`).join(' · ')}
        </div>
      </div>

      {ev.fee_notes && (
        <div className="text-xs text-[#C4C9D4] pt-1">
          <span className="text-[#9CA3AF]">Ücret Notu: </span>
          {ev.fee_notes}
        </div>
      )}

      {ev.attachments && ev.attachments.length > 0 && (
        <div className="pt-2 border-t border-[#C4C9D4]/15">
          <AttachmentList attachments={ev.attachments} />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#C4C9D4]/15">
        <div className="text-[11px] text-[#9CA3AF]">
          Oluşturan: {ev.author_name || '-'}
          {ev.sent_by_name ? ` · Gönderen: ${ev.sent_by_name}` : ''}
        </div>
        {canManageAll && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSendEvent(ev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{ev.is_sent === 1 ? 'Tekrar Gönder' : 'İllere Gönder'}</span>
            </button>
            <button
              type="button"
              onClick={() => openEditEvent(ev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Düzenle</span>
            </button>
            {ev.status !== 'Tamamlandı' && (
              <button
                type="button"
                onClick={() => void handleMarkEventComplete(ev)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-emerald-300 hover:text-emerald-200 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Tamamlandı</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleArchiveEvent(ev)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#9CA3AF] hover:text-rose-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Arşivle</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="border-b border-[#C4C9D4]/25 pb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs text-[#E5E7EB] mb-1">
            {isLeaderOnly
              ? `${getProvinceName(currentUser.province_code)} İl Teşkilatı · Salt Okunur Erişim`
              : '81 İl Teşkilat ve Etkinlik Yönetimi'}
          </div>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-white">Teşkilatlar</h1>
          <p className="text-sm text-[#D1D5DB] mt-1">
            {isLeaderOnly
              ? 'Kendi il teşkilatınızın kadro bilgilerini, unvanını ve mevcut/açık etkinliklerini görüntüleyebilirsiniz.'
              : '81 il genelinde etkinlik planlama, il bazlı gönderim, ücret takibi ve teşkilat kadro yönetimi.'}
          </p>
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            notice.type === 'success'
              ? 'border-emerald-400/40 bg-emerald-950/60 text-emerald-200'
              : 'border-rose-400/40 bg-rose-950/60 text-rose-200'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current opacity-80 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4-column KPI strip */}
      {isLeaderOnly ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#D1D5DB]">Yetkili İl Teşkilatı</div>
            <div className="font-serif text-2xl font-semibold text-white mt-1">
              {currentUser.province_code} {getProvinceName(currentUser.province_code)}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#D1D5DB]">İl Kadro Üyesi</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
              {selectedProvinceMembers.length}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#D1D5DB]">Mevcut / Açık Etkinlik</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
              {selectedProvinceEvents.length}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#D1D5DB]">Toplam İl Teşkilatı</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
              {kpi.totalProvinces}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#D1D5DB]">Kadrolu İl</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
              {kpi.staffedProvinces} / 81
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#D1D5DB]">Aktif Kadro Üyesi</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
              {kpi.activeMemberCount}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#D1D5DB]">Açık Etkinlik / Bilet Geliri</div>
            <div className="font-mono tabular-nums text-xl font-semibold text-white mt-1">
              {kpi.activeEventCount} · {formatCurrency(kpi.totalFees)}
            </div>
          </div>
        </div>
      )}

      {/* Main tabs (hidden for single-province leaders) */}
      {!isLeaderOnly && (
        <div className="flex flex-wrap items-center gap-2 border-b border-[#C4C9D4]/20 pb-3">
          <button
            type="button"
            onClick={() => {
              setSelectedProvinceCode(null);
              setTab('events');
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'events' && !selectedProvinceCode
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white'
            }`}
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            <span>Etkinlik Planla & Etkinlikler ({activeEvents.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedProvinceCode(null);
              setTab('provinces');
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'provinces' || Boolean(selectedProvinceCode)
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>81 İl Teşkilatları & Kadro</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedProvinceCode(null);
              setTab('roster');
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'roster' && !selectedProvinceCode
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Tüm Kadro Arama ({activeMembers.length})</span>
          </button>
        </div>
      )}

      {loading ? (
        <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-10 text-center text-sm text-[#D1D5DB]">
          Teşkilat verileri yükleniyor...
        </div>
      ) : selectedProvince ? (
        /* PROVINCE DETAIL & ROSTER EDITOR */
        <div className="space-y-6">
          {canManageAll && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setSelectedProvinceCode(null)}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white hover:border-white cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>81 İle Dön</span>
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => planEventForProvince(selectedProvince.code)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white hover:border-white cursor-pointer"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  <span>Bu İl İçin Etkinlik Planla</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAddMember(selectedProvince.code, 'teskilat_uyesi')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Kadroya Kişi Ekle</span>
                </button>
              </div>
            </div>
          )}

          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#C4C9D4]/20 pb-3">
              <div>
                <div className="text-xs text-[#B8BDC7] font-mono">
                  Plaka {selectedProvince.code} · {selectedProvince.region} Bölgesi
                  {orgDesignation !== 'standart' && (
                    <span className="text-amber-300 font-sans font-medium">
                      {' '}· {DESIGNATION_LABELS[orgDesignation]}
                    </span>
                  )}
                </div>
                <h2 className="font-serif text-3xl font-semibold text-white">
                  {selectedProvince.name}{' '}
                  {DESIGNATION_LABELS[orgDesignation]}
                </h2>
              </div>
              <div className="text-xs text-[#D1D5DB] font-mono tabular-nums">
                {selectedProvinceMembers.length} kadro üyesi · {selectedProvinceEvents.length} etkinlik
              </div>
            </div>

            {canManageAll ? (
              <form onSubmit={handleSaveOrg} className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs text-[#D1D5DB]">İl Teşkilat Unvanı</label>
                    <select
                      value={orgDesignation}
                      onChange={(e) => setOrgDesignation(e.target.value as ProvinceOrgDesignation)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    >
                      <option value="standart">İl Teşkilatı (Standart)</option>
                      <option value="bas_il_merkez">Baş İl Merkez</option>
                      <option value="bas_il_temsilcilik">Baş İl Temsilcilik</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-[#D1D5DB]">Teşkilat Durumu</label>
                    <select
                      value={orgStatus}
                      onChange={(e) => setOrgStatus(e.target.value as ProvinceOrgStatus)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    >
                      <option value="aktif">Aktif</option>
                      <option value="kurulum">Kurulum Aşamasında</option>
                      <option value="pasif">Pasif</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-[#D1D5DB]">İletişim Bilgisi</label>
                    <input
                      type="text"
                      placeholder="Telefon, e-posta veya iletişim sorumlusu"
                      value={orgContact}
                      onChange={(e) => setOrgContact(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-[#D1D5DB]">Adres / Buluşma Notu</label>
                    <input
                      type="text"
                      placeholder="İlçe, mahalle veya temsilcilik notu"
                      value={orgAddress}
                      onChange={(e) => setOrgAddress(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-[#D1D5DB]">Genel Teşkilat Notları</label>
                  <textarea
                    rows={2}
                    placeholder="İl teşkilatı hakkında yönetim notları..."
                    value={orgNotes}
                    onChange={(e) => setOrgNotes(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingOrg}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-60 cursor-pointer"
                  >
                    {savingOrg ? 'Kaydediliyor...' : 'İl Bilgilerini Kaydet'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-[#9CA3AF]">İl Teşkilat Unvanı</div>
                  <div className="text-white mt-0.5">{DESIGNATION_LABELS[orgDesignation]}</div>
                </div>
                <div>
                  <div className="text-[#9CA3AF]">Teşkilat Durumu</div>
                  <div className="text-white mt-0.5">{ORG_STATUS_LABELS[orgStatus]}</div>
                </div>
                <div>
                  <div className="text-[#9CA3AF]">İletişim Bilgisi</div>
                  <div className="text-white mt-0.5">{orgContact || 'Belirtilmedi'}</div>
                </div>
                <div>
                  <div className="text-[#9CA3AF]">Adres / Buluşma Notu</div>
                  <div className="text-white mt-0.5">{orgAddress || 'Belirtilmedi'}</div>
                </div>
                {orgNotes && (
                  <div className="md:col-span-2 lg:col-span-4 pt-2 border-t border-[#C4C9D4]/15">
                    <div className="text-[#9CA3AF]">Genel Teşkilat Notları</div>
                    <div className="text-[#E5E7EB] mt-0.5">{orgNotes}</div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Province Roster Grouped by Role */}
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#C4C9D4]/20 pb-2">
              <h3 className="font-serif text-2xl font-semibold text-white">
                {selectedProvince.name} Teşkilat Kadrosu
              </h3>
              {canManageAll && (
                <button
                  type="button"
                  onClick={() => openAddMember(selectedProvince.code, 'il_baskani')}
                  className="text-xs text-[#E5E7EB] hover:text-white hover:underline cursor-pointer"
                >
                  + Yeni Yetkili / Üye Ekle
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {ROLE_ORDER.map((roleKey) => {
                const group = selectedProvinceMembers.filter((m) => m.role_type === roleKey);
                return (
                  <div
                    key={roleKey}
                    className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between border-b border-[#C4C9D4]/15 pb-2">
                      <span className="text-xs font-semibold text-white">
                        {ROLE_GROUP_TITLES[roleKey]}
                        <span className="ml-2 font-mono tabular-nums text-[#9CA3AF]">
                          ({group.length})
                        </span>
                      </span>
                      {canManageAll && (
                        <button
                          type="button"
                          onClick={() => openAddMember(selectedProvince.code, roleKey)}
                          className="text-[11px] text-[#D1D5DB] hover:text-white hover:underline cursor-pointer"
                        >
                          + Ekle
                        </button>
                      )}
                    </div>
                    {group.length === 0 ? (
                      <div className="text-xs text-[#9CA3AF] py-2">Henüz atama yapılmadı.</div>
                    ) : (
                      <div className="space-y-2.5">
                        {group.map((m) => (
                          <div
                            key={m.id}
                            className="border border-[#C4C9D4]/15 bg-[#070609] rounded-lg p-3 space-y-1.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-sm font-semibold text-white">{m.full_name}</div>
                                <div className="text-xs text-[#B8BDC7]">
                                  {m.title || ROLE_LABELS[m.role_type]}
                                </div>
                              </div>
                              {canManageAll && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditMember(m)}
                                    className="p-1.5 rounded-md border border-[#C4C9D4]/25 text-[#E5E7EB] hover:border-white cursor-pointer"
                                    title="Düzenle"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleArchiveMember(m)}
                                    className="p-1.5 rounded-md border border-[#C4C9D4]/25 text-[#9CA3AF] hover:text-rose-300 hover:border-rose-300/60 cursor-pointer"
                                    title="Arşive Al"
                                  >
                                    <Archive className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                            {(m.phone || m.email) && (
                              <div className="text-[11px] text-[#C4C9D4] font-mono">
                                {[m.phone, m.email].filter(Boolean).join(' · ')}
                              </div>
                            )}
                            {m.notes && <div className="text-[11px] text-[#9CA3AF]">{m.notes}</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Events for this Province */}
          <div className="space-y-4">
            <div className="border-b border-[#C4C9D4]/20 pb-2">
              <h3 className="font-serif text-2xl font-semibold text-white">
                {selectedProvince.name} İline Ait Etkinlikler ({selectedProvinceEvents.length})
              </h3>
              <p className="text-[11px] text-[#9CA3AF] mt-1">
                Yalnızca mevcut ay ({currentMonth}), gelecek ve henüz tamamlanmamış etkinlikler gösterilir. Geçmiş ayların tamamlanan/iptal edilen etkinlikleri Bütçe ve Kaynak Yönetim Birimi&apos;nde takip edilir.
              </p>
            </div>
            {selectedProvinceEvents.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-xs text-[#B8BDC7]">
                Bu il için mevcut veya gelecek dönem etkinlik henüz bulunmuyor.
              </div>
            ) : (
              <div className="space-y-4">
                {selectedProvinceEvents.map((ev) => renderEventCard(ev, selectedProvince.code))}
              </div>
            )}
          </div>
        </div>
      ) : tab === 'events' ? (
        /* TAB 1: ETKİNLİK PLANLA & ETKİNLİKLER (DEFAULT) */
        <div className="space-y-6">
          <div className="border border-[#C4C9D4]/30 bg-[#0E0C12] rounded-xl p-6 space-y-4">
            <div className="border-b border-[#C4C9D4]/20 pb-3">
              <h2 className="font-serif text-2xl font-semibold text-white">
                Yeni Etkinlik Planla & Oluştur
              </h2>
              <p className="text-xs text-[#B8BDC7] mt-1">
                Etkinliğin konusunu, ücret bilgisini ve gerçekleşeceği illeri seçin; kaydettiğinizde seçilen tüm illerin sayfasında otomatik görünür.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Etkinlik Adı *</label>
                <input
                  type="text"
                  placeholder="Örn: Bölge Tanışma ve Dayanışma Buluşması"
                  value={evTitle}
                  onChange={(e) => setEvTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Etkinlik Konusu</label>
                <input
                  type="text"
                  placeholder="Örn: Eğitim, topluluk buluşması, atölye..."
                  value={evTopic}
                  onChange={(e) => setEvTopic(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Tarih</label>
                <input
                  type="date"
                  value={evDate}
                  onChange={(e) => setEvDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Saat</label>
                <input
                  type="time"
                  value={evTime}
                  onChange={(e) => setEvTime(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Düzenleyen İl Teşkilatı</label>
                <select
                  value={evOriginCode}
                  onChange={(e) => setEvOriginCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="">Genel Merkez</option>
                  {TURKEY_PROVINCES.map((p) => {
                    const desig = orgByCode.get(p.code)?.designation;
                    const suffix =
                      desig && desig !== 'standart' ? ` (${DESIGNATION_LABELS[desig]})` : '';
                    return (
                      <option key={p.code} value={p.code}>
                        {p.code} {p.name}
                        {suffix}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Bilet / Etkinlik Ücreti (TL)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={evFee}
                  onChange={(e) => setEvFee(e.target.value)}
                  placeholder="0"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums"
                />
                <div className="text-[10px] text-[#9CA3AF]">
                  Gelir Bütçe defterine otomatik yansır; iptal/arşivde iade gideri oluşur.
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Mekan / Konum Detayı</label>
                <input
                  type="text"
                  placeholder="Adres, salon adı veya çevrimiçi bağlantı bilgisi"
                  value={evLocation}
                  onChange={(e) => setEvLocation(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Ücret Notu (İsteğe bağlı)</label>
                <input
                  type="text"
                  placeholder="Örn: Kişi başı katılım bedeli, ikram dahil..."
                  value={evFeeNotes}
                  onChange={(e) => setEvFeeNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Etkinlik Açıklaması & Program</label>
              <textarea
                rows={3}
                placeholder="Etkinlik akışı, hedefleri ve katılımcılara notlar..."
                value={evDesc}
                onChange={(e) => setEvDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>

            {/* Interactive 81 Province Selector */}
            <ProvincePicker81 selectedCodes={evProvinceCodes} onChange={setEvProvinceCodes} />

            {/* Attachments */}
            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Etkinlik Afişi / Belgeler</label>
              <AttachmentUploader
                attachments={evAttachments}
                onChange={setEvAttachments}
                currentUser={currentUser}
                category="teskilat_etkinlik"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-[#C4C9D4]/20">
              <button
                type="button"
                disabled={savingEvent}
                onClick={() => void handleCreateEvent(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium rounded-lg border border-[#C4C9D4]/35 bg-[#070609] text-white hover:border-white disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Taslak Kaydet</span>
              </button>
              <button
                type="button"
                disabled={savingEvent}
                onClick={() => void handleCreateEvent(true)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{savingEvent ? 'Kaydediliyor...' : 'Oluştur ve İllere Gönder'}</span>
              </button>
            </div>
          </div>

          {/* Events Filter & List */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-serif text-2xl font-semibold text-white">
                  Planlanan ve Gönderilen Etkinlikler ({filteredEvents.length})
                </h3>
                <p className="text-[11px] text-[#9CA3AF] mt-1">
                  Yalnızca mevcut ay ({currentMonth}), gelecek ve henüz tamamlanmamış etkinlikler gösterilir. Geçmiş ayların tamamlanan/iptal edilen etkinlikleri Bütçe ve Kaynak Yönetim Birimi&apos;nde takip edilir.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Etkinlik veya konu ara..."
                    value={evSearch}
                    onChange={(e) => setEvSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                  />
                </div>
                <select
                  value={evFilterProvince}
                  onChange={(e) => setEvFilterProvince(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="all">Tüm İller (81)</option>
                  {TURKEY_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.code} {p.name}
                    </option>
                  ))}
                </select>
                <select
                  value={evFilterStatus}
                  onChange={(e) => setEvFilterStatus(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="all">Tüm Durumlar</option>
                  {EVENT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredEvents.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-10 text-center text-sm text-[#B8BDC7]">
                Seçilen kriterlere uygun etkinlik bulunmuyor.
              </div>
            ) : (
              <div className="space-y-4">{filteredEvents.map((ev) => renderEventCard(ev))}</div>
            )}
          </div>
        </div>
      ) : tab === 'provinces' ? (
        /* TAB 2: 81 İL TEŞKİLATLARI GRID */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="İl adı, plaka kodu veya il başkanı ara..."
                value={provSearch}
                onChange={(e) => setProvSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>
            <select
              value={provRegion}
              onChange={(e) => setProvRegion(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              <option value="all">Tüm Bölgeler</option>
              {TURKEY_REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              value={provFilter}
              onChange={(e) =>
                setProvFilter(
                  e.target.value as
                    | 'all'
                    | 'with_members'
                    | 'without_members'
                    | 'with_chair'
                    | 'without_chair'
                    | 'bas_il_merkez'
                    | 'bas_il_temsilcilik'
                    | 'with_bas_baskan'
                    | ProvinceOrgStatus
                )
              }
              className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              <option value="all">Tüm İller ({filteredProvinces.length})</option>
              <option value="bas_il_merkez">Baş İl Merkez</option>
              <option value="bas_il_temsilcilik">Baş İl Temsilcilik</option>
              <option value="with_bas_baskan">Baş İl Temsilcilik Başkanı Olanlar</option>
              <option value="with_members">Kadrolu İller</option>
              <option value="without_members">Kadrosuz İller</option>
              <option value="with_chair">Başkanı Olanlar</option>
              <option value="without_chair">Başkanı Eksik</option>
              <option value="aktif">Durum: Aktif</option>
              <option value="kurulum">Durum: Kurulum Aşamasında</option>
              <option value="pasif">Durum: Pasif</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {filteredProvinces.map((p) => {
              const pMembers = membersByProvince.get(p.code) || [];
              const basBaskan = pMembers.find((m) => m.role_type === 'bas_il_temsilcilik_baskani');
              const ilBaskani = pMembers.find((m) => m.role_type === 'il_baskani');
              const leadMember = basBaskan || ilBaskani;
              const org = orgByCode.get(p.code);
              const status: ProvinceOrgStatus = org?.status || 'kurulum';
              const designation: ProvinceOrgDesignation = org?.designation || 'standart';
              const evCount = eventCountByProvince.get(p.code) || 0;
              return (
                <button
                  key={p.code}
                  type="button"
                  onClick={() => setSelectedProvinceCode(p.code)}
                  className="text-left border border-[#C4C9D4]/25 bg-[#0E0C12] hover:border-white/80 rounded-xl p-4 transition-colors space-y-2.5 cursor-pointer"
                >
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-mono tabular-nums text-[#B8BDC7] truncate">
                      {p.code} · {p.region}
                    </span>
                    <span
                      className={
                        status === 'aktif'
                          ? 'text-emerald-300 font-medium shrink-0'
                          : status === 'pasif'
                            ? 'text-rose-300 shrink-0'
                            : 'text-amber-300 shrink-0'
                      }
                    >
                      {ORG_STATUS_LABELS[status]}
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    <div className="font-serif text-xl font-semibold text-white">{p.name}</div>
                    {designation !== 'standart' && (
                      <div className="text-[11px] font-medium text-amber-300">
                        {DESIGNATION_LABELS[designation]}
                      </div>
                    )}
                  </div>
                  <div className="text-xs text-[#D1D5DB] truncate">
                    {basBaskan ? 'Baş İl Temsilcilik Bşk.: ' : 'İl Başkanı: '}
                    <span className={leadMember ? 'text-white font-medium' : 'text-[#9CA3AF]'}>
                      {leadMember ? leadMember.full_name : 'Atanmadı'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#B8BDC7] pt-2 border-t border-[#C4C9D4]/15 font-mono tabular-nums">
                    <span>{pMembers.length} kadro üyesi</span>
                    <span>{evCount} etkinlik</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        /* TAB 3: TÜM KADRO ARAMA */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="İsim, unvan, şehir, telefon veya e-posta ara..."
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>
            <select
              value={rosterProvinceFilter}
              onChange={(e) => setRosterProvinceFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              <option value="all">Tüm İller</option>
              {TURKEY_PROVINCES.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.code} {p.name}
                </option>
              ))}
            </select>
            <select
              value={rosterRoleFilter}
              onChange={(e) => setRosterRoleFilter(e.target.value as 'all' | ProvinceMemberRole)}
              className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              <option value="all">Tüm Görevler</option>
              {ROLE_ORDER.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                openAddMember(rosterProvinceFilter !== 'all' ? rosterProvinceFilter : '34')
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Kişi Ekle</span>
            </button>
          </div>

          {filteredGlobalRoster.length === 0 ? (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-10 text-center text-sm text-[#B8BDC7]">
              Henüz eşleşen teşkilat kadrosu kaydı bulunmuyor.
            </div>
          ) : (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#C4C9D4]/20 text-[#B8BDC7] bg-[#09070D]">
                      <th className="py-3 px-4 font-medium">İl</th>
                      <th className="py-3 px-4 font-medium">Ad Soyad</th>
                      <th className="py-3 px-4 font-medium">Görev / Rol</th>
                      <th className="py-3 px-4 font-medium">Unvan</th>
                      <th className="py-3 px-4 font-medium">İletişim</th>
                      <th className="py-3 px-4 font-medium text-right">İşlem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#C4C9D4]/15">
                    {filteredGlobalRoster.map((m) => (
                      <tr key={m.id} className="hover:bg-[#161220]">
                        <td className="py-3 px-4 whitespace-nowrap text-[#D1D5DB]">
                          <span className="font-mono tabular-nums mr-1.5 text-[#9CA3AF]">
                            {m.province_code}
                          </span>
                          {m.province_name}
                        </td>
                        <td className="py-3 px-4 font-medium text-white whitespace-nowrap">
                          {m.full_name}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-[#E5E7EB]">
                          {ROLE_LABELS[m.role_type]}
                        </td>
                        <td className="py-3 px-4 text-[#B8BDC7]">{m.title || '—'}</td>
                        <td className="py-3 px-4 font-mono text-[11px] text-[#C4C9D4] whitespace-nowrap">
                          {[m.phone, m.email].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedProvinceCode(m.province_code)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
                            >
                              <Building2 className="w-3 h-3" />
                              <span>İle Git</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditMember(m)}
                              className="px-2.5 py-1 rounded-md bg-[#EAECEF] hover:bg-white text-[#09080C] font-semibold cursor-pointer"
                            >
                              Düzenle
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* EDIT EVENT MODAL */}
      {editingEvent && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditEvent}
            className="w-full max-w-4xl border border-[#C4C9D4]/35 bg-[#0E0C12] rounded-2xl p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#C4C9D4]/20 pb-3">
              <h3 className="font-serif text-2xl font-semibold text-white">Etkinliği Düzenle</h3>
              <button
                type="button"
                onClick={() => setEditingEvent(null)}
                className="p-1 text-[#9CA3AF] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Etkinlik Adı</label>
                <input
                  type="text"
                  required
                  value={editEvTitle}
                  onChange={(e) => setEditEvTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Konu</label>
                <input
                  type="text"
                  value={editEvTopic}
                  onChange={(e) => setEditEvTopic(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Tarih</label>
                <input
                  type="date"
                  value={editEvDate}
                  onChange={(e) => setEditEvDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Saat</label>
                <input
                  type="time"
                  value={editEvTime}
                  onChange={(e) => setEditEvTime(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Durum</label>
                <select
                  value={editEvStatus}
                  onChange={(e) => setEditEvStatus(e.target.value as ProvinceEventStatus)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {EVENT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Bilet / Etkinlik Ücreti (TL)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={editEvFee}
                  onChange={(e) => setEditEvFee(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Düzenleyen İl</label>
                <select
                  value={editEvOriginCode}
                  onChange={(e) => setEditEvOriginCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="">Genel Merkez</option>
                  {TURKEY_PROVINCES.map((p) => {
                    const desig = orgByCode.get(p.code)?.designation;
                    const suffix =
                      desig && desig !== 'standart' ? ` (${DESIGNATION_LABELS[desig]})` : '';
                    return (
                      <option key={p.code} value={p.code}>
                        {p.code} {p.name}
                        {suffix}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Mekan / Konum</label>
                <input
                  type="text"
                  value={editEvLocation}
                  onChange={(e) => setEditEvLocation(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Ücret Notu</label>
              <input
                type="text"
                value={editEvFeeNotes}
                onChange={(e) => setEditEvFeeNotes(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Açıklama</label>
              <textarea
                rows={3}
                value={editEvDesc}
                onChange={(e) => setEditEvDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
            </div>

            <ProvincePicker81
              selectedCodes={editEvProvinceCodes}
              onChange={setEditEvProvinceCodes}
            />

            <AttachmentUploader
              attachments={editEvAttachments}
              onChange={setEditEvAttachments}
              currentUser={currentUser}
              category="teskilat_etkinlik"
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-[#C4C9D4]/20">
              <button
                type="button"
                onClick={() => setEditingEvent(null)}
                className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={savingEditEvent}
                className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-60 cursor-pointer"
              >
                {savingEditEvent ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADD / EDIT MEMBER MODAL */}
      {memberModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveMember}
            className="w-full max-w-xl border border-[#C4C9D4]/35 bg-[#0E0C12] rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#C4C9D4]/20 pb-3">
              <h3 className="font-serif text-2xl font-semibold text-white">
                {editingMember ? 'Kadro Üyesini Düzenle' : 'İl Kadrosuna Kişi Ekle'}
              </h3>
              <button
                type="button"
                onClick={() => setMemberModalOpen(false)}
                className="p-1 text-[#9CA3AF] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">İl</label>
                <select
                  value={memProvinceCode}
                  disabled={Boolean(editingMember)}
                  onChange={(e) => setMemProvinceCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white disabled:opacity-60"
                >
                  {TURKEY_PROVINCES.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.code} {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Görev / Rol</label>
                <select
                  value={memRole}
                  onChange={(e) => setMemRole(e.target.value as ProvinceMemberRole)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {ROLE_ORDER.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Ad Soyad *</label>
                <input
                  type="text"
                  required
                  placeholder="Adı Soyadı"
                  value={memName}
                  onChange={(e) => setMemName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Unvan / Alt Görev</label>
                <input
                  type="text"
                  placeholder={`Örn: ${ROLE_LABELS[memRole]}`}
                  value={memTitle}
                  onChange={(e) => setMemTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Telefon</label>
                <input
                  type="text"
                  placeholder="05XX XXX XX XX"
                  value={memPhone}
                  onChange={(e) => setMemPhone(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono placeholder:text-[#9CA3AF]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">E-posta</label>
                <input
                  type="email"
                  placeholder="ornek@posta.com"
                  value={memEmail}
                  onChange={(e) => setMemEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">
                Bağlı Portal Hesabı (Etkinlik bildirimleri için, isteğe bağlı)
              </label>
              <select
                value={memLinkedUid}
                onChange={(e) => setMemLinkedUid(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              >
                <option value="">Bağlı hesap yok</option>
                {activeDirectory.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.full_name} ({u.custom_title || u.role_title})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Notlar</label>
              <textarea
                rows={2}
                placeholder="Yetki alanı veya açıklama notu..."
                value={memNotes}
                onChange={(e) => setMemNotes(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#C4C9D4]/20">
              <button
                type="button"
                onClick={() => setMemberModalOpen(false)}
                className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={savingMember}
                className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-60 cursor-pointer"
              >
                {savingMember ? 'Kaydediliyor...' : editingMember ? 'Güncelle' : 'Kadroya Ekle'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
