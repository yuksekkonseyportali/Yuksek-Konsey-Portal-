import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Building2,
  CheckCircle2,
  Clock,
  Crown,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Layers,
  MessageSquare,
  PhoneCall,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  collectClientArchiveData,
  exportArchiveBundle,
  exportSalesZip,
  exportSingleSalePdf,
  formatCurrency,
  getSaleOverdueStatus,
  parseSaleArchiveInfo,
  SALE_ARCHIVE_META,
  softDeleteSale,
  toggleSaleCompleted,
  type ArchiveCouncilStatSummary,
  type CollectedArchiveData,
  type SaleArchiveKind,
} from '../lib/portalStore';
import type { DirectoryUser, FileAttachment, PortalUser, SaleRecord } from '../types/portal';
import { AttachmentList } from './AttachmentField';
import HighCouncilRoomView from './HighCouncilRoomView';
import { SaleEditModal } from './SaleEditModal';

interface ArchiveItem {
  id?: string;
  title?: string;
  item_name?: string;
  product_name?: string;
  source_or_place?: string;
  original_name?: string;
  category?: string;
  description?: string;
  body_text?: string;
  council_name?: string;
  unit_name?: string;
  source_unit_name?: string;
  related_council_name?: string;
  related_unit_name?: string;
  report_title?: string;
  author_name?: string;
  uploader_name?: string;
  sender_name?: string;
  customer_name?: string;
  event_date?: string;
  sale_date?: string;
  appointment_date?: string;
  appointment_time?: string;
  product_type?: string;
  ship_due_date?: string;
  is_shipped?: number;
  shipped_at?: string;
  is_completed?: number;
  completed_at?: string;
  completed_by_name?: string;
  reminder_sent_at?: string;
  report_date?: string;
  minute_date?: string;
  entry_date?: string;
  doc_date?: string;
  published_at?: string;
  created_at?: string;
  entry_type?: string;
  amount?: number;
  amount_received?: number;
  quantity?: number;
  stock_quantity?: number;
  unit_price?: number;
  status?: string;
  is_archived?: number;
  archived_by_name?: string;
  archived_at?: string;
  archive_reason?: string;
  size_bytes?: number;
  attachments?: FileAttachment[];
}

interface HighCouncilCenterProps {
  currentUser: PortalUser;
  directory?: DirectoryUser[];
  onOpenCouncil?: (councilId: string) => void;
  onOpenUnit?: (unitId: string) => void;
}

type RecordTab =
  | 'all'
  | 'developments'
  | 'sales'
  | 'reports'
  | 'finance_stock'
  | 'intel'
  | 'docs_files';

export const HighCouncilCenter: React.FC<HighCouncilCenterProps> = ({
  currentUser,
  directory = [],
  onOpenCouncil,
  onOpenUnit,
}) => {
  const [centerTab, setCenterTab] = useState<'archive' | 'room' | 'history'>('archive');
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [selectedCouncilId, setSelectedCouncilId] = useState<string | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [availableMonths, setAvailableMonths] = useState<string[]>([currentMonth]);
  const [archive, setArchive] = useState<CollectedArchiveData | null>(null);
  const [councilStats, setCouncilStats] = useState<ArchiveCouncilStatSummary[]>([]);
  const [recordTab, setRecordTab] = useState<RecordTab>('all');
  const [searchText, setSearchText] = useState('');
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saleToAction, setSaleToAction] = useState<Partial<SaleRecord> | null>(null);
  const [saleActionKind, setSaleActionKind] = useState<SaleArchiveKind>('delete');
  const [saleActionReason, setSaleActionReason] = useState('');
  const [saleToEdit, setSaleToEdit] = useState<Partial<SaleRecord> | null>(null);
  const canEditSales = currentUser.scope === 'top_executive';

  const loadArchive = useCallback(async () => {
    setError(null);
    try {
      const res = await collectClientArchiveData({
        periodMonth: selectedMonth,
        councilId: selectedCouncilId,
        unitId: selectedUnitId,
        includeSystemLogs: false,
      });
      setArchive(res);
      setCouncilStats(res.councilStats);
      setAvailableMonths(res.availableMonths);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yüksek Konsey arşivi yüklenemedi.');
    }
  }, [selectedMonth, selectedCouncilId, selectedUnitId]);

  useEffect(() => {
    void loadArchive();
  }, [loadArchive]);

  const activeCouncil = useMemo(
    () => councilStats.find((c) => c.id === selectedCouncilId) || null,
    [councilStats, selectedCouncilId]
  );

  const availableUnitsForDropdown = useMemo(() => {
    if (activeCouncil) return activeCouncil.units;
    return councilStats.flatMap((c) => c.units);
  }, [councilStats, activeCouncil]);

  const handleDownload = async (
    format: 'pdf' | 'zip',
    opts: { councilId?: string | null; unitId?: string | null; label: string; key: string }
  ) => {
    setDownloadingKey(opts.key);
    setError(null);
    try {
      await exportArchiveBundle(currentUser, format, {
        periodMonth: selectedMonth,
        councilId: opts.councilId,
        unitId: opts.unitId,
        includeSystemLogs: false,
        label: opts.label,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İndirme başarısız oldu.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadSalePdf = async (sale: Partial<SaleRecord>) => {
    const key = `sale-pdf-${sale.id || Math.random()}`;
    setDownloadingKey(key);
    setError(null);
    try {
      await exportSingleSalePdf(currentUser, sale);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Satış belgesi indirilemedi.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadSalesZip = async () => {
    const activeSales = archive
      ? (archive.sales as Array<Partial<SaleRecord>>).filter(
          (s) => Number(s.is_archived || 0) === 0
        )
      : [];
    if (!archive || activeSales.length === 0) return;
    setDownloadingKey('sales-zip');
    setError(null);
    try {
      await exportSalesZip(
        currentUser,
        activeSales,
        archive.scopeLabel || 'Yuksek_Konsey'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Satış belgeleri indirilemedi.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const openSaleAction = (sale: Partial<SaleRecord>, kind: SaleArchiveKind) => {
    setSaleToAction(sale);
    setSaleActionKind(kind);
    setSaleActionReason('');
  };

  const handleConfirmSaleAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saleToAction?.id || !saleToAction.council_id || !saleToAction.unit_id) return;
    setError(null);
    setNotice(null);
    setDownloadingKey(`sale-act-${saleToAction.id}`);
    try {
      const meta = SALE_ARCHIVE_META[saleActionKind];
      const { restoredStock } = await softDeleteSale(
        currentUser,
        saleToAction as Partial<SaleRecord> & { id: string; council_id: string; unit_id: string },
        saleActionReason,
        saleActionKind
      );
      const itemLabel = saleToAction.item_name || 'Satış';
      setSaleToAction(null);
      setSaleActionReason('');
      await loadArchive();
      setNotice(
        `"${itemLabel}" kaydı "${meta.buttonLabel}" olarak işlendi ve Sistem Hareketlerine kaydedildi.${restoredStock ? ' Bağlı ürün stoğu otomatik iade edildi.' : ''}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Satış işlemi tamamlanamadı.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleToggleSaleComplete = async (sale: Partial<SaleRecord>, completed: boolean) => {
    if (!sale.id || !sale.council_id || !sale.unit_id) return;
    setError(null);
    setNotice(null);
    setDownloadingKey(`sale-cmp-${sale.id}`);
    try {
      await toggleSaleCompleted(
        currentUser,
        sale as Partial<SaleRecord> & { id: string; council_id: string; unit_id: string },
        completed
      );
      await loadArchive();
      setNotice(
        completed
          ? `"${sale.item_name || 'Satış'}" tamamlandı olarak işaretlendi.`
          : `"${sale.item_name || 'Satış'}" tekrar bekliyor durumuna alındı.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Durum güncellenemedi.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const unifiedRecords = useMemo(() => {
    if (!archive) return [];
    const items: Array<{
      uid: string;
      group: RecordTab;
      badge: string;
      date: string;
      source: string;
      author: string;
      title: string;
      detail: string;
      isDeleted?: boolean;
      isCompleted?: boolean;
      isOverdue?: boolean;
      statusNote?: string;
      deleteKind?: SaleArchiveKind;
      deleteNote?: string;
      attachments?: FileAttachment[];
      saleRecord?: Partial<SaleRecord>;
    }> = [];

    for (const d of archive.developments as ArchiveItem[]) {
      items.push({
        uid: `dev-${d.id}`,
        group: 'developments',
        badge: 'Gelişme',
        date: d.event_date || String(d.created_at || '').slice(0, 10),
        source: `${d.council_name || ''} / ${d.unit_name || ''}`,
        author: d.author_name || '-',
        title: d.title || 'Gelişme Kaydı',
        detail: d.description || d.body_text || '',
        attachments: d.attachments,
      });
    }

    for (const s of archive.sales as ArchiveItem[]) {
      const isDel = Number(s.is_archived || 0) === 1;
      const isCmp = !isDel && Number(s.is_completed || 0) === 1;
      const archInfo = isDel ? parseSaleArchiveInfo(s.archive_reason) : null;
      const overdue = !isDel && !isCmp ? getSaleOverdueStatus(s as Partial<SaleRecord>) : null;
      const appText = s.appointment_date
        ? ` · Randevu: ${s.appointment_date}${s.appointment_time ? ` ${s.appointment_time}` : ''}`
        : '';
      items.push({
        uid: `sale-${s.id}`,
        group: 'sales',
        badge: archInfo
          ? `Satış (${archInfo.label})`
          : isCmp
            ? 'Satış (Tamamlandı)'
            : overdue?.overdue
              ? 'Satış (Süresi Geçti)'
              : 'Satış (Bekliyor)',
        date: s.sale_date || String(s.created_at || '').slice(0, 10),
        source: `${s.council_name || ''} / ${s.unit_name || ''}`,
        author: s.author_name || '-',
        title: `${s.item_name || 'Satış'} (${s.quantity || 1} adet) — ${formatCurrency(Number(s.amount_received || 0))}`,
        detail: `Müşteri: ${s.customer_name || '-'}${appText}${s.description ? ` · ${s.description}` : ''}`,
        isDeleted: isDel,
        isCompleted: isCmp,
        isOverdue: Boolean(overdue?.overdue),
        statusNote: isCmp
          ? `Tamamlandı: ${s.completed_by_name || 'Yetkili'}${s.completed_at ? ` (${String(s.completed_at).slice(0, 16).replace('T', ' ')})` : ''}`
          : overdue?.overdue
            ? `${overdue.label}${s.reminder_sent_at ? ' · Bildirim kanalına uyarı gönderildi.' : ''}`
            : undefined,
        deleteKind: archInfo?.kind,
        deleteNote: archInfo
          ? `${archInfo.label} · ${s.archived_by_name || 'Yetkili'} (${String(s.archived_at || '-').slice(0, 16).replace('T', ' ')})${archInfo.detail ? ` · Sebep: ${archInfo.detail}` : ''}`
          : undefined,
        attachments: s.attachments,
        saleRecord: s as Partial<SaleRecord>,
      });
    }

    for (const r of archive.auditReports as ArchiveItem[]) {
      items.push({
        uid: `audit-${r.id}`,
        group: 'reports',
        badge: 'Denetim Raporu',
        date: r.report_date || String(r.created_at || '').slice(0, 10),
        source: `${r.council_name || ''} / ${r.unit_name || ''}`,
        author: r.author_name || '-',
        title: r.title || 'Denetim Raporu',
        detail: r.description || r.body_text || '',
        attachments: r.attachments,
      });
    }

    for (const m of archive.auditMinutes as ArchiveItem[]) {
      items.push({
        uid: `min-${m.id}`,
        group: 'reports',
        badge: 'İcra Tutanağı',
        date: m.minute_date || String(m.created_at || '').slice(0, 10),
        source: `İlgili Rapor: ${m.report_title || '-'}`,
        author: m.author_name || '-',
        title: m.title || 'Tutanak',
        detail: m.body_text || '',
        attachments: m.attachments,
      });
    }

    for (const ir of archive.intelligenceReports as ArchiveItem[]) {
      items.push({
        uid: `intel-${ir.id}`,
        group: 'intel',
        badge: 'İstihbarat Raporu',
        date: ir.report_date || String(ir.created_at || '').slice(0, 10),
        source: ir.source_unit_name || 'İstihbarat',
        author: ir.author_name || '-',
        title: ir.title || 'İstihbarat Raporu',
        detail: ir.body_text || '',
        attachments: ir.attachments,
      });
    }

    for (const em of archive.emergencies as ArchiveItem[]) {
      items.push({
        uid: `em-${em.id}`,
        group: 'intel',
        badge: 'Acil Durum Bildirisi',
        date: String(em.published_at || '').slice(0, 10),
        source: 'Güvenlik ve Kriz Yönetimi',
        author: em.sender_name || '-',
        title: `${em.title || 'Acil Bildiri'} (${em.status || ''})`,
        detail: em.body_text || '',
        attachments: em.attachments,
      });
    }

    for (const f of archive.financialEntries as ArchiveItem[]) {
      items.push({
        uid: `fin-${f.id}`,
        group: 'finance_stock',
        badge: f.entry_type === 'gelir' ? 'Mali Gelir' : 'Mali Gider',
        date: f.entry_date || String(f.created_at || '').slice(0, 10),
        source: `${f.related_council_name || 'Bütçe Yönetimi'}${f.related_unit_name ? ` / ${f.related_unit_name}` : ''}`,
        author: f.author_name || '-',
        title: `${f.source_or_place || ''} — ${formatCurrency(Number(f.amount || 0))}`,
        detail: `${f.category || ''} ${f.description ? `· ${f.description}` : ''}`,
        attachments: f.attachments,
      });
    }

    for (const inv of archive.inventoryItems as ArchiveItem[]) {
      items.push({
        uid: `inv-${inv.id}`,
        group: 'finance_stock',
        badge: 'Ürün Stoğu',
        date: inv.entry_date || String(inv.created_at || '').slice(0, 10),
        source: `${inv.council_name || ''} / ${inv.unit_name || ''}`,
        author: '-',
        title: `${inv.product_name || ''} (${inv.stock_quantity ?? 0} adet)`,
        detail: `Kategori: ${inv.category || '-'} · Birim Fiyat: ${formatCurrency(Number(inv.unit_price || 0))}`,
        attachments: inv.attachments,
      });
    }

    for (const ad of archive.archiveDocuments as ArchiveItem[]) {
      items.push({
        uid: `arch-${ad.id}`,
        group: 'docs_files',
        badge: ad.is_archived ? 'Silindi (Arşivde)' : 'Arşiv Belgesi',
        date: ad.doc_date || String(ad.created_at || '').slice(0, 10),
        source: `${ad.council_name || 'Merkez'}${ad.unit_name ? ` / ${ad.unit_name}` : ''}`,
        author: ad.uploader_name || '-',
        title: ad.title || 'Arşiv Belgesi',
        detail: ad.description || '',
        isDeleted: Boolean(ad.is_archived),
        deleteNote: ad.is_archived
          ? `${ad.archived_by_name || 'Yetkili'} tarafından silindi işaretlendi (${ad.archived_at || '-'}). Sebep: ${ad.archive_reason || '-'}`
          : undefined,
        attachments: ad.attachments,
      });
    }

    for (const file of archive.files as ArchiveItem[]) {
      items.push({
        uid: `file-${file.id}`,
        group: 'docs_files',
        badge: 'Yüklenen Dosya',
        date: String(file.created_at || '').slice(0, 10),
        source: `${file.council_name || 'Merkez'}${file.unit_name ? ` / ${file.unit_name}` : ''}`,
        author: '-',
        title: file.original_name || `Dosya #${file.id}`,
        detail: `Kategori: ${file.category || '-'} · Boyut: ${Math.max(1, Math.round(Number(file.size_bytes || 0) / 1024))} KB`,
        attachments: [file as unknown as FileAttachment],
      });
    }

    const q = searchText.trim().toLowerCase();
    return items
      .filter((it) => (recordTab === 'all' ? true : it.group === recordTab))
      .filter((it) =>
        !q
          ? true
          : it.title.toLowerCase().includes(q) ||
            it.detail.toLowerCase().includes(q) ||
            it.source.toLowerCase().includes(q) ||
            it.author.toLowerCase().includes(q) ||
            it.badge.toLowerCase().includes(q)
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [archive, recordTab, searchText]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="border-b border-[#C4C9D4]/25 pb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#E5E7EB] mb-1">
            <Crown className="w-4 h-4 text-[#EAECEF]" />
            <span>YÜKSEK KONSEY MERKEZİ</span>
          </div>
          <h2 className="font-serif text-3xl font-semibold text-white">
            {centerTab === 'archive'
              ? 'Yüksek Konsey Arşivi'
              : centerTab === 'room'
                ? 'Konsey Sohbet ve Sesli Toplantı'
                : 'Toplantı Geçmişi ve Kayıtlar'}
          </h2>
          <p className="text-sm text-[#B8BDC7] mt-1">
            {centerTab === 'archive'
              ? 'Yalnızca kurulların ve birimlerin yüklediği raporlar, satışlar, gelişmeler, mali kayıtlar ve belgeler burada toplanır; birim, kurul veya tümünü toplu olarak indirebilirsiniz.'
              : 'Yalnızca Yüksek Konsey mensupları ve yetkilendirilen üyelerin erişebildiği gizli yazışma, canlı sesli görüşme ve aylık toplantı arşivi.'}
          </p>
        </div>

        {centerTab === 'archive' && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
          >
            <option value="all">Tüm Dönemler</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={downloadingKey !== null}
            onClick={() =>
              handleDownload('pdf', { label: 'Tum_Kurullar_Toplu', key: 'bulk-pdf' })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>
              {downloadingKey === 'bulk-pdf' ? 'Hazırlanıyor...' : 'Tümünü Toplu PDF İndir'}
            </span>
          </button>

          <button
            type="button"
            disabled={downloadingKey !== null}
            onClick={() =>
              handleDownload('zip', { label: 'Tum_Kurullar_Toplu', key: 'bulk-zip' })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0B090E] hover:bg-[#17131E] text-white border border-[#C4C9D4]/35 hover:border-white cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>
              {downloadingKey === 'bulk-zip' ? 'Hazırlanıyor...' : 'Tümünü Ekli ZIP İndir'}
            </span>
          </button>
        </div>
        )}
      </div>

      {/* Primary Section Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setCenterTab('archive')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition cursor-pointer ${
            centerTab === 'archive'
              ? 'bg-[#EAECEF] text-[#09080C]'
              : 'border border-[#C4C9D4]/30 bg-[#0B090E] text-[#E5E7EB] hover:border-white'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          <span>Konsey Arşivi</span>
        </button>
        <button
          type="button"
          onClick={() => setCenterTab('room')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition cursor-pointer ${
            centerTab === 'room'
              ? 'bg-[#EAECEF] text-[#09080C]'
              : 'border border-[#C4C9D4]/30 bg-[#0B090E] text-[#E5E7EB] hover:border-white'
          }`}
        >
          <PhoneCall className="w-3.5 h-3.5" />
          <span>Konsey Sohbet &amp; Sesli Toplantı</span>
        </button>
        <button
          type="button"
          onClick={() => setCenterTab('history')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition cursor-pointer ${
            centerTab === 'history'
              ? 'bg-[#EAECEF] text-[#09080C]'
              : 'border border-[#C4C9D4]/30 bg-[#0B090E] text-[#E5E7EB] hover:border-white'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Toplantı Geçmişi &amp; Kayıtlar</span>
        </button>
      </div>

      {centerTab !== 'archive' ? (
        <HighCouncilRoomView
          currentUser={currentUser}
          directory={directory}
          initialTab={centerTab === 'history' ? 'history' : 'room'}
          hideInnerTabs
        />
      ) : (
        <>

      {error && (
        <div className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-950/50 text-xs text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl border border-emerald-500/40 bg-emerald-950/50 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      {/* Scope Selector & Custom Download Bar */}
      <div className="border border-[#C4C9D4]/30 bg-[#0E0C12] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs text-[#D1D5DB] font-semibold">
              KAPSAM SEÇİMİ VE ÖZEL İNDİRME
            </div>
            <div className="font-serif text-xl font-semibold text-white mt-0.5">
              {archive?.scopeLabel || 'Tüm Kurullar ve Birimler'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedCouncilId ?? ''}
              onChange={(e) => {
                const cid = e.target.value || null;
                setSelectedCouncilId(cid);
                setSelectedUnitId(null);
              }}
              className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              <option value="">Tüm Kurullar</option>
              {councilStats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.counts.total})
                </option>
              ))}
            </select>

            <select
              value={selectedUnitId ?? ''}
              onChange={(e) => {
                const uid = e.target.value || null;
                setSelectedUnitId(uid);
                if (uid) {
                  const found = councilStats.find((c) => c.units.some((u) => u.id === uid));
                  if (found) setSelectedCouncilId(found.id);
                }
              }}
              className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              <option value="">Tüm Birimler</option>
              {availableUnitsForDropdown.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.counts.total})
                </option>
              ))}
            </select>

            {(selectedCouncilId || selectedUnitId) && (
              <>
                <button
                  type="button"
                  disabled={downloadingKey !== null}
                  onClick={() =>
                    handleDownload('pdf', {
                      councilId: selectedCouncilId,
                      unitId: selectedUnitId,
                      label: archive?.scopeLabel || 'Secili_Kapsam',
                      key: 'scoped-pdf',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>
                    {selectedUnitId ? 'Bu Birimi PDF İndir' : 'Bu Kurulu PDF İndir'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={downloadingKey !== null}
                  onClick={() =>
                    handleDownload('zip', {
                      councilId: selectedCouncilId,
                      unitId: selectedUnitId,
                      label: archive?.scopeLabel || 'Secili_Kapsam',
                      key: 'scoped-zip',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#0B090E] hover:bg-[#17131E] text-white border border-[#C4C9D4]/35 hover:border-white cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>
                    {selectedUnitId ? 'Bu Birimi ZIP İndir' : 'Bu Kurulu ZIP İndir'}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Summary Counters */}
        {archive && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="p-3 rounded-lg border border-[#C4C9D4]/20 bg-[#070609]">
              <div className="text-[#B8BDC7]">Gelişmeler</div>
              <div className="font-mono tabular-nums text-lg text-white mt-0.5">
                {archive.developments.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#C4C9D4]/20 bg-[#070609]">
              <div className="text-[#B8BDC7]">Satışlar</div>
              <div className="font-mono tabular-nums text-lg text-white mt-0.5">
                {archive.sales.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#C4C9D4]/20 bg-[#070609]">
              <div className="text-[#B8BDC7]">Denetim &amp; Tutanak</div>
              <div className="font-mono tabular-nums text-lg text-white mt-0.5">
                {archive.auditReports.length + archive.auditMinutes.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#C4C9D4]/20 bg-[#070609]">
              <div className="text-[#B8BDC7]">İstihbarat &amp; Acil</div>
              <div className="font-mono tabular-nums text-lg text-white mt-0.5">
                {archive.intelligenceReports.length + archive.emergencies.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#C4C9D4]/20 bg-[#070609]">
              <div className="text-[#B8BDC7]">Mali &amp; Stok</div>
              <div className="font-mono tabular-nums text-lg text-white mt-0.5">
                {archive.financialEntries.length + archive.inventoryItems.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#C4C9D4]/20 bg-[#070609]">
              <div className="text-[#B8BDC7]">Arşiv &amp; Ek Dosyalar</div>
              <div className="font-mono tabular-nums text-lg text-white mt-0.5">
                {archive.archiveDocuments.length + archive.files.length}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Councils Direct Access & Per-Council / Per-Unit Download Directory */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-serif text-xl font-semibold text-white">
            Kurullar ve Birimler — Doğrudan Giriş ve Ayrı İndirme
          </h3>
          {(selectedCouncilId || selectedUnitId) && (
            <button
              type="button"
              onClick={() => {
                setSelectedCouncilId(null);
                setSelectedUnitId(null);
              }}
              className="text-xs text-[#E5E7EB] hover:text-white hover:underline cursor-pointer"
            >
              Tüm Kurulları Göster
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {councilStats
            .filter((c) => (!selectedCouncilId ? true : c.id === selectedCouncilId))
            .map((c) => (
              <div
                key={c.id}
                className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#D1D5DB]">
                      <Building2 className="w-3.5 h-3.5" />
                      <span>{c.chair_role_title}</span>
                    </div>
                    <h4 className="font-serif text-xl font-semibold text-white mt-0.5">
                      {c.name}
                    </h4>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCouncilId(c.id);
                        setSelectedUnitId(null);
                      }}
                      className="px-2.5 py-1 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
                    >
                      Arşivde Filtrele
                    </button>
                    {onOpenCouncil && (
                      <button
                        type="button"
                        onClick={() => onOpenCouncil(c.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] cursor-pointer"
                        title="Kurul Paneline Doğrudan Gir"
                      >
                        <span>Kurula Gir</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={downloadingKey !== null}
                      onClick={() =>
                        handleDownload('pdf', {
                          councilId: c.id,
                          label: c.name,
                          key: `c-pdf-${c.id}`,
                        })
                      }
                      className="px-2.5 py-1 text-xs rounded-lg border border-[#C4C9D4]/35 bg-[#0B090E] text-[#EAECEF] hover:border-white cursor-pointer"
                    >
                      Kurul PDF
                    </button>
                    <button
                      type="button"
                      disabled={downloadingKey !== null}
                      onClick={() =>
                        handleDownload('zip', {
                          councilId: c.id,
                          label: c.name,
                          key: `c-zip-${c.id}`,
                        })
                      }
                      className="px-2.5 py-1 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] text-[#D1D5DB] hover:border-white cursor-pointer"
                    >
                      Kurul ZIP
                    </button>
                  </div>
                </div>

                {/* Units inside this council */}
                <div className="divide-y divide-[#C4C9D4]/15 border border-[#C4C9D4]/20 rounded-lg bg-[#070609]">
                  {c.units.map((u) => (
                    <div
                      key={u.id}
                      className={`px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                        selectedUnitId === u.id ? 'bg-[#17131E]' : ''
                      }`}
                    >
                      <div>
                        <div className="font-medium text-white">{u.name}</div>
                        <div className="text-[11px] text-[#9CA3AF] font-mono tabular-nums">
                          Toplam {u.counts.total} kayıt · {u.counts.sales} satış ·{' '}
                          {u.counts.reports} rapor · {u.counts.files} dosya
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCouncilId(c.id);
                            setSelectedUnitId(u.id);
                          }}
                          className="px-2 py-1 rounded border border-[#C4C9D4]/30 bg-[#0E0C12] text-white hover:border-white cursor-pointer"
                        >
                          Göster
                        </button>
                        {onOpenUnit && (
                          <button
                            type="button"
                            onClick={() => onOpenUnit(u.id)}
                            className="px-2 py-1 rounded border border-[#C4C9D4]/30 bg-[#0E0C12] text-[#D1D5DB] hover:text-white cursor-pointer"
                            title="Birim Paneline Gir"
                          >
                            Gir
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={downloadingKey !== null}
                          onClick={() =>
                            handleDownload('pdf', {
                              councilId: c.id,
                              unitId: u.id,
                              label: u.name,
                              key: `u-pdf-${u.id}`,
                            })
                          }
                          className="px-2 py-1 rounded bg-[#EAECEF] hover:bg-white text-[#09080C] font-semibold cursor-pointer"
                        >
                          PDF
                        </button>
                        <button
                          type="button"
                          disabled={downloadingKey !== null}
                          onClick={() =>
                            handleDownload('zip', {
                              councilId: c.id,
                              unitId: u.id,
                              label: u.name,
                              key: `u-zip-${u.id}`,
                            })
                          }
                          className="px-2 py-1 rounded border border-[#C4C9D4]/35 bg-[#0E0C12] text-[#E5E7EB] hover:border-white cursor-pointer"
                        >
                          ZIP
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
        </div>
      </div>

      {/* Operational Records Inspector */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'Tüm Kayıtlar'],
                ['developments', 'Gelişmeler'],
                ['sales', 'Satışlar'],
                ['reports', 'Denetim & Tutanak'],
                ['finance_stock', 'Mali & Stok'],
                ['intel', 'İstihbarat & Acil'],
                ['docs_files', 'Belgeler & Dosyalar'],
              ] as Array<[RecordTab, string]>
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setRecordTab(tabKey)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                  recordTab === tabKey
                    ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                    : 'bg-[#0B090E] border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {recordTab === 'sales' && archive && archive.sales.length > 0 && (
              <button
                type="button"
                disabled={downloadingKey !== null}
                onClick={() => handleDownloadSalesZip()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>
                  {downloadingKey === 'sales-zip'
                    ? 'Hazırlanıyor...'
                    : 'Satışları Ayrı Belge İndir (ZIP)'}
                </span>
              </button>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Rapor, satış, ürün veya dosya ara..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF] w-64"
              />
            </div>
          </div>
        </div>

        {unifiedRecords.length === 0 ? (
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#9CA3AF]">
            <Layers className="w-6 h-6 mx-auto mb-2 opacity-50" />
            Seçili kapsama ve filtrelere uygun birim veya kurul kaydı bulunamadı.
          </div>
        ) : (
          <div className="space-y-3">
            {unifiedRecords.map((item) => {
              const cardTone = item.isDeleted
                ? item.deleteKind === 'refund'
                  ? 'border-amber-500/45 bg-amber-950/20'
                  : item.deleteKind === 'mistake'
                    ? 'border-purple-400/45 bg-purple-950/25'
                    : 'border-rose-500/40 bg-rose-950/20'
                : item.isCompleted
                  ? 'border-emerald-500/40 bg-emerald-950/15'
                  : item.isOverdue
                    ? 'border-amber-500/50 bg-amber-950/15'
                    : 'border-[#C4C9D4]/25 bg-[#0E0C12]';
              const badgeTone = item.isDeleted
                ? item.deleteKind === 'refund'
                  ? 'bg-amber-950/60 border border-amber-500/45 text-amber-100'
                  : item.deleteKind === 'mistake'
                    ? 'bg-purple-950/65 border border-purple-400/45 text-purple-100'
                    : 'bg-rose-950/60 border border-rose-500/40 text-rose-200'
                : item.isCompleted
                  ? 'bg-emerald-950/60 border border-emerald-500/45 text-emerald-200'
                  : item.isOverdue
                    ? 'bg-amber-950/60 border border-amber-500/45 text-amber-100'
                    : 'bg-[#17131E] border border-[#C4C9D4]/30 text-[#EAECEF]';
              const noteTone =
                item.deleteKind === 'refund'
                  ? 'text-amber-100 bg-amber-950/40 border-amber-500/40'
                  : item.deleteKind === 'mistake'
                    ? 'text-purple-100 bg-purple-950/40 border-purple-400/40'
                    : 'text-rose-200 bg-rose-950/35 border-rose-500/35';
              return (
              <div
                key={item.uid}
                className={`border rounded-xl p-4 space-y-1.5 ${cardTone}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8BDC7]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${badgeTone}`}>
                      {item.badge}
                    </span>
                    <span className="text-[#D1D5DB]">{item.source}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums text-[#D1D5DB]">
                    <span className="mr-1">
                      {item.date} · {item.author}
                    </span>
                    {item.saleRecord && (
                      <>
                        {canEditSales && !item.isDeleted && (
                          <button
                            type="button"
                            disabled={downloadingKey !== null}
                            onClick={() =>
                              handleToggleSaleComplete(item.saleRecord!, !item.isCompleted)
                            }
                            className={
                              item.isCompleted
                                ? 'inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-sans font-semibold rounded-md border border-[#C4C9D4]/35 bg-[#0B090E] hover:border-white text-[#E5E7EB] cursor-pointer whitespace-nowrap disabled:opacity-60'
                                : 'inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-sans font-semibold rounded-md border border-emerald-400/60 bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer whitespace-nowrap disabled:opacity-60'
                            }
                          >
                            {item.isCompleted ? (
                              <>
                                <RotateCcw className="w-3 h-3" />
                                <span>Geri Al</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Tamamlandı</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={downloadingKey !== null}
                          onClick={() => handleDownloadSalePdf(item.saleRecord!)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-sans font-semibold rounded-md bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer whitespace-nowrap disabled:opacity-60"
                        >
                          <Download className="w-3 h-3" />
                          <span>
                            {downloadingKey === `sale-pdf-${item.saleRecord.id}`
                              ? 'İndiriliyor...'
                              : 'Satış Belgesi (PDF)'}
                          </span>
                        </button>
                        {canEditSales && !item.isDeleted && (
                          <>
                            {item.saleRecord.id && item.saleRecord.council_id && item.saleRecord.unit_id && (
                              <button
                                type="button"
                                disabled={downloadingKey !== null}
                                onClick={() => setSaleToEdit(item.saleRecord!)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-sans font-semibold rounded-md border border-[#C4C9D4]/45 bg-[#0B090E] hover:border-white hover:bg-[#17131E] text-white cursor-pointer whitespace-nowrap disabled:opacity-60"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Düzenle</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={downloadingKey !== null}
                              onClick={() => openSaleAction(item.saleRecord!, 'refund')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-sans font-semibold rounded-md border border-amber-500/50 bg-amber-950/50 hover:bg-amber-900/70 text-amber-100 cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>İptal / İade</span>
                            </button>
                            <button
                              type="button"
                              disabled={downloadingKey !== null}
                              onClick={() => openSaleAction(item.saleRecord!, 'mistake')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-sans font-semibold rounded-md border border-purple-400/50 bg-purple-950/60 hover:bg-purple-900/75 text-purple-100 cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              <AlertCircle className="w-3 h-3" />
                              <span>Hatalı Satış</span>
                            </button>
                            <button
                              type="button"
                              disabled={downloadingKey !== null}
                              onClick={() => openSaleAction(item.saleRecord!, 'delete')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-sans font-semibold rounded-md border border-rose-500/50 bg-rose-950/55 hover:bg-rose-900/75 text-rose-100 cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Satış Sil</span>
                            </button>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <div className={`font-serif text-lg font-semibold ${item.isDeleted ? 'text-rose-100 line-through' : 'text-white'}`}>
                  {item.title}
                </div>
                {item.statusNote && (
                  <div
                    className={`text-[11px] border rounded-lg px-2.5 py-1.5 flex items-center gap-1.5 ${
                      item.isCompleted
                        ? 'text-emerald-200 bg-emerald-950/35 border-emerald-500/35'
                        : 'text-amber-100 bg-amber-950/40 border-amber-500/40'
                    }`}
                  >
                    {item.isCompleted ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{item.statusNote}</span>
                  </div>
                )}
                {item.deleteNote && (
                  <div className={`text-[11px] border rounded-lg px-2.5 py-1.5 ${noteTone}`}>
                    {item.deleteNote}
                  </div>
                )}
                {item.detail && <p className="text-xs text-[#E5E7EB]">{item.detail}</p>}
                {item.attachments && item.attachments.length > 0 && (
                  <AttachmentList attachments={item.attachments} />
                )}
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sale Action Modal (Satış Sil / İptal / İade / Hatalı Satış) */}
      {saleToAction && (() => {
        const activeMeta = SALE_ARCHIVE_META[saleActionKind];
        const confirmBtnClass =
          saleActionKind === 'refund'
            ? 'bg-amber-600 hover:bg-amber-500 text-white'
            : saleActionKind === 'mistake'
              ? 'bg-purple-700 hover:bg-purple-600 text-white'
              : 'bg-rose-700 hover:bg-rose-600 text-white';
        const modalBorderClass =
          saleActionKind === 'refund'
            ? 'border-amber-500/45'
            : saleActionKind === 'mistake'
              ? 'border-purple-400/45'
              : 'border-rose-500/45';
        return (
          <div
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setSaleToAction(null)}
          >
            <form
              onSubmit={handleConfirmSaleAction}
              onClick={(e) => e.stopPropagation()}
              className={`max-w-md w-full bg-[#0E0C12] border ${modalBorderClass} rounded-xl p-6 space-y-4 shadow-2xl`}
            >
              <div className="space-y-1">
                <h4 className="font-serif text-xl font-semibold text-white">
                  {activeMeta.modalTitle}
                </h4>
                <p className="text-xs text-[#D1D5DB]">
                  <span className="text-white font-semibold">{saleToAction.item_name || 'Satış'}</span> ({saleToAction.quantity || 1} adet · {formatCurrency(Number(saleToAction.amount_received || 0))} · Müşteri: {saleToAction.customer_name || '-'})
                </p>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['refund', 'mistake', 'delete'] as SaleArchiveKind[]).map((k) => {
                  const kMeta = SALE_ARCHIVE_META[k];
                  const selected = saleActionKind === k;
                  const selClass =
                    k === 'refund'
                      ? selected
                        ? 'bg-amber-600/90 border-amber-300 text-white font-semibold'
                        : 'bg-[#070609] border-[#C4C9D4]/25 text-amber-200 hover:border-amber-400/60'
                      : k === 'mistake'
                        ? selected
                          ? 'bg-purple-700/90 border-purple-300 text-white font-semibold'
                          : 'bg-[#070609] border-[#C4C9D4]/25 text-purple-200 hover:border-purple-400/60'
                        : selected
                          ? 'bg-rose-700/90 border-rose-300 text-white font-semibold'
                          : 'bg-[#070609] border-[#C4C9D4]/25 text-rose-200 hover:border-rose-400/60';
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSaleActionKind(k)}
                      className={`px-2 py-2 text-[11px] rounded-lg border transition-colors cursor-pointer ${selClass}`}
                    >
                      {kMeta.buttonLabel}
                    </button>
                  );
                })}
              </div>
              <div className="rounded-lg border border-amber-500/35 bg-amber-950/30 p-3 text-[11px] text-amber-100 leading-relaxed">
                Bu satış aktif satış toplamından çıkarılır; işlem türü ve gerekçesi{' '}
                <span className="font-semibold">Sistem Hareketleri</span> bölümünde ve arşivde kalıcı
                olarak görünür.
                {saleToAction.inventory_id &&
                  ' Bağlı ürün stoğu otomatik olarak geri iade edilecektir.'}
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">
                  Açıklama / Sebep (Opsiyonel)
                </label>
                <textarea
                  rows={2}
                  value={saleActionReason}
                  onChange={(e) => setSaleActionReason(e.target.value)}
                  placeholder={activeMeta.placeholder}
                  maxLength={400}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSaleToAction(null)}
                  className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] text-white hover:border-white cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={downloadingKey !== null}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60 ${confirmBtnClass}`}
                >
                  {saleActionKind === 'refund' ? (
                    <RotateCcw className="w-3.5 h-3.5" />
                  ) : saleActionKind === 'mistake' ? (
                    <AlertCircle className="w-3.5 h-3.5" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {downloadingKey === `sale-act-${saleToAction.id}`
                      ? 'İşleniyor...'
                      : activeMeta.confirmLabel}
                  </span>
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {saleToEdit && saleToEdit.id && saleToEdit.council_id && saleToEdit.unit_id && (
        <SaleEditModal
          sale={
            saleToEdit as Partial<SaleRecord> & {
              id: string;
              council_id: string;
              unit_id: string;
            }
          }
          currentUser={currentUser}
          onClose={() => setSaleToEdit(null)}
          onSaved={async (updatedName) => {
            setSaleToEdit(null);
            await loadArchive();
            setNotice(`"${updatedName}" satış kaydı başarıyla güncellendi.`);
          }}
        />
      )}
        </>
      )}
    </div>
  );
};
