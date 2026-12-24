import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FilePlus2,
  Package,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  adjustInventoryItem,
  checkAndSendOverdueSaleReminders,
  createAuditMinute,
  createAuditReport,
  createDevelopment,
  createFinancialEntry,
  createIntelligenceReport,
  createInventoryItem,
  createSale,
  exportSalesZip,
  exportSingleSalePdf,
  formatCurrency,
  getSaleOverdueStatus,
  getScopeRank,
  hasUnitAuditPermission,
  isRestrictedUnitMember,
  listAuditReports,
  listAssignedMarketingGoals,
  listDevelopments,
  listFinancialEntries,
  listIntelligenceReports,
  listInventory,
  listMarketingData,
  listSales,
  parseSaleArchiveInfo,
  publishEmergencyBroadcast,
  replyAuditReport,
  reviseFinancialEntry,
  SALE_ARCHIVE_META,
  sendCorrespondence,
  softDeleteSale,
  toggleSaleCompleted,
  updateSaleShipping,
  type SaleArchiveKind,
} from '../lib/portalStore';
import type {
  AuditReport,
  Council,
  DevelopmentRecord,
  DirectoryUser,
  FileAttachment,
  FinancialEntry,
  IntelligenceReport,
  InventoryHistoryEntry,
  InventoryItem,
  MarketingGoal,
  MarketingStrategy,
  PortalUser,
  SaleRecord,
  ShippingStatus,
  Unit,
} from '../types/portal';
import { formatPeriodMonthTR, TURKEY_PROVINCES, TURKISH_MONTHS } from '../lib/turkeyProvinces';
import { AttachmentList, AttachmentUploader } from './AttachmentField';
import { DirectiveComposer } from './DirectiveComposer';
import { MarketingWorkspacePanel } from './MarketingWorkspacePanel';
import { SaleEditModal } from './SaleEditModal';

interface UnitWorkspaceProps {
  unit: Unit;
  councils: Council[];
  units: Unit[];
  directory?: DirectoryUser[];
  currentUser: PortalUser;
  readOnly?: boolean;
  onDataChanged?: () => void;
}

const SHIPPING_STATUSES: ShippingStatus[] = [
  'Yeni sipariş',
  'Hazırlanıyor',
  'Kargo bekliyor',
  'Kargoya verildi',
  'Tamamlandı',
];

export const UnitWorkspace: React.FC<UnitWorkspaceProps> = ({
  unit,
  councils,
  units,
  directory = [],
  currentUser,
  readOnly = false,
  onDataChanged,
}) => {
  const isRestrictedMember = isRestrictedUnitMember(currentUser);
  const canViewAuditExtension = isRestrictedMember && hasUnitAuditPermission(currentUser);
  const effectiveReadOnly = readOnly || isRestrictedMember;

  const canEdit =
    !effectiveReadOnly &&
    (currentUser.scope === 'top_executive' ||
      (currentUser.scope === 'unit_head' && currentUser.unit_id === unit.id));

  const canToggleSaleCompletion =
    !isRestrictedMember &&
    (currentUser.scope === 'top_executive' ||
      (currentUser.scope === 'unit_head' && currentUser.unit_id === unit.id) ||
      (currentUser.scope === 'council_chair' && currentUser.council_id === unit.council_id));

  const panelType = unit.panel_type;
  const todayStr = new Date().toISOString().slice(0, 10);
  const currentMonth = todayStr.slice(0, 7);

  // Common feedback
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Developments state
  const [developments, setDevelopments] = useState<DevelopmentRecord[]>([]);
  const [devTitle, setDevTitle] = useState('');
  const [devDesc, setDevDesc] = useState('');
  const [devBody, setDevBody] = useState('');
  const [devDate, setDevDate] = useState(todayStr);
  const [devAttachments, setDevAttachments] = useState<FileAttachment[]>([]);

  // Sales & Inventory state
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [saleViewFilter, setSaleViewFilter] = useState<'active' | 'pending' | 'archived'>('active');
  const [saleToDelete, setSaleToDelete] = useState<SaleRecord | null>(null);
  const [saleToEdit, setSaleToEdit] = useState<SaleRecord | null>(null);
  const [deleteSaleKind, setDeleteSaleKind] = useState<SaleArchiveKind>('delete');
  const [deleteSaleReason, setDeleteSaleReason] = useState('');
  const [downloadingSaleKey, setDownloadingSaleKey] = useState<string | null>(null);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [invHistory, setInvHistory] = useState<InventoryHistoryEntry[]>([]);

  // Inventory form
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState('');
  const [prodQty, setProdQty] = useState(1);
  const [prodPrice, setProdPrice] = useState(0);
  const [prodDate, setProdDate] = useState(todayStr);
  const [prodDesc, setProdDesc] = useState('');
  const [prodAttachments, setProdAttachments] = useState<FileAttachment[]>([]);

  // Sale form
  const [selectedInvId, setSelectedInvId] = useState<string>('');
  const [saleItemName, setSaleItemName] = useState('');
  const [saleQty, setSaleQty] = useState(1);
  const [saleCustomer, setSaleCustomer] = useState('');
  const [saleCustomerInfo, setSaleCustomerInfo] = useState('');
  const [saleListedPrice, setSaleListedPrice] = useState(0);
  const [saleAmount, setSaleAmount] = useState(0);
  const [saleDate, setSaleDate] = useState(todayStr);
  const [saleAppDate, setSaleAppDate] = useState('');
  const [saleAppTime, setSaleAppTime] = useState('');
  const [saleDesc, setSaleDesc] = useState('');
  const [saleProductType, setSaleProductType] = useState<'fiziki' | 'dijital' | 'hizmet'>(
    panelType === 'store' ? 'fiziki' : 'hizmet'
  );
  const [shipDueDate, setShipDueDate] = useState('');
  const [shipStatus, setShipStatus] = useState<ShippingStatus>('Yeni sipariş');
  const [isShipped, setIsShipped] = useState(false);
  const [shippedAt, setShippedAt] = useState('');
  const [trackingNo, setTrackingNo] = useState('');
  const [saleIsCompleted, setSaleIsCompleted] = useState(false);
  const [saleAttachments, setSaleAttachments] = useState<FileAttachment[]>([]);

  // Audit & Minutes state
  const [auditReports, setAuditReports] = useState<AuditReport[]>([]);
  const [auditTitle, setAuditTitle] = useState('');
  const [auditDate, setAuditDate] = useState(todayStr);
  const [auditDesc, setAuditDesc] = useState('');
  const [auditBody, setAuditBody] = useState('');
  const [auditAttachments, setAuditAttachments] = useState<FileAttachment[]>([]);
  const [activeReportModal, setActiveReportModal] = useState<AuditReport | null>(null);
  const [replyTexts, setReplyTexts] = useState<Record<string, string>>({});
  const [minuteReportId, setMinuteReportId] = useState<string | null>(null);
  const [minuteTitle, setMinuteTitle] = useState('');
  const [minuteDate, setMinuteDate] = useState(todayStr);
  const [minuteBody, setMinuteBody] = useState('');
  const [minuteAttachments, setMinuteAttachments] = useState<FileAttachment[]>([]);

  // Marketing state
  const [goals, setGoals] = useState<MarketingGoal[]>([]);
  const [strategies, setStrategies] = useState<MarketingStrategy[]>([]);
  const [assignedGoals, setAssignedGoals] = useState<MarketingGoal[]>([]);

  // Budget state
  const [allFinanceEntries, setAllFinanceEntries] = useState<FinancialEntry[]>([]);
  const [budgetViewMode, setBudgetViewMode] = useState<'monthly' | 'yearly'>('monthly');
  const [budgetYear, setBudgetYear] = useState<string>(currentMonth.slice(0, 4));
  const [budgetMonth, setBudgetMonth] = useState<string>(currentMonth.slice(5, 7));
  const [budgetSourceFilter, setBudgetSourceFilter] = useState<
    'all' | 'manual' | 'sale' | 'sale_refund' | 'province_event' | 'province_event_refund'
  >('all');
  const [incSource, setIncSource] = useState('');
  const [incDesc, setIncDesc] = useState('');
  const [incAmount, setIncAmount] = useState(0);
  const [incDate, setIncDate] = useState(todayStr);
  const [incCouncilId, setIncCouncilId] = useState<string>('');
  const [incUnitId, setIncUnitId] = useState<string>('');
  const [incProvinceCode, setIncProvinceCode] = useState<string>('');
  const [incAttachments, setIncAttachments] = useState<FileAttachment[]>([]);

  const [expPlace, setExpPlace] = useState('');
  const [expCategory, setExpCategory] = useState('');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState(0);
  const [expDate, setExpDate] = useState(todayStr);
  const [expCouncilId, setExpCouncilId] = useState<string>('');
  const [expUnitId, setExpUnitId] = useState<string>('');
  const [expProvinceCode, setExpProvinceCode] = useState<string>('');
  const [expAttachments, setExpAttachments] = useState<FileAttachment[]>([]);

  const [editingEntry, setEditingEntry] = useState<FinancialEntry | null>(null);
  const [editAmount, setEditAmount] = useState(0);
  const [editSource, setEditSource] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editReason, setEditReason] = useState('');

  // Intelligence & Crisis state
  const [intelReports, setIntelReports] = useState<IntelligenceReport[]>([]);
  const [crisisInbox, setCrisisInbox] = useState<IntelligenceReport[]>([]);
  const [intelTitle, setIntelTitle] = useState('');
  const [intelDate, setIntelDate] = useState(todayStr);
  const [intelBody, setIntelBody] = useState('');
  const [sendToCrisis, setSendToCrisis] = useState(false);
  const [sendToChair, setSendToChair] = useState(false);
  const [intelAttachments, setIntelAttachments] = useState<FileAttachment[]>([]);

  // Emergency broadcast composer (Crisis unit)
  const [emTitle, setEmTitle] = useState('');
  const [emBody, setEmBody] = useState('');
  const [emAttachments, setEmAttachments] = useState<FileAttachment[]>([]);

  // Unit-to-chair private note
  const [chairMsgTitle, setChairMsgTitle] = useState('');
  const [chairMsgBody, setChairMsgBody] = useState('');
  const [chairMsgAttachments, setChairMsgAttachments] = useState<FileAttachment[]>([]);

  const defaultTab = useMemo(() => {
    if (panelType === 'audit') return 'audit_reports';
    if (panelType === 'executive_minutes') return 'exec_reports';
    if (panelType === 'budget') return 'budget_ledger';
    if (panelType === 'intel_internal' || panelType === 'intel_external') return 'intel_reports';
    if (panelType === 'crisis') return 'crisis_inbox';
    return 'developments';
  }, [panelType]);

  const [activeTab, setActiveTab] = useState(defaultTab);
  useEffect(() => {
    setActiveTab(defaultTab);
    setNotice(null);
  }, [unit.id, defaultTab]);

  const loadAll = useCallback(async () => {
    try {
      if (['advisory', 'academy', 'library', 'deck', 'store', 'marketing'].includes(panelType)) {
        const devs = await listDevelopments(currentUser, { unitId: unit.id });
        setDevelopments(devs);
      }
      if (['advisory', 'academy', 'library', 'deck', 'store'].includes(panelType)) {
        const sList = await listSales(currentUser, unit.id);
        setSales(sList);
        const hasUnremindedOverdue = sList.some(
          (s) =>
            Number(s.is_archived || 0) === 0 &&
            Number(s.is_completed || 0) === 0 &&
            !s.reminder_sent_at &&
            getSaleOverdueStatus(s).overdue
        );
        if (hasUnremindedOverdue) {
          void checkAndSendOverdueSaleReminders(currentUser, sList).then((sent) => {
            if (sent > 0) {
              listSales(currentUser, unit.id)
                .then((refreshed) => setSales(refreshed))
                .catch(() => {});
              onDataChanged?.();
            }
          });
        }
      }
      if (panelType === 'store') {
        const inv = await listInventory(currentUser, unit.id);
        setInventory(inv.items);
        setInvHistory(inv.history);
      }
      if (panelType === 'audit' || panelType === 'executive_minutes' || canViewAuditExtension) {
        const reps = await listAuditReports(currentUser);
        setAuditReports(reps);
      }
      if (panelType === 'marketing') {
        const mkt = await listMarketingData(currentUser, unit.id, unit.council_id);
        setGoals(mkt.goals);
        setStrategies(mkt.strategies);
        setAssignedGoals([]);
      } else {
        try {
          const ag = await listAssignedMarketingGoals(currentUser, unit.id, unit.council_id);
          setAssignedGoals(ag);
        } catch {
          setAssignedGoals([]);
        }
      }
      if (panelType === 'budget') {
        const fin = await listFinancialEntries(currentUser, unit.id, unit.council_id, 'all');
        setAllFinanceEntries(fin.allEntries);
      }
      if (['intel_internal', 'intel_external', 'crisis'].includes(panelType)) {
        const ir = await listIntelligenceReports(currentUser, { unitId: unit.id });
        setIntelReports(ir);
        if (panelType === 'crisis') {
          const inbox = await listIntelligenceReports(currentUser, { inbox: 'crisis' });
          setCrisisInbox(inbox);
        }
      }
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Veriler yüklenemedi.',
      });
    }
  }, [currentUser, unit.id, unit.council_id, panelType, canViewAuditExtension]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const showSuccess = (text: string) => {
    setNotice({ type: 'ok', text });
    onDataChanged?.();
  };

  const showError = (err: unknown) => {
    setNotice({ type: 'err', text: err instanceof Error ? err.message : 'İşlem başarısız.' });
  };

  // Handlers
  const handleCreateDevelopment = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await createDevelopment(currentUser, unit, {
        title: devTitle,
        description: devDesc,
        body_text: devBody,
        event_date: devDate,
        attachment_ids: devAttachments.map((a) => a.id),
      });
      setDevTitle('');
      setDevDesc('');
      setDevBody('');
      setDevAttachments([]);
      await loadAll();
      showSuccess('Gelişme kaydedildi ve Yüksek Konsey arşivine aktarıldı.');
    } catch (err) {
      showError(err);
    }
  };

  const handleCreateInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await createInventoryItem(currentUser, unit, {
        product_name: prodName,
        category: prodCategory,
        stock_quantity: prodQty,
        unit_price: prodPrice,
        entry_date: prodDate,
        description: prodDesc,
        attachment_ids: prodAttachments.map((a) => a.id),
      });
      setProdName('');
      setProdCategory('');
      setProdQty(1);
      setProdPrice(0);
      setProdDesc('');
      setProdAttachments([]);
      await loadAll();
      showSuccess('Ürün stoğu kaydedildi.');
    } catch (err) {
      showError(err);
    }
  };

  const handleCreateSale = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      const matchedItem = selectedInvId
        ? inventory.find((item) => item.id === selectedInvId) || null
        : null;
      await createSale(currentUser, unit, {
        inventory_item: matchedItem,
        item_name: saleItemName,
        quantity: saleQty,
        customer_name: saleCustomer,
        customer_info: saleCustomerInfo,
        listed_price: saleListedPrice || saleAmount,
        amount_received: saleAmount,
        sale_date: saleDate,
        appointment_date: saleAppDate || '',
        appointment_time: saleAppTime || '',
        description: saleDesc,
        product_type: panelType === 'store' ? saleProductType : 'hizmet',
        ship_due_date: shipDueDate || '',
        shipping_status: shipStatus,
        is_shipped: isShipped,
        shipped_at: shippedAt || '',
        tracking_number: trackingNo || '',
        is_completed: saleIsCompleted,
        attachment_ids: saleAttachments.map((a) => a.id),
      });
      setSelectedInvId('');
      setSaleItemName('');
      setSaleQty(1);
      setSaleCustomer('');
      setSaleCustomerInfo('');
      setSaleListedPrice(0);
      setSaleAmount(0);
      setSaleAppDate('');
      setSaleAppTime('');
      setSaleDesc('');
      setShipDueDate('');
      setIsShipped(false);
      setShippedAt('');
      setTrackingNo('');
      setSaleIsCompleted(false);
      setSaleAttachments([]);
      await loadAll();
      showSuccess('Satış kaydı oluşturuldu ve stok/arşiv güncellendi.');
    } catch (err) {
      showError(err);
    }
  };

  const handleUpdateShipping = async (
    sale: SaleRecord,
    nextStatus: ShippingStatus,
    checkedShipped: boolean,
    tracking?: string | null
  ) => {
    setNotice(null);
    try {
      await updateSaleShipping(currentUser, sale, {
        shipping_status: nextStatus,
        is_shipped: checkedShipped,
        tracking_number: tracking || undefined,
      });
      await loadAll();
      showSuccess('Sipariş kargo durumu güncellendi.');
    } catch (err) {
      showError(err);
    }
  };

  const handleToggleSaleCompleted = async (sale: SaleRecord, completed: boolean) => {
    setNotice(null);
    setDownloadingSaleKey(`cmp-${sale.id}`);
    try {
      await toggleSaleCompleted(currentUser, sale, completed);
      await loadAll();
      showSuccess(
        completed
          ? `"${sale.item_name}" satış kaydı tamamlandı olarak işaretlendi.`
          : `"${sale.item_name}" satış kaydı tekrar bekliyor durumuna alındı.`
      );
    } catch (err) {
      showError(err);
    } finally {
      setDownloadingSaleKey(null);
    }
  };

  const handleDownloadSalePdf = async (sale: SaleRecord) => {
    setNotice(null);
    setDownloadingSaleKey(`sale-${sale.id}`);
    try {
      await exportSingleSalePdf(currentUser, sale);
      setNotice({
        type: 'ok',
        text: `"${sale.item_name}" satış belgesi PDF olarak indirildi.`,
      });
    } catch (err) {
      showError(err);
    } finally {
      setDownloadingSaleKey(null);
    }
  };

  const handleDownloadAllSalesZip = async () => {
    if (activeSales.length === 0) return;
    setNotice(null);
    setDownloadingSaleKey('all-sales-zip');
    try {
      await exportSalesZip(currentUser, activeSales, unit.name);
      setNotice({
        type: 'ok',
        text: `${activeSales.length} aktif satış kaydı ayrı PDF belgeleri olarak ZIP arşivinde indirildi.`,
      });
    } catch (err) {
      showError(err);
    } finally {
      setDownloadingSaleKey(null);
    }
  };

  const openSaleActionModal = (sale: SaleRecord, kind: SaleArchiveKind) => {
    setSaleToDelete(sale);
    setDeleteSaleKind(kind);
    setDeleteSaleReason('');
  };

  const handleConfirmDeleteSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saleToDelete) return;
    setNotice(null);
    setDownloadingSaleKey(`del-${saleToDelete.id}`);
    try {
      const meta = SALE_ARCHIVE_META[deleteSaleKind];
      const { restoredStock } = await softDeleteSale(
        currentUser,
        saleToDelete,
        deleteSaleReason,
        deleteSaleKind
      );
      const itemName = saleToDelete.item_name;
      setSaleToDelete(null);
      setDeleteSaleReason('');
      await loadAll();
      showSuccess(
        `"${itemName}" satış kaydı "${meta.buttonLabel}" olarak işlendi ve Sistem Hareketlerine kaydedildi.${restoredStock ? ' Bağlı ürün stoğu otomatik iade edildi.' : ''}`
      );
    } catch (err) {
      showError(err);
    } finally {
      setDownloadingSaleKey(null);
    }
  };

  const handleCreateAuditReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await createAuditReport(currentUser, unit, {
        title: auditTitle,
        report_date: auditDate,
        description: auditDesc,
        body_text: auditBody,
        attachment_ids: auditAttachments.map((a) => a.id),
      });
      setAuditTitle('');
      setAuditDesc('');
      setAuditBody('');
      setAuditAttachments([]);
      await loadAll();
      showSuccess('Denetim raporu İcra Birimine, Kurul Başkanına ve Yüksek Konseye gönderildi.');
    } catch (err) {
      showError(err);
    }
  };

  const handleReplyAuditReport = async (report: AuditReport) => {
    const text = (replyTexts[report.id] || '').trim();
    if (!text) return;
    setNotice(null);
    try {
      await replyAuditReport(currentUser, report, text);
      setReplyTexts((prev) => ({ ...prev, [report.id]: '' }));
      await loadAll();
      showSuccess('Rapora yanıt gönderildi.');
    } catch (err) {
      showError(err);
    }
  };

  const handleCreateMinute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!minuteReportId) return;
    const targetReport = auditReports.find((r) => r.id === minuteReportId);
    if (!targetReport) return;
    setNotice(null);
    try {
      await createAuditMinute(currentUser, unit, targetReport, {
        title: minuteTitle,
        minute_date: minuteDate,
        body_text: minuteBody,
        attachment_ids: minuteAttachments.map((a) => a.id),
      });
      setMinuteReportId(null);
      setMinuteTitle('');
      setMinuteBody('');
      setMinuteAttachments([]);
      await loadAll();
      showSuccess('Tutanak oluşturuldu, Denetim Birimi ve Kurul Başkanına iletildi.');
    } catch (err) {
      showError(err);
    }
  };

  const handleAddFinance = async (type: 'gelir' | 'gider', e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      const payload =
        type === 'gelir'
          ? {
              entry_type: 'gelir' as const,
              source_or_place: incSource,
              category: 'Gelir',
              description: incDesc,
              amount: incAmount,
              entry_date: incDate,
              related_council_id: incCouncilId || '',
              related_unit_id: incUnitId || '',
              related_province_code: incProvinceCode || '',
              attachment_ids: incAttachments.map((a) => a.id),
            }
          : {
              entry_type: 'gider' as const,
              source_or_place: expPlace,
              category: expCategory,
              description: expDesc,
              amount: expAmount,
              entry_date: expDate,
              related_council_id: expCouncilId || '',
              related_unit_id: expUnitId || '',
              related_province_code: expProvinceCode || '',
              attachment_ids: expAttachments.map((a) => a.id),
            };
      await createFinancialEntry(currentUser, unit, councils, units, payload);
      if (type === 'gelir') {
        setIncSource('');
        setIncDesc('');
        setIncAmount(0);
        setIncProvinceCode('');
        setIncAttachments([]);
        setBudgetYear(incDate.slice(0, 4));
        setBudgetMonth(incDate.slice(5, 7));
        setBudgetViewMode('monthly');
      } else {
        setExpPlace('');
        setExpCategory('');
        setExpDesc('');
        setExpAmount(0);
        setExpProvinceCode('');
        setExpAttachments([]);
        setBudgetYear(expDate.slice(0, 4));
        setBudgetMonth(expDate.slice(5, 7));
        setBudgetViewMode('monthly');
      }
      await loadAll();
      showSuccess(type === 'gelir' ? 'Gelir kaydı eklendi.' : 'Gider kaydı eklendi.');
    } catch (err) {
      showError(err);
    }
  };

  const handleSaveFinanceRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    setNotice(null);
    try {
      await reviseFinancialEntry(currentUser, editingEntry, {
        source_or_place: editSource,
        category: editCategory,
        description: editDesc,
        amount: editAmount,
        reason: editReason,
      });
      setEditingEntry(null);
      await loadAll();
      showSuccess('Mali kayıt revize edildi. Eski değerler denetim geçmişinde korundu.');
    } catch (err) {
      showError(err);
    }
  };

  const handleCreateIntelReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await createIntelligenceReport(currentUser, unit, {
        title: intelTitle,
        report_date: intelDate,
        body_text: intelBody,
        sent_to_crisis_unit: sendToCrisis,
        sent_to_council_chair: sendToChair,
        attachment_ids: intelAttachments.map((a) => a.id),
      });
      setIntelTitle('');
      setIntelBody('');
      setSendToCrisis(false);
      setSendToChair(false);
      setIntelAttachments([]);
      await loadAll();
      showSuccess('İstihbarat raporu kaydedildi.');
    } catch (err) {
      showError(err);
    }
  };

  const handlePublishEmergency = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await publishEmergencyBroadcast(currentUser, {
        title: emTitle,
        body_text: emBody,
        attachment_ids: emAttachments.map((a) => a.id),
      });
      setEmTitle('');
      setEmBody('');
      setEmAttachments([]);
      showSuccess('Acil Durum Bildirisi tüm kullanıcıların ekranına canlı olarak yayınlandı.');
    } catch (err) {
      showError(err);
    }
  };

  const handleSendChairNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await sendCorrespondence(currentUser, councils, {
        recipient_council_id: unit.council_id,
        title: chairMsgTitle,
        body_text: chairMsgBody,
        attachment_ids: chairMsgAttachments.map((a) => a.id),
      });
      setChairMsgTitle('');
      setChairMsgBody('');
      setChairMsgAttachments([]);
      showSuccess('Yazı ve ekler kurul başkanınıza iletildi.');
    } catch (err) {
      showError(err);
    }
  };

  // Tabs per unit type
  const tabs = useMemo(() => {
    const list: Array<{ id: string; label: string }> = [];
    if (['advisory', 'academy', 'library', 'deck', 'store', 'marketing'].includes(panelType)) {
      list.push({ id: 'developments', label: 'Gelişmeler' });
    }
    if (['advisory', 'academy', 'library', 'deck', 'store'].includes(panelType)) {
      list.push({ id: 'sales', label: 'Satış Kayıtları' });
    }
    if (panelType === 'store') {
      list.push({ id: 'inventory', label: 'Ürün Stoğu ve Tarihçe' });
    }
    if (panelType === 'audit') {
      list.push({ id: 'audit_reports', label: 'Denetim Raporları & Tutanaklar' });
    }
    if (panelType === 'executive_minutes') {
      list.push({ id: 'exec_reports', label: 'Denetim Raporları & Tutanak Hazırlama' });
    }
    if (panelType === 'marketing') {
      list.push({ id: 'mkt_goals', label: 'Yıllık & Aylık Hedefler' });
      if (canEdit) list.push({ id: 'directives', label: 'Talimat Gönder' });
    }
    if (panelType === 'budget') {
      list.push({ id: 'budget_ledger', label: 'Gelir & Gider Defteri' });
    }
    if (panelType === 'intel_internal' || panelType === 'intel_external') {
      list.push({ id: 'intel_reports', label: 'İstihbarat Raporları' });
      if (canEdit) list.push({ id: 'directives', label: 'Talimat Gönder' });
    }
    if (panelType === 'crisis') {
      list.push({ id: 'crisis_inbox', label: 'Gelen İstihbarat Raporları' });
      list.push({ id: 'intel_reports', label: 'Kriz Birimi Raporları' });
      if (canEdit || currentUser.scope === 'top_executive') {
        list.push({ id: 'emergency_publish', label: 'Acil Durum Bildirisi Gönder' });
      }
      if (canEdit) list.push({ id: 'directives', label: 'Talimat Gönder' });
    }
    if (canViewAuditExtension && panelType !== 'audit' && panelType !== 'executive_minutes') {
      list.push({ id: 'audit_reports', label: 'Birim / Kurul Denetim Raporları' });
    }
    if (panelType !== 'marketing' && assignedGoals.length > 0) {
      list.push({ id: 'assigned_goals', label: `İletilen Hedefler (${assignedGoals.length})` });
    }
    if (canEdit && currentUser.scope === 'unit_head') {
      list.push({ id: 'chair_note', label: 'Kurul Başkanına Yazı Gönder' });
    }
    return list;
  }, [panelType, canEdit, currentUser.scope, canViewAuditExtension, assignedGoals.length]);

  // Finance computed totals (monthly & yearly)
  const activeBudgetPeriod = `${budgetYear}-${budgetMonth}`;
  const budgetYears = useMemo(() => {
    const thisYear = Number(currentMonth.slice(0, 4));
    const set = new Set<string>([
      String(thisYear - 1),
      String(thisYear),
      String(thisYear + 1),
      '2026',
      '2027',
    ]);
    for (const e of allFinanceEntries) {
      const y = e.period_month.slice(0, 4);
      if (/^\d{4}$/.test(y)) set.add(y);
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [allFinanceEntries, currentMonth]);

  const monthlyEntriesBase = useMemo(
    () => allFinanceEntries.filter((e) => e.period_month === activeBudgetPeriod),
    [allFinanceEntries, activeBudgetPeriod]
  );

  const monthlyEntriesFiltered = useMemo(() => {
    if (budgetSourceFilter === 'all') return monthlyEntriesBase;
    return monthlyEntriesBase.filter((e) => (e.source_type || 'manual') === budgetSourceFilter);
  }, [monthlyEntriesBase, budgetSourceFilter]);

  const incomeRows = useMemo(
    () => monthlyEntriesFiltered.filter((e) => e.entry_type === 'gelir'),
    [monthlyEntriesFiltered]
  );
  const expenseRows = useMemo(
    () => monthlyEntriesFiltered.filter((e) => e.entry_type === 'gider'),
    [monthlyEntriesFiltered]
  );
  const totalIncome = useMemo(
    () => monthlyEntriesBase.filter((e) => e.entry_type === 'gelir').reduce((acc, e) => acc + Number(e.amount || 0), 0),
    [monthlyEntriesBase]
  );
  const totalExpense = useMemo(
    () => monthlyEntriesBase.filter((e) => e.entry_type === 'gider').reduce((acc, e) => acc + Number(e.amount || 0), 0),
    [monthlyEntriesBase]
  );
  const netBalance = totalIncome - totalExpense;

  const monthlySourceTotals = useMemo(() => {
    let unitSales = 0;
    let provinceEvents = 0;
    let manualIncome = 0;
    let refunds = 0;
    let manualExpense = 0;
    for (const e of monthlyEntriesBase) {
      const amt = Number(e.amount || 0);
      const st = e.source_type || 'manual';
      if (e.entry_type === 'gelir') {
        if (st === 'sale') unitSales += amt;
        else if (st === 'province_event') provinceEvents += amt;
        else manualIncome += amt;
      } else {
        if (st === 'sale_refund' || st === 'province_event_refund') refunds += amt;
        else manualExpense += amt;
      }
    }
    return { unitSales, provinceEvents, manualIncome, refunds, manualExpense };
  }, [monthlyEntriesBase]);

  const yearlyEntries = useMemo(
    () => allFinanceEntries.filter((e) => e.period_month.startsWith(`${budgetYear}-`)),
    [allFinanceEntries, budgetYear]
  );

  const yearlySummary = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const e of yearlyEntries) {
      if (e.entry_type === 'gelir') income += Number(e.amount || 0);
      else expense += Number(e.amount || 0);
    }
    return { income, expense, net: income - expense, count: yearlyEntries.length };
  }, [yearlyEntries]);

  const yearlyMonthlyRows = useMemo(() => {
    return TURKISH_MONTHS.map((m) => {
      const pm = `${budgetYear}-${m.value}`;
      const rows = yearlyEntries.filter((e) => e.period_month === pm);
      let unitSales = 0;
      let provinceEvents = 0;
      let manualIncome = 0;
      let refunds = 0;
      let manualExpense = 0;
      let totalIn = 0;
      let totalOut = 0;
      for (const e of rows) {
        const amt = Number(e.amount || 0);
        const st = e.source_type || 'manual';
        if (e.entry_type === 'gelir') {
          totalIn += amt;
          if (st === 'sale') unitSales += amt;
          else if (st === 'province_event') provinceEvents += amt;
          else manualIncome += amt;
        } else {
          totalOut += amt;
          if (st === 'sale_refund' || st === 'province_event_refund') refunds += amt;
          else manualExpense += amt;
        }
      }
      return {
        month: m.value,
        label: m.label,
        unitSales,
        provinceEvents,
        manualIncome,
        refunds,
        manualExpense,
        totalIncome: totalIn,
        totalExpense: totalOut,
        net: totalIn - totalOut,
        count: rows.length,
      };
    });
  }, [yearlyEntries, budgetYear]);

  const yearlyUnitBreakdown = useMemo(() => {
    const map = new Map<string, { label: string; income: number; expense: number; count: number }>();
    for (const e of yearlyEntries) {
      const label = e.related_unit_name || e.related_council_name || 'Genel Merkez / Diğer';
      const cur = map.get(label) || { label, income: 0, expense: 0, count: 0 };
      if (e.entry_type === 'gelir') cur.income += Number(e.amount || 0);
      else cur.expense += Number(e.amount || 0);
      cur.count += 1;
      map.set(label, cur);
    }
    return [...map.values()].sort((a, b) => (b.income + b.expense) - (a.income + a.expense));
  }, [yearlyEntries]);

  const yearlyProvinceBreakdown = useMemo(() => {
    const map = new Map<string, { label: string; income: number; expense: number; count: number }>();
    for (const e of yearlyEntries) {
      if (!e.related_province_code && !e.related_province_name) continue;
      const label = e.related_province_code
        ? `${e.related_province_code} ${e.related_province_name || ''}`.trim()
        : String(e.related_province_name || '');
      const cur = map.get(label) || { label, income: 0, expense: 0, count: 0 };
      if (e.entry_type === 'gelir') cur.income += Number(e.amount || 0);
      else cur.expense += Number(e.amount || 0);
      cur.count += 1;
      map.set(label, cur);
    }
    return [...map.values()].sort((a, b) => (b.income + b.expense) - (a.income + a.expense));
  }, [yearlyEntries]);

  const FINANCE_SOURCE_LABELS: Record<string, string> = {
    manual: 'Manuel',
    sale: 'Birim Satışı',
    sale_refund: 'Satış İadesi',
    province_event: 'Teşkilat Etkinliği',
    province_event_refund: 'Etkinlik İptal / İade',
  };

  // Store upcoming shipping alert (only active sales)
  const dueShipments = useMemo(() => {
    if (panelType !== 'store') return [];
    return sales.filter((s) => {
      if (Number(s.is_archived || 0) === 1) return false;
      if (s.product_type !== 'fiziki' || s.is_shipped || !s.ship_due_date) return false;
      const diff =
        (new Date(s.ship_due_date).getTime() - new Date(todayStr).getTime()) / (1000 * 3600 * 24);
      return diff <= 2;
    });
  }, [panelType, sales, todayStr]);

  // Unit dashboard sales: show only current month + unclosed appointments from earlier months
  const isCarryOverOpenAppointment = useCallback(
    (s: SaleRecord) =>
      Boolean(s.appointment_date) &&
      Number(s.is_completed || 0) === 0 &&
      Number(s.is_archived || 0) === 0 &&
      s.sale_date.slice(0, 7) < currentMonth,
    [currentMonth]
  );

  const visiblePeriodSales = useMemo(
    () =>
      sales.filter(
        (s) => s.sale_date.startsWith(currentMonth) || isCarryOverOpenAppointment(s)
      ),
    [sales, currentMonth, isCarryOverOpenAppointment]
  );

  const activeSales = useMemo(
    () => visiblePeriodSales.filter((s) => Number(s.is_archived || 0) === 0),
    [visiblePeriodSales]
  );
  const pendingSales = useMemo(
    () => activeSales.filter((s) => Number(s.is_completed || 0) === 0),
    [activeSales]
  );
  const overdueSales = useMemo(
    () => pendingSales.filter((s) => getSaleOverdueStatus(s).overdue),
    [pendingSales]
  );
  const archivedSales = useMemo(
    () => visiblePeriodSales.filter((s) => Number(s.is_archived || 0) === 1),
    [visiblePeriodSales]
  );
  const academyMonthlyDevs = developments.filter((d) =>
    d.event_date.startsWith(currentMonth)
  ).length;
  const academyMonthlySales = activeSales.filter((s) => s.sale_date.startsWith(currentMonth));
  const academyMonthlyRev = academyMonthlySales.reduce(
    (acc, s) => acc + Number(s.amount_received || 0),
    0
  );

  return (
    <div className="space-y-6">
      {/* Unit Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#C4C9D4]/25 pb-5">
        <div>
          <div className="text-xs text-[#D1D5DB] mb-1">
            {unit.council_name || 'Kurul'} <span aria-hidden="true">/</span> {unit.head_role_title}
          </div>
          <h2 className="font-serif text-3xl font-semibold text-white">{unit.name}</h2>
          <p className="text-sm text-[#B8BDC7] mt-1">{unit.description}</p>
        </div>
      </div>

      {effectiveReadOnly && isRestrictedMember && (
        <div className="rounded-xl border border-[#C4C9D4]/30 bg-[#0E0C12] px-4 py-3 text-xs text-[#E5E7EB]">
          <span className="font-semibold text-white">Salt Okunur Denetim Erişimi:</span> Ekstra izin ile yalnızca kendi biriminizin denetim ve faaliyet kayıtlarını görüntüleyebilirsiniz.
        </div>
      )}

      {/* Academy KPI Strip */}
      {panelType === 'academy' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#B8BDC7]">Bu Ay Oluşturulan Eğitim / Gelişme</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
              {academyMonthlyDevs}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#B8BDC7]">Bu Ay Kayıtlı Satış</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
              {academyMonthlySales.length}
            </div>
          </div>
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="text-xs text-[#B8BDC7]">Bu Ay Eğitim Geliri</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-[#EAECEF] mt-1">
              {formatCurrency(academyMonthlyRev)}
            </div>
          </div>
        </div>
      )}

      {/* Store due shipment reminder */}
      {dueShipments.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/35 p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-100 space-y-1">
            <div className="font-semibold">
              Yaklaşan veya Gecikmiş Fiziki Kargo Hatırlatması ({dueShipments.length} sipariş)
            </div>
            <div>
              {dueShipments.map((s) => `${s.item_name} (${s.ship_due_date})`).join(' · ')}
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={`p-3.5 rounded-xl border text-xs ${
            notice.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/50 text-rose-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#C4C9D4]/20 pb-3">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === tab.id
                ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                : 'bg-[#0B090E] text-[#D1D5DB] border-[#C4C9D4]/25 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB: DEVELOPMENTS */}
      {activeTab === 'developments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {canEdit && (
            <form
              onSubmit={handleCreateDevelopment}
              className="lg:col-span-5 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-4"
            >
              <h3 className="font-serif text-xl font-semibold text-white">Gelişme Kaydet</h3>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Başlık</label>
                <input
                  type="text"
                  required
                  value={devTitle}
                  onChange={(e) => setDevTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Tarih</label>
                <input
                  type="date"
                  required
                  value={devDate}
                  onChange={(e) => setDevDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">
                  {panelType === 'academy' ? 'Eğitim veya Çalışma Açıklaması' : 'Gelişme Açıklaması'}
                </label>
                <textarea
                  rows={2}
                  value={devDesc}
                  onChange={(e) => setDevDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Detay Metni</label>
                <textarea
                  rows={3}
                  value={devBody}
                  onChange={(e) => setDevBody(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <AttachmentUploader
                attachments={devAttachments}
                onChange={setDevAttachments}
                currentUser={currentUser}
                category="gelisme"
                unitId={unit.id}
                councilId={unit.council_id}
              />
              <button
                type="submit"
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer"
              >
                Kaydet
              </button>
            </form>
          )}

          <div
            className={`${
              canEdit ? 'lg:col-span-7' : 'lg:col-span-12'
            } space-y-3`}
          >
            <h3 className="font-serif text-xl font-semibold text-white">
              Birim Gelişme Arşivi ({developments.length})
            </h3>
            {developments.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#9CA3AF]">
                Henüz kaydedilmiş gelişme bulunmamaktadır.
              </div>
            ) : (
              developments.map((d) => (
                <div
                  key={d.id}
                  className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-2"
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#B8BDC7]">
                    <span className="font-mono tabular-nums text-[#D1D5DB]">{d.event_date}</span>
                    <span aria-hidden="true">·</span>
                    <span>{d.author_name}</span>
                  </div>
                  <h4 className="font-serif text-lg font-semibold text-white">{d.title}</h4>
                  {d.description && (
                    <p className="text-sm text-[#E5E7EB] leading-relaxed">{d.description}</p>
                  )}
                  {d.body_text && (
                    <p className="text-xs text-[#B8BDC7] whitespace-pre-wrap leading-relaxed">
                      {d.body_text}
                    </p>
                  )}
                  <AttachmentList attachments={d.attachments} />
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB: SALES */}
      {activeTab === 'sales' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {canEdit && (
            <form
              onSubmit={handleCreateSale}
              className="lg:col-span-5 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3.5"
            >
              <h3 className="font-serif text-xl font-semibold text-white">
                {panelType === 'advisory' ? 'Satış Ekle' : 'Satış Kaydet'}
              </h3>

              {panelType === 'store' && (
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">
                    Stoktan Ürün Seç (Otomatik Stok Düşümü)
                  </label>
                  <select
                    value={selectedInvId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedInvId(val);
                      const found = inventory.find((i) => String(i.id) === val);
                      if (found) {
                        setSaleItemName(found.product_name);
                        setSaleListedPrice(found.unit_price * saleQty);
                        setSaleAmount(found.unit_price * saleQty);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  >
                    <option value="">-- Manuel ürün adı gir --</option>
                    {inventory.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.product_name} (Stok: {i.stock_quantity} · {formatCurrency(i.unit_price)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">
                  {panelType === 'advisory'
                    ? 'Ürün veya Hizmet Adı'
                    : panelType === 'academy'
                      ? 'Ürün veya Eğitim Adı'
                      : 'Ürün Adı'}
                </label>
                <input
                  type="text"
                  required
                  value={saleItemName}
                  onChange={(e) => setSaleItemName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>

              {panelType === 'store' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Satılan Adet</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={saleQty}
                      onChange={(e) => setSaleQty(Math.max(1, Number(e.target.value)))}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Ürün Türü</label>
                    <select
                      value={saleProductType}
                      onChange={(e) =>
                        setSaleProductType(e.target.value as 'fiziki' | 'dijital')
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    >
                      <option value="fiziki">Fiziki Ürün</option>
                      <option value="dijital">Dijital Ürün</option>
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">
                  {panelType === 'advisory' ? 'Müşteri Adı' : 'Satın Alan Kişinin Adı'}
                </label>
                <input
                  type="text"
                  required
                  value={saleCustomer}
                  onChange={(e) => setSaleCustomer(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>

              {(panelType === 'advisory' || panelType === 'store') && (
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">
                    Müşteri Bilgileri (Gizli)
                  </label>
                  <textarea
                    rows={2}
                    value={saleCustomerInfo}
                    onChange={(e) => setSaleCustomerInfo(e.target.value)}
                    placeholder="İletişim, adres veya özel notlar..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                {(panelType === 'library' || panelType === 'deck' || panelType === 'store') && (
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">
                      {panelType === 'store' ? 'Satış Tutarı (TL)' : 'Ürün Ücreti (TL)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={saleListedPrice}
                      onChange={(e) => setSaleListedPrice(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums"
                    />
                  </div>
                )}
                <div className={panelType === 'advisory' || panelType === 'academy' ? 'col-span-2' : ''}>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Alınan Ücret (TL)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={saleAmount}
                    onChange={(e) => setSaleAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Satış Tarihi</label>
                  <input
                    type="date"
                    required
                    value={saleDate}
                    onChange={(e) => setSaleDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">
                    Randevu Tarihi {panelType === 'advisory' ? '' : '(Ops.)'}
                  </label>
                  <input
                    type="date"
                    value={saleAppDate}
                    onChange={(e) => setSaleAppDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">
                    Randevu Saati (Ops.)
                  </label>
                  <input
                    type="text"
                    value={saleAppTime}
                    onChange={(e) => setSaleAppTime(e.target.value)}
                    placeholder="Örn: 14:30"
                    maxLength={30}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF] font-mono"
                  />
                </div>
              </div>

              {panelType === 'store' && saleProductType === 'fiziki' && (
                <div className="p-3.5 rounded-lg border border-[#C4C9D4]/25 bg-[#070609] space-y-3">
                  <div className="text-xs font-semibold text-[#EAECEF]">
                    Fiziki Ürün Kargo Bilgileri
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[#D1D5DB] mb-1">
                        Kargoya Verilecek Tarih
                      </label>
                      <input
                        type="date"
                        value={shipDueDate}
                        onChange={(e) => setShipDueDate(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#D1D5DB] mb-1">Kargo Durumu</label>
                      <select
                        value={shipStatus}
                        onChange={(e) => setShipStatus(e.target.value as ShippingStatus)}
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
                      >
                        {SHIPPING_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[#D1D5DB] mb-1">Kargo Takip No</label>
                      <input
                        type="text"
                        value={trackingNo}
                        onChange={(e) => setTrackingNo(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#D1D5DB] mb-1">
                        Kargoya Verildiği Tarih
                      </label>
                      <input
                        type="date"
                        value={shippedAt}
                        onChange={(e) => setShippedAt(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isShipped}
                      onChange={(e) => {
                        setIsShipped(e.target.checked);
                        if (e.target.checked) setShipStatus('Kargoya verildi');
                      }}
                      className="accent-white"
                    />
                    <span>Kargoya verildi olarak işaretle</span>
                  </label>
                </div>
              )}

              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Satış Açıklaması</label>
                <textarea
                  rows={2}
                  value={saleDesc}
                  onChange={(e) => setSaleDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-lg border border-emerald-500/35 bg-emerald-950/25 text-xs text-emerald-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saleIsCompleted}
                  onChange={(e) => setSaleIsCompleted(e.target.checked)}
                  className="accent-emerald-400 w-4 h-4 shrink-0"
                />
                <span>Satış / randevu / teslimat tamamlandı olarak kaydet</span>
              </label>

              <AttachmentUploader
                attachments={saleAttachments}
                onChange={setSaleAttachments}
                currentUser={currentUser}
                category="satis"
                unitId={unit.id}
                councilId={unit.council_id}
              />

              <button
                type="submit"
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer"
              >
                Satışı Kaydet
              </button>
            </form>
          )}

          <div className={`${canEdit ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-serif text-xl font-semibold text-white">
                  Satış Kayıtları ({activeSales.length})
                </h3>
                <div className="font-mono tabular-nums text-xs text-[#EAECEF]">
                  Aktif Toplam: {formatCurrency(activeSales.reduce((acc, s) => acc + Number(s.amount_received || 0), 0))}
                </div>
                <p className="text-[11px] text-[#9CA3AF] mt-1">
                  Bu ekranda yalnızca mevcut ay ({currentMonth}) satışları ve önceki aylardan kapatılmamış randevular gösterilir. Geçmiş ay satışları Bütçe ve Kaynak Yönetim Birimi&apos;nde takip edilir.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-[#C4C9D4]/25 bg-[#070609] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setSaleViewFilter('active')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                      saleViewFilter === 'active'
                        ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                        : 'text-[#D1D5DB] hover:text-white'
                    }`}
                  >
                    Aktif ({activeSales.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSaleViewFilter('pending')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                      saleViewFilter === 'pending'
                        ? 'bg-amber-600/90 text-white font-semibold'
                        : 'text-[#D1D5DB] hover:text-white'
                    }`}
                  >
                    Bekleyen ({pendingSales.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSaleViewFilter('archived')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                      saleViewFilter === 'archived'
                        ? 'bg-rose-900/80 text-rose-100 font-semibold'
                        : 'text-[#D1D5DB] hover:text-white'
                    }`}
                  >
                    Silinen / İptal ({archivedSales.length})
                  </button>
                </div>
                {activeSales.length > 0 && (
                  <button
                    type="button"
                    disabled={downloadingSaleKey !== null}
                    onClick={() => handleDownloadAllSalesZip()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#C4C9D4]/35 bg-[#0B090E] hover:border-white hover:bg-[#17131E] text-white cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>
                      {downloadingSaleKey === 'all-sales-zip'
                        ? 'Hazırlanıyor...'
                        : 'Tümünü Ayrı Belge İndir (ZIP)'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {overdueSales.length > 0 && (
              <div className="rounded-xl border border-amber-500/45 bg-amber-950/35 p-3.5 flex items-start gap-2.5 text-xs text-amber-100">
                <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">
                    {overdueSales.length} satış kaydında randevu / teslimat süresi geçti veya henüz
                    tamamlandı işaretlenmedi.
                  </span>{' '}
                  İşlem tamamlandıysa ilgili satışın üzerindeki <strong>Tamamlandı</strong> butonuna
                  tıklayın.
                </div>
              </div>
            )}

            {(saleViewFilter === 'active'
              ? activeSales
              : saleViewFilter === 'pending'
                ? pendingSales
                : archivedSales
            ).length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#9CA3AF]">
                {saleViewFilter === 'active'
                  ? 'Henüz aktif satış kaydı bulunmamaktadır.'
                  : saleViewFilter === 'pending'
                    ? 'Bekleyen / tamamlanmamış satış kaydı bulunmamaktadır.'
                    : 'Silinen veya iptal edilen satış kaydı bulunmamaktadır.'}
              </div>
            ) : (
              (saleViewFilter === 'active'
                ? activeSales
                : saleViewFilter === 'pending'
                  ? pendingSales
                  : archivedSales
              ).map((s) => {
                const isDeleted = Number(s.is_archived || 0) === 1;
                const isCompleted = !isDeleted && Number(s.is_completed || 0) === 1;
                const overdueInfo = !isDeleted && !isCompleted ? getSaleOverdueStatus(s) : null;
                const archiveInfo = isDeleted ? parseSaleArchiveInfo(s.archive_reason) : null;
                const cardBorderClass = isDeleted
                  ? archiveInfo?.kind === 'refund'
                    ? 'border-amber-500/45 bg-amber-950/20'
                    : archiveInfo?.kind === 'mistake'
                      ? 'border-purple-400/45 bg-purple-950/25'
                      : 'border-rose-500/40 bg-rose-950/20'
                  : isCompleted
                    ? 'border-emerald-500/40 bg-emerald-950/15'
                    : overdueInfo?.overdue
                      ? 'border-amber-500/50 bg-amber-950/15'
                      : 'border-[#C4C9D4]/25 bg-[#0E0C12]';
                const noticeBoxClass =
                  archiveInfo?.kind === 'refund'
                    ? 'text-amber-100 bg-amber-950/40 border-amber-500/40'
                    : archiveInfo?.kind === 'mistake'
                      ? 'text-purple-100 bg-purple-950/45 border-purple-400/40'
                      : 'text-rose-200 bg-rose-950/40 border-rose-500/40';
                return (
                <div
                  key={s.id}
                  className={`border rounded-xl p-5 space-y-2.5 ${cardBorderClass}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-serif text-lg font-semibold text-white">
                          {s.item_name} {s.quantity > 1 ? `(${s.quantity} adet)` : ''}
                        </h4>
                        {!isDeleted && isCompleted && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border border-emerald-500/45 bg-emerald-950/60 text-emerald-200">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Tamamlandı</span>
                          </span>
                        )}
                        {!isDeleted && !isCompleted && overdueInfo?.overdue && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border border-amber-500/50 bg-amber-950/60 text-amber-100">
                            <Clock className="w-3 h-3" />
                            <span>Süresi Geçti · Bekliyor</span>
                          </span>
                        )}
                        {!isDeleted && !isCompleted && !overdueInfo?.overdue && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium border border-[#C4C9D4]/30 bg-[#17131E] text-[#D1D5DB]">
                            <span>Bekliyor</span>
                          </span>
                        )}
                        {isCarryOverOpenAppointment(s) && (
                          <span className="text-[11px] text-amber-200">
                            · Önceki aydan açık randevu
                          </span>
                        )}
                      </div>
                      <span
                        className={`font-mono tabular-nums text-sm font-semibold ${
                          isDeleted ? 'text-rose-200 line-through' : 'text-[#EAECEF]'
                        }`}
                      >
                        {formatCurrency(s.amount_received)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {canToggleSaleCompletion && !isDeleted && (
                        <button
                          type="button"
                          disabled={downloadingSaleKey !== null}
                          onClick={() => handleToggleSaleCompleted(s, !isCompleted)}
                          className={
                            isCompleted
                              ? 'inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#C4C9D4]/35 bg-[#0B090E] hover:border-white text-[#E5E7EB] cursor-pointer whitespace-nowrap disabled:opacity-60'
                              : 'inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-emerald-400/60 bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer whitespace-nowrap disabled:opacity-60'
                          }
                        >
                          {isCompleted ? (
                            <>
                              <RotateCcw className="w-3 h-3" />
                              <span>
                                {downloadingSaleKey === `cmp-${s.id}` ? 'Güncelleniyor...' : 'Geri Al'}
                              </span>
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3 h-3" />
                              <span>
                                {downloadingSaleKey === `cmp-${s.id}` ? 'İşaretleniyor...' : 'Tamamlandı'}
                              </span>
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={downloadingSaleKey !== null}
                        onClick={() => handleDownloadSalePdf(s)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        <Download className="w-3 h-3" />
                        <span>
                          {downloadingSaleKey === `sale-${s.id}`
                            ? 'İndiriliyor...'
                            : 'Belge İndir (PDF)'}
                        </span>
                      </button>
                      {canEdit && !isDeleted && (
                        <>
                          <button
                            type="button"
                            disabled={downloadingSaleKey !== null}
                            onClick={() => setSaleToEdit(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#C4C9D4]/45 bg-[#0B090E] hover:border-white hover:bg-[#17131E] text-white cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Düzenle</span>
                          </button>
                          <button
                            type="button"
                            disabled={downloadingSaleKey !== null}
                            onClick={() => openSaleActionModal(s, 'refund')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-amber-500/50 bg-amber-950/50 hover:bg-amber-900/70 text-amber-100 cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>İptal / İade</span>
                          </button>
                          <button
                            type="button"
                            disabled={downloadingSaleKey !== null}
                            onClick={() => openSaleActionModal(s, 'mistake')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-purple-400/50 bg-purple-950/60 hover:bg-purple-900/75 text-purple-100 cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            <AlertCircle className="w-3 h-3" />
                            <span>Hatalı Satış</span>
                          </button>
                          <button
                            type="button"
                            disabled={downloadingSaleKey !== null}
                            onClick={() => openSaleActionModal(s, 'delete')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-rose-500/50 bg-rose-950/55 hover:bg-rose-900/75 text-rose-100 cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Satış Sil</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {isCompleted && (
                    <div className="text-[11px] text-emerald-200 bg-emerald-950/35 border border-emerald-500/35 rounded-lg px-3 py-1.5">
                      <span className="font-semibold">Tamamlandı:</span>{' '}
                      {s.completed_by_name || 'Yetkili'}
                      {s.completed_at ? ` · ${s.completed_at.slice(0, 16).replace('T', ' ')}` : ''}
                    </div>
                  )}
                  {!isDeleted && !isCompleted && overdueInfo?.overdue && (
                    <div className="text-[11px] text-amber-100 bg-amber-950/40 border border-amber-500/40 rounded-lg px-3 py-1.5">
                      <span className="font-semibold">Uyarı:</span> {overdueInfo.label}
                      {s.reminder_sent_at ? ' · Bildirim kanalına bir kez uyarı gönderildi.' : ''}
                    </div>
                  )}
                  {isDeleted && archiveInfo && (
                    <div className={`text-[11px] border rounded-lg px-3 py-2 ${noticeBoxClass}`}>
                      <span className="font-semibold">
                        {archiveInfo.label} (Sistem Hareketlerinde Kayıtlı):
                      </span>{' '}
                      {s.archived_by_name || 'Yetkili'} ·{' '}
                      <span className="font-mono">
                        {s.archived_at ? s.archived_at.slice(0, 16).replace('T', ' ') : '-'}
                      </span>
                      {archiveInfo.detail ? ` · Sebep: ${archiveInfo.detail}` : ''}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#B8BDC7]">
                    <span className="font-mono tabular-nums">{s.sale_date}</span>
                    <span aria-hidden="true">·</span>
                    <span>Müşteri: {s.customer_name || '-'}</span>
                    {s.appointment_date && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[#EAECEF]">
                          Randevu: {s.appointment_date}
                          {s.appointment_time ? ` ${s.appointment_time}` : ''}
                        </span>
                      </>
                    )}
                    {s.product_type !== 'hizmet' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{s.product_type === 'fiziki' ? 'Fiziki Ürün' : 'Dijital Ürün'}</span>
                      </>
                    )}
                  </div>
                  {s.customer_info && (
                    <div className="text-xs text-[#E5E7EB] bg-[#070609] border border-[#C4C9D4]/20 rounded-lg px-3 py-2">
                      Müşteri Bilgisi: {s.customer_info}
                    </div>
                  )}
                  {s.description && <p className="text-xs text-[#D1D5DB]">{s.description}</p>}

                  {s.product_type === 'fiziki' && (
                    <div className="pt-2 border-t border-[#C4C9D4]/15 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="text-[#D1D5DB] space-x-2">
                        <span>Durum: {s.shipping_status}</span>
                        {s.ship_due_date && (
                          <span className="font-mono">· Hedef Kargo: {s.ship_due_date}</span>
                        )}
                        {s.tracking_number && (
                          <span className="font-mono text-[#EAECEF]">
                            · Takip: {s.tracking_number}
                          </span>
                        )}
                      </div>
                      {canEdit && !isDeleted && (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={s.shipping_status || 'Yeni sipariş'}
                            onChange={(e) =>
                              handleUpdateShipping(
                                s,
                                e.target.value as ShippingStatus,
                                e.target.value === 'Kargoya verildi' ||
                                  e.target.value === 'Tamamlandı',
                                s.tracking_number
                              )
                            }
                            className="px-2.5 py-1 text-xs rounded-md border border-[#C4C9D4]/30 bg-[#070609] text-white"
                          >
                            {SHIPPING_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                          {!s.is_shipped && (
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateShipping(s, 'Tamamlandı', true, s.tracking_number)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-[#EAECEF] hover:bg-white text-[#09080C] cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>Kargoya Verildi / Tamamla</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <AttachmentList attachments={s.attachments} />
                </div>
                );
              })
            )}

            {saleToEdit && (
              <SaleEditModal
                sale={saleToEdit}
                currentUser={currentUser}
                onClose={() => setSaleToEdit(null)}
                onSaved={async (updatedName) => {
                  setSaleToEdit(null);
                  await loadAll();
                  showSuccess(`"${updatedName}" satış kaydı başarıyla güncellendi.`);
                }}
              />
            )}

            {/* Soft-delete / Refund / Mistaken Sale Confirmation Modal */}
            {saleToDelete && (() => {
              const activeMeta = SALE_ARCHIVE_META[deleteSaleKind];
              const confirmBtnClass =
                deleteSaleKind === 'refund'
                  ? 'bg-amber-600 hover:bg-amber-500 text-white'
                  : deleteSaleKind === 'mistake'
                    ? 'bg-purple-700 hover:bg-purple-600 text-white'
                    : 'bg-rose-700 hover:bg-rose-600 text-white';
              const modalBorderClass =
                deleteSaleKind === 'refund'
                  ? 'border-amber-500/45'
                  : deleteSaleKind === 'mistake'
                    ? 'border-purple-400/45'
                    : 'border-rose-500/45';
              return (
              <div
                className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
                onClick={() => setSaleToDelete(null)}
              >
                <form
                  onSubmit={handleConfirmDeleteSale}
                  onClick={(e) => e.stopPropagation()}
                  className={`max-w-md w-full bg-[#0E0C12] border ${modalBorderClass} rounded-xl p-6 space-y-4 shadow-2xl`}
                >
                  <div className="space-y-1">
                    <h4 className="font-serif text-xl font-semibold text-white">
                      {activeMeta.modalTitle}
                    </h4>
                    <p className="text-xs text-[#D1D5DB]">
                      <span className="text-white font-semibold">{saleToDelete.item_name}</span> ({saleToDelete.quantity} adet · {formatCurrency(saleToDelete.amount_received)} · Müşteri: {saleToDelete.customer_name || '-'})
                    </p>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['refund', 'mistake', 'delete'] as SaleArchiveKind[]).map((k) => {
                      const kMeta = SALE_ARCHIVE_META[k];
                      const selected = deleteSaleKind === k;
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
                          onClick={() => setDeleteSaleKind(k)}
                          className={`px-2 py-2 text-[11px] rounded-lg border transition-colors cursor-pointer ${selClass}`}
                        >
                          {kMeta.buttonLabel}
                        </button>
                      );
                    })}
                  </div>
                  <div className="rounded-lg border border-amber-500/35 bg-amber-950/30 p-3 text-[11px] text-amber-100 leading-relaxed">
                    Bu satış aktif satış toplamından çıkarılır; işlem türü ve gerekçesi{' '}
                    <span className="font-semibold">Sistem Hareketleri</span> bölümünde ve arşivde
                    kalıcı olarak görünür.
                    {saleToDelete.inventory_id &&
                      ' Bağlı ürün stoğu otomatik olarak geri iade edilecektir.'}
                  </div>
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">
                      Açıklama / Sebep (Opsiyonel)
                    </label>
                    <textarea
                      rows={2}
                      value={deleteSaleReason}
                      onChange={(e) => setDeleteSaleReason(e.target.value)}
                      placeholder={activeMeta.placeholder}
                      maxLength={400}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSaleToDelete(null)}
                      className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] text-white hover:border-white cursor-pointer"
                    >
                      Vazgeç
                    </button>
                    <button
                      type="submit"
                      disabled={downloadingSaleKey !== null}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60 ${confirmBtnClass}`}
                    >
                      {deleteSaleKind === 'refund' ? (
                        <RotateCcw className="w-3.5 h-3.5" />
                      ) : deleteSaleKind === 'mistake' ? (
                        <AlertCircle className="w-3.5 h-3.5" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {downloadingSaleKey === `del-${saleToDelete.id}`
                          ? 'İşleniyor...'
                          : activeMeta.confirmLabel}
                      </span>
                    </button>
                  </div>
                </form>
              </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* TAB: INVENTORY (THE WITCHES STORE) */}
      {activeTab === 'inventory' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {canEdit && (
              <form
                onSubmit={handleCreateInventory}
                className="lg:col-span-5 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3.5"
              >
                <h3 className="font-serif text-xl font-semibold text-white">
                  Ürün Stoğu Ekle
                </h3>
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Ürün Adı</label>
                  <input
                    type="text"
                    required
                    value={prodName}
                    onChange={(e) => setProdName(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Kategori</label>
                    <input
                      type="text"
                      value={prodCategory}
                      onChange={(e) => setProdCategory(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Stok Giriş Tarihi</label>
                    <input
                      type="date"
                      value={prodDate}
                      onChange={(e) => setProdDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Stok Miktarı</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={prodQty}
                      onChange={(e) => setProdQty(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#D1D5DB] mb-1">Birim Fiyat (TL)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      required
                      value={prodPrice}
                      onChange={(e) => setProdPrice(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Açıklama</label>
                  <textarea
                    rows={2}
                    value={prodDesc}
                    onChange={(e) => setProdDesc(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
                <AttachmentUploader
                  attachments={prodAttachments}
                  onChange={setProdAttachments}
                  currentUser={currentUser}
                  category="stok"
                  unitId={unit.id}
                  councilId={unit.council_id}
                />
                <button
                  type="submit"
                  className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer"
                >
                  Stok Kaydet
                </button>
              </form>
            )}

            <div className={`${canEdit ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3`}>
              <h3 className="font-serif text-xl font-semibold text-white">
                Mevcut Ürün Stoğu ({inventory.length})
              </h3>
              {inventory.length === 0 ? (
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#9CA3AF]">
                  Stokta ürün bulunmamaktadır.
                </div>
              ) : (
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#C4C9D4]/20 text-[#D1D5DB]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Ürün</th>
                        <th className="px-4 py-3 font-medium">Kategori</th>
                        <th className="px-4 py-3 font-medium text-right">Birim Fiyat</th>
                        <th className="px-4 py-3 font-medium text-right">Stok</th>
                        {canEdit && <th className="px-4 py-3 font-medium text-right">Hızlı İşlem</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#C4C9D4]/15">
                      {inventory.map((item) => (
                        <tr key={item.id} className="hover:bg-[#17131E]">
                          <td className="px-4 py-3">
                            <div className="font-medium text-white">{item.product_name}</div>
                            {item.description && (
                              <div className="text-[11px] text-[#9CA3AF]">{item.description}</div>
                            )}
                            <AttachmentList attachments={item.attachments} />
                          </td>
                          <td className="px-4 py-3 text-[#D1D5DB]">{item.category || '-'}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#EAECEF]">
                            {formatCurrency(item.unit_price)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-white">
                            {item.stock_quantity}
                          </td>
                          {canEdit && (
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await adjustInventoryItem(currentUser, item, 1, 'Manuel +1 ekleme');
                                      await loadAll();
                                      onDataChanged?.();
                                    } catch (err) {
                                      showError(err);
                                    }
                                  }}
                                  className="px-2 py-1 rounded border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
                                >
                                  +1
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await adjustInventoryItem(currentUser, item, -1, 'Manuel -1 düşüm');
                                      await loadAll();
                                      onDataChanged?.();
                                    } catch (err) {
                                      showError(err);
                                    }
                                  }}
                                  className="px-2 py-1 rounded border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-rose-400 cursor-pointer"
                                >
                                  -1
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {invHistory.length > 0 && (
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4 space-y-2 mt-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#EAECEF]">
                    <Package className="w-4 h-4" />
                    <span>Stok Hareket Tarihçesi</span>
                  </div>
                  <div className="divide-y divide-[#C4C9D4]/15 max-h-60 overflow-y-auto text-xs">
                    {invHistory.map((h) => (
                      <div key={h.id} className="py-2 flex flex-wrap justify-between gap-2">
                        <div>
                          <span className="text-white font-medium">{h.product_name}</span>
                          <span className="text-[#9CA3AF]"> · {h.reason} · {h.actor_name}</span>
                        </div>
                        <div className="font-mono tabular-nums">
                          <span className={h.change_amount >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {h.change_amount >= 0 ? `+${h.change_amount}` : h.change_amount}
                          </span>
                          <span className="text-[#9CA3AF]">
                            {' '}
                            ({h.previous_qty} → {h.new_qty})
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB: DENETİM & İCRA */}
      {(activeTab === 'audit_reports' || activeTab === 'exec_reports') && (
        <div className="space-y-6">
          {activeTab === 'audit_reports' && canEdit && (
            <form
              onSubmit={handleCreateAuditReport}
              className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-4"
            >
              <h3 className="font-serif text-xl font-semibold text-white">
                Denetim Raporu Ekle ve Gönder
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs text-[#D1D5DB] mb-1">Rapor Başlığı</label>
                  <input
                    type="text"
                    required
                    value={auditTitle}
                    onChange={(e) => setAuditTitle(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Rapor Tarihi</label>
                  <input
                    type="date"
                    required
                    value={auditDate}
                    onChange={(e) => setAuditDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Rapor Açıklaması</label>
                <input
                  type="text"
                  value={auditDesc}
                  onChange={(e) => setAuditDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Rapor Metni</label>
                <textarea
                  rows={4}
                  required
                  value={auditBody}
                  onChange={(e) => setAuditBody(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <AttachmentUploader
                attachments={auditAttachments}
                onChange={setAuditAttachments}
                currentUser={currentUser}
                category="denetim"
                unitId={unit.id}
                councilId={unit.council_id}
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                >
                  Raporu Gönder (İcra + Yüksek İdare + Yüksek Konsey)
                </button>
              </div>
            </form>
          )}

          {/* Minute creation form when triggered by İcra Birimi */}
          {minuteReportId && canEdit && (
            <form
              onSubmit={handleCreateMinute}
              className="border border-[#C4C9D4]/45 bg-[#0E0C12] rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-serif text-xl font-semibold text-white">
                  İlişkili Tutanak Oluştur (Rapor #{minuteReportId})
                </h3>
                <button
                  type="button"
                  onClick={() => setMinuteReportId(null)}
                  className="text-xs text-[#B8BDC7] hover:text-white cursor-pointer"
                >
                  İptal
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs text-[#D1D5DB] mb-1">Tutanak Başlığı</label>
                  <input
                    type="text"
                    required
                    value={minuteTitle}
                    onChange={(e) => setMinuteTitle(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Tutanak Tarihi</label>
                  <input
                    type="date"
                    required
                    value={minuteDate}
                    onChange={(e) => setMinuteDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Tutanak Metni</label>
                <textarea
                  rows={4}
                  required
                  value={minuteBody}
                  onChange={(e) => setMinuteBody(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <AttachmentUploader
                attachments={minuteAttachments}
                onChange={setMinuteAttachments}
                currentUser={currentUser}
                category="tutanak"
                unitId={unit.id}
                councilId={unit.council_id}
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                >
                  Tutanağı Gönder
                </button>
              </div>
            </form>
          )}

          {/* Reports List */}
          <div className="space-y-4">
            <h3 className="font-serif text-xl font-semibold text-white">
              Denetim Raporları ve İlişkili İcra Tutanakları ({auditReports.length})
            </h3>
            {auditReports.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#9CA3AF]">
                Henüz denetim raporu bulunmamaktadır.
              </div>
            ) : (
              auditReports.map((rep) => (
                <div
                  key={rep.id}
                  className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-[#B8BDC7] space-x-2">
                        <span className="font-mono text-[#D1D5DB]">Rapor #{rep.id}</span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">{rep.report_date}</span>
                        <span>·</span>
                        <span>{rep.author_name}</span>
                      </div>
                      <h4 className="font-serif text-xl font-semibold text-white mt-1">
                        {rep.title}
                      </h4>
                      {rep.description && (
                        <p className="text-xs text-[#D1D5DB] mt-1">{rep.description}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveReportModal(rep)}
                        className="px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
                      >
                        Raporu Görüntüle
                      </button>
                      {(panelType === 'executive_minutes' || currentUser.scope === 'top_executive') &&
                        canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setMinuteReportId(rep.id);
                              setMinuteTitle(`${rep.title} - İcra Tutanağı`);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                          >
                            <FilePlus2 className="w-3.5 h-3.5" />
                            <span>Tutanak Oluştur</span>
                          </button>
                        )}
                    </div>
                  </div>

                  <p className="text-sm text-[#E5E7EB] whitespace-pre-wrap leading-relaxed">
                    {rep.body_text}
                  </p>
                  <AttachmentList attachments={rep.attachments} />

                  {/* Replies */}
                  {rep.replies.length > 0 && (
                    <div className="pt-3 border-t border-[#C4C9D4]/20 space-y-2">
                      <div className="text-xs font-semibold text-white">Rapor Yanıtları</div>
                      {rep.replies.map((rp) => (
                        <div
                          key={rp.id}
                          className="p-3 rounded-lg bg-[#070609] border border-[#C4C9D4]/20 text-xs space-y-1"
                        >
                          <div className="text-[#B8BDC7]">
                            <span className="text-white font-medium">{rp.author_name}</span> ({rp.author_title}) ·{' '}
                            <span className="font-mono">{rp.created_at.slice(0, 16)}</span>
                          </div>
                          <p className="text-[#E5E7EB]">{rp.reply_text}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Quick reply box (only authorized audit/executive editors, never read-only) */}
                  {!effectiveReadOnly &&
                    (currentUser.scope === 'top_executive' ||
                      (getScopeRank(currentUser.scope) >= 2 &&
                        (currentUser.unit_slug === 'denetim-birimi' ||
                          currentUser.unit_slug === 'icra-birimi'))) && (
                      <div className="flex gap-2 pt-2">
                        <input
                          type="text"
                          value={replyTexts[rep.id] || ''}
                          onChange={(e) =>
                            setReplyTexts((prev) => ({ ...prev, [rep.id]: e.target.value }))
                          }
                          placeholder="Rapora yanıt yazın..."
                          className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                        />
                        <button
                          type="button"
                          onClick={() => handleReplyAuditReport(rep)}
                          className="px-4 py-2 text-xs font-medium rounded-lg border border-[#C4C9D4]/35 bg-[#0B090E] text-white hover:border-white hover:bg-[#17131E] cursor-pointer whitespace-nowrap"
                        >
                          Rapora Yanıt Ver
                        </button>
                      </div>
                    )}

                  {/* Linked Minutes */}
                  {rep.minutes.length > 0 && (
                    <div className="pt-3 border-t border-[#C4C9D4]/20 space-y-2">
                      <div className="text-xs font-semibold text-white">
                        İlişkili İcra Tutanakları ({rep.minutes.length})
                      </div>
                      {rep.minutes.map((m) => (
                        <div
                          key={m.id}
                          className="p-3.5 rounded-lg bg-[#070609] border border-[#C4C9D4]/30 text-xs space-y-1.5"
                        >
                          <div className="flex flex-wrap justify-between gap-2 text-[#B8BDC7]">
                            <span className="font-semibold text-white">{m.title}</span>
                            <span className="font-mono">
                              {m.minute_date} · {m.author_name}
                            </span>
                          </div>
                          <p className="text-[#E5E7EB] whitespace-pre-wrap">{m.body_text}</p>
                          <AttachmentList attachments={m.attachments} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {activeReportModal && (
            <div
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setActiveReportModal(null)}
            >
              <div
                className="max-w-2xl w-full bg-[#0E0C12] border border-[#C4C9D4]/35 rounded-xl p-6 space-y-4 max-h-[85vh] overflow-y-auto shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-4 border-b border-[#C4C9D4]/20 pb-3">
                  <div>
                    <div className="text-xs text-[#D1D5DB] font-mono">
                      Denetim Raporu #{activeReportModal.id} · {activeReportModal.report_date}
                    </div>
                    <h4 className="font-serif text-2xl font-semibold text-white">
                      {activeReportModal.title}
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveReportModal(null)}
                    className="px-3 py-1 text-xs rounded-md border border-[#C4C9D4]/30 bg-[#0B090E] text-white hover:border-white cursor-pointer"
                  >
                    Kapat
                  </button>
                </div>
                <p className="text-sm text-[#E5E7EB] whitespace-pre-wrap leading-relaxed">
                  {activeReportModal.body_text}
                </p>
                <AttachmentList attachments={activeReportModal.attachments} />
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: MARKETING GOALS & STRATEGIES */}
      {activeTab === 'mkt_goals' && (
        <MarketingWorkspacePanel
          unit={unit}
          councils={councils}
          units={units}
          directory={directory}
          currentUser={currentUser}
          canEdit={canEdit}
          goals={goals}
          strategies={strategies}
          onReload={loadAll}
          onDataChanged={onDataChanged}
          onShowSuccess={showSuccess}
          onShowError={showError}
        />
      )}

      {/* TAB: BUDGET & FINANCIAL LEDGER */}
      {activeTab === 'budget_ledger' && (
        <div className="space-y-6">
          {/* Mode Toggle + Period Selectors */}
          <div className="flex flex-wrap items-center justify-between gap-4 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex rounded-lg border border-[#C4C9D4]/25 bg-[#070609] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setBudgetViewMode('monthly')}
                  className={`px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
                    budgetViewMode === 'monthly'
                      ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                      : 'text-[#D1D5DB] hover:text-white'
                  }`}
                >
                  Aylık
                </button>
                <button
                  type="button"
                  onClick={() => setBudgetViewMode('yearly')}
                  className={`px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
                    budgetViewMode === 'yearly'
                      ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                      : 'text-[#D1D5DB] hover:text-white'
                  }`}
                >
                  Yıllık
                </button>
              </div>

              <select
                value={budgetYear}
                onChange={(e) => setBudgetYear(e.target.value)}
                aria-label="Yıl seçimi"
                className="px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
              >
                {budgetYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>

              {budgetViewMode === 'monthly' && (
                <>
                  <select
                    value={budgetMonth}
                    onChange={(e) => setBudgetMonth(e.target.value)}
                    aria-label="Ay seçimi"
                    className="px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  >
                    {TURKISH_MONTHS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={budgetSourceFilter}
                    onChange={(e) =>
                      setBudgetSourceFilter(
                        e.target.value as
                          | 'all'
                          | 'manual'
                          | 'sale'
                          | 'sale_refund'
                          | 'province_event'
                          | 'province_event_refund'
                      )
                    }
                    aria-label="Kaynak filtresi"
                    className="px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  >
                    <option value="all">Tüm Kaynaklar</option>
                    <option value="sale">Birim Satışları</option>
                    <option value="sale_refund">Satış İadeleri</option>
                    <option value="province_event">Teşkilat Etkinlikleri</option>
                    <option value="province_event_refund">Etkinlik İadeleri</option>
                    <option value="manual">Manuel Kayıtlar</option>
                  </select>
                </>
              )}
            </div>

            <div className="text-[11px] text-[#9CA3AF]">
              Birim satışları, iadeler ve teşkilat etkinlik ücretleri parça parça otomatik yansır.
            </div>
          </div>

          {/* 4 KPI Strip */}
          {budgetViewMode === 'monthly' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                  <div className="text-xs text-[#B8BDC7]">Aylık Toplam Gelir</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-400 mt-1">
                    {formatCurrency(totalIncome)}
                  </div>
                </div>
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                  <div className="text-xs text-[#B8BDC7]">Aylık Toplam Gider</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-rose-400 mt-1">
                    {formatCurrency(totalExpense)}
                  </div>
                </div>
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                  <div className="text-xs text-[#B8BDC7]">Aylık Net Bakiye</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                    {formatCurrency(netBalance)}
                  </div>
                </div>
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                  <div className="text-xs text-[#B8BDC7]">Kayıt Sayısı</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                    {monthlyEntriesBase.length}
                  </div>
                </div>
              </div>
              <div className="text-xs text-[#B8BDC7] px-1">
                Kaynak Dağılımı: Birim Satışları{' '}
                <span className="font-mono tabular-nums text-white">
                  {formatCurrency(monthlySourceTotals.unitSales)}
                </span>{' '}
                · Teşkilat Etkinlikleri{' '}
                <span className="font-mono tabular-nums text-white">
                  {formatCurrency(monthlySourceTotals.provinceEvents)}
                </span>{' '}
                · Manuel Gelir{' '}
                <span className="font-mono tabular-nums text-white">
                  {formatCurrency(monthlySourceTotals.manualIncome)}
                </span>{' '}
                · İadeler{' '}
                <span className="font-mono tabular-nums text-rose-300">
                  {formatCurrency(monthlySourceTotals.refunds)}
                </span>{' '}
                · Manuel Gider{' '}
                <span className="font-mono tabular-nums text-rose-300">
                  {formatCurrency(monthlySourceTotals.manualExpense)}
                </span>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                <div className="text-xs text-[#B8BDC7]">{budgetYear} Yıllık Toplam Gelir</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-400 mt-1">
                  {formatCurrency(yearlySummary.income)}
                </div>
              </div>
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                <div className="text-xs text-[#B8BDC7]">{budgetYear} Yıllık Toplam Gider</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-rose-400 mt-1">
                  {formatCurrency(yearlySummary.expense)}
                </div>
              </div>
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                <div className="text-xs text-[#B8BDC7]">{budgetYear} Yıllık Net Bakiye</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                  {formatCurrency(yearlySummary.net)}
                </div>
              </div>
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
                <div className="text-xs text-[#B8BDC7]">Toplam İşlem</div>
                <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                  {yearlySummary.count}
                </div>
              </div>
            </div>
          )}

          {budgetViewMode === 'yearly' ? (
            <div className="space-y-6">
              {/* 12-Month Breakdown Table */}
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3 overflow-x-auto">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-serif text-xl font-semibold text-white">
                    {budgetYear} Yılı Aylık Özet Tablosu
                  </h3>
                  <span className="text-[11px] text-[#9CA3AF]">
                    Detaylı kayıtları görmek için bir aya tıklayın.
                  </span>
                </div>
                <table className="w-full text-xs text-left border-collapse min-w-[760px]">
                  <thead>
                    <tr className="border-b border-[#C4C9D4]/20 text-[#B8BDC7]">
                      <th className="py-2.5 pr-3 font-medium">Ay</th>
                      <th className="py-2.5 px-2 text-right font-medium">Birim Satış</th>
                      <th className="py-2.5 px-2 text-right font-medium">Teşkilat</th>
                      <th className="py-2.5 px-2 text-right font-medium">Manuel Gelir</th>
                      <th className="py-2.5 px-2 text-right font-medium">İade Gideri</th>
                      <th className="py-2.5 px-2 text-right font-medium">Manuel Gider</th>
                      <th className="py-2.5 px-2 text-right font-medium text-emerald-300">Toplam Gelir</th>
                      <th className="py-2.5 px-2 text-right font-medium text-rose-300">Toplam Gider</th>
                      <th className="py-2.5 pl-2 text-right font-medium text-white">Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {yearlyMonthlyRows.map((row) => (
                      <tr
                        key={row.month}
                        onClick={() => {
                          setBudgetMonth(row.month);
                          setBudgetViewMode('monthly');
                        }}
                        className="border-b border-[#C4C9D4]/10 hover:bg-[#17131E] cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 pr-3 font-medium text-white">
                          {row.label}
                          {row.count > 0 && (
                            <span className="ml-1.5 font-mono text-[10px] text-[#9CA3AF]">
                              ({row.count})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#D1D5DB]">
                          {formatCurrency(row.unitSales)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#D1D5DB]">
                          {formatCurrency(row.provinceEvents)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#D1D5DB]">
                          {formatCurrency(row.manualIncome)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-rose-300/90">
                          {formatCurrency(row.refunds)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-rose-300/90">
                          {formatCurrency(row.manualExpense)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-emerald-400">
                          {formatCurrency(row.totalIncome)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-rose-400">
                          {formatCurrency(row.totalExpense)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums font-semibold text-white">
                          {formatCurrency(row.net)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Unit & Province Annual Breakdown */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3 overflow-x-auto">
                  <h4 className="font-serif text-lg font-semibold text-white">
                    Birim ve Kurul Bazlı Yıllık Dağılım
                  </h4>
                  {yearlyUnitBreakdown.length === 0 ? (
                    <p className="text-xs text-[#9CA3AF]">Bu yıl için kayıt bulunmuyor.</p>
                  ) : (
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#C4C9D4]/20 text-[#B8BDC7]">
                          <th className="py-2 pr-2 font-medium">Birim / Kurul</th>
                          <th className="py-2 px-2 text-right font-medium">Gelir</th>
                          <th className="py-2 px-2 text-right font-medium">Gider</th>
                          <th className="py-2 pl-2 text-right font-medium">Net</th>
                        </tr>
                      </thead>
                      <tbody>
                        {yearlyUnitBreakdown.map((item) => (
                          <tr key={item.label} className="border-b border-[#C4C9D4]/10">
                            <td className="py-2 pr-2 text-white">
                              {item.label}{' '}
                              <span className="font-mono text-[10px] text-[#9CA3AF]">
                                ({item.count})
                              </span>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums text-emerald-400">
                              {formatCurrency(item.income)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums text-rose-400">
                              {formatCurrency(item.expense)}
                            </td>
                            <td className="py-2 pl-2 text-right font-mono tabular-nums text-white font-semibold">
                              {formatCurrency(item.income - item.expense)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3 overflow-x-auto">
                  <h4 className="font-serif text-lg font-semibold text-white">
                    İl Teşkilatı Bazlı Yıllık Dağılım
                  </h4>
                  {yearlyProvinceBreakdown.length === 0 ? (
                    <p className="text-xs text-[#9CA3AF]">
                      Bu yıl için il teşkilatı bağlantılı gelir veya gider kaydı bulunmuyor.
                    </p>
                  ) : (
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#C4C9D4]/20 text-[#B8BDC7]">
                          <th className="py-2 pr-2 font-medium">İl Teşkilatı</th>
                          <th className="py-2 px-2 text-right font-medium">Gelir</th>
                          <th className="py-2 px-2 text-right font-medium">Gider</th>
                          <th className="py-2 pl-2 text-right font-medium">Net</th>
                        </tr>
                      </thead>
                      <tbody>
                        {yearlyProvinceBreakdown.map((item) => (
                          <tr key={item.label} className="border-b border-[#C4C9D4]/10">
                            <td className="py-2 pr-2 text-white">
                              {item.label}{' '}
                              <span className="font-mono text-[10px] text-[#9CA3AF]">
                                ({item.count})
                              </span>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums text-emerald-400">
                              {formatCurrency(item.income)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums text-rose-400">
                              {formatCurrency(item.expense)}
                            </td>
                            <td className="py-2 pl-2 text-right font-mono tabular-nums text-white font-semibold">
                              {formatCurrency(item.income - item.expense)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <>
              {canEdit && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Gelir Ekle */}
                  <form
                    onSubmit={(e) => handleAddFinance('gelir', e)}
                    className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3"
                  >
                    <div className="flex items-center gap-2 text-emerald-400">
                      <TrendingUp className="w-4 h-4" />
                      <h3 className="font-serif text-xl font-semibold text-white">Gelir Ekle</h3>
                    </div>
                    <input
                      type="text"
                      required
                      placeholder="Gelirin kaynağı"
                      value={incSource}
                      onChange={(e) => setIncSource(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        type="number"
                        min={0.01}
                        step="0.01"
                        required
                        placeholder="Gelir tutarı (TL)"
                        value={incAmount || ''}
                        onChange={(e) => setIncAmount(Number(e.target.value))}
                        className="px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF] font-mono tabular-nums"
                      />
                      <input
                        type="date"
                        required
                        value={incDate}
                        onChange={(e) => setIncDate(e.target.value)}
                        className="px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <select
                        value={incCouncilId}
                        onChange={(e) => setIncCouncilId(e.target.value)}
                        className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                      >
                        <option value="">İlgili Kurul (Opsiyonel)</option>
                        {councils.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={incUnitId}
                        onChange={(e) => setIncUnitId(e.target.value)}
                        className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                      >
                        <option value="">İlgili Birim (Opsiyonel)</option>
                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={incProvinceCode}
                        onChange={(e) => setIncProvinceCode(e.target.value)}
                        className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                      >
                        <option value="">İlgili İl Teşkilatı (Opsiyonel)</option>
                        {TURKEY_PROVINCES.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.code} {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <textarea
                      rows={2}
                      placeholder="Gelir açıklaması"
                      value={incDesc}
                      onChange={(e) => setIncDesc(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                    />
                    <AttachmentUploader
                      attachments={incAttachments}
                      onChange={setIncAttachments}
                      currentUser={currentUser}
                      category="gelir"
                      unitId={unit.id}
                      councilId={unit.council_id}
                    />
                    <button
                      type="submit"
                      className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                    >
                      Geliri Kaydet
                    </button>
                  </form>

                  {/* Gider Ekle */}
                  <form
                    onSubmit={(e) => handleAddFinance('gider', e)}
                    className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3"
                  >
                    <div className="flex items-center gap-2 text-rose-400">
                      <TrendingDown className="w-4 h-4" />
                      <h3 className="font-serif text-xl font-semibold text-white">Gider Ekle</h3>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        type="text"
                        required
                        placeholder="Giderin yapıldığı yer"
                        value={expPlace}
                        onChange={(e) => setExpPlace(e.target.value)}
                        className="px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Gider kategorisi"
                        value={expCategory}
                        onChange={(e) => setExpCategory(e.target.value)}
                        className="px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        type="number"
                        min={0.01}
                        step="0.01"
                        required
                        placeholder="Gider tutarı (TL)"
                        value={expAmount || ''}
                        onChange={(e) => setExpAmount(Number(e.target.value))}
                        className="px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF] font-mono tabular-nums"
                      />
                      <input
                        type="date"
                        required
                        value={expDate}
                        onChange={(e) => setExpDate(e.target.value)}
                        className="px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <select
                        value={expCouncilId}
                        onChange={(e) => setExpCouncilId(e.target.value)}
                        className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                      >
                        <option value="">İlgili Kurul (Opsiyonel)</option>
                        {councils.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={expUnitId}
                        onChange={(e) => setExpUnitId(e.target.value)}
                        className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                      >
                        <option value="">İlgili Birim (Opsiyonel)</option>
                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={expProvinceCode}
                        onChange={(e) => setExpProvinceCode(e.target.value)}
                        className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                      >
                        <option value="">İlgili İl Teşkilatı (Opsiyonel)</option>
                        {TURKEY_PROVINCES.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.code} {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <textarea
                      rows={2}
                      placeholder="Gider açıklaması (nereye / ne için harcandığı)"
                      value={expDesc}
                      onChange={(e) => setExpDesc(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                    />
                    <AttachmentUploader
                      attachments={expAttachments}
                      onChange={setExpAttachments}
                      currentUser={currentUser}
                      category="gider"
                      unitId={unit.id}
                      councilId={unit.council_id}
                      label="Fatura, Dekont veya Fotoğraf"
                    />
                    <button
                      type="submit"
                      className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                    >
                      Gideri Kaydet
                    </button>
                  </form>
                </div>
              )}

              {/* Separate Income & Expense Lists */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3">
                  <h4 className="font-serif text-lg font-semibold text-emerald-300">
                    Gelirler ({incomeRows.length})
                  </h4>
                  {incomeRows.length === 0 ? (
                    <p className="text-xs text-[#9CA3AF]">Bu dönem / filtre için gelir kaydı yok.</p>
                  ) : (
                    incomeRows.map((entry) => {
                      const isManual = !entry.source_type || entry.source_type === 'manual';
                      const targetParts = [
                        entry.related_unit_name,
                        entry.related_council_name,
                        entry.related_province_name
                          ? `${entry.related_province_code ? `${entry.related_province_code} ` : ''}${entry.related_province_name}`
                          : '',
                      ].filter(Boolean);
                      return (
                        <div
                          key={entry.id}
                          className="border border-[#C4C9D4]/20 bg-[#070609] rounded-lg p-3.5 space-y-1.5 text-xs"
                        >
                          <div className="flex justify-between gap-2">
                            <span className="font-semibold text-white">{entry.source_or_place}</span>
                            <span className="font-mono tabular-nums text-emerald-400 font-semibold whitespace-nowrap">
                              +{formatCurrency(entry.amount)}
                            </span>
                          </div>
                          <div className="text-[#9CA3AF]">
                            <span className="font-mono">{entry.entry_date}</span> ·{' '}
                            <span className="text-[#E5E7EB]">
                              {FINANCE_SOURCE_LABELS[entry.source_type || 'manual'] || 'Manuel'}
                            </span>{' '}
                            · {targetParts.length > 0 ? targetParts.join(' / ') : 'Genel'}
                          </div>
                          {entry.description && <p className="text-[#D1D5DB]">{entry.description}</p>}
                          <AttachmentList attachments={entry.attachments} />
                          {entry.revisions.length > 0 && (
                            <div className="pt-1.5 text-[11px] text-[#E5E7EB]">
                              Revizyon Geçmişi: Eski {formatCurrency(entry.revisions[0].previous_amount)} (
                              {entry.revisions[0].editor_name})
                            </div>
                          )}
                          {isManual ? (
                            canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingEntry(entry);
                                  setEditAmount(entry.amount);
                                  setEditSource(entry.source_or_place);
                                  setEditCategory(entry.category);
                                  setEditDesc(entry.description);
                                  setEditReason('');
                                }}
                                className="inline-flex items-center gap-1 text-[11px] text-[#B8BDC7] hover:text-white cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Düzenle (Denetim İzli)</span>
                              </button>
                            )
                          ) : (
                            <div className="text-[10px] text-[#9CA3AF]">
                              Otomatik yansıyan kayıt (kaynak modülden güncellenir)
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3">
                  <h4 className="font-serif text-lg font-semibold text-rose-300">
                    Giderler ({expenseRows.length})
                  </h4>
                  {expenseRows.length === 0 ? (
                    <p className="text-xs text-[#9CA3AF]">Bu dönem / filtre için gider kaydı yok.</p>
                  ) : (
                    expenseRows.map((entry) => {
                      const isManual = !entry.source_type || entry.source_type === 'manual';
                      const targetParts = [
                        entry.related_unit_name,
                        entry.related_council_name,
                        entry.related_province_name
                          ? `${entry.related_province_code ? `${entry.related_province_code} ` : ''}${entry.related_province_name}`
                          : '',
                      ].filter(Boolean);
                      return (
                        <div
                          key={entry.id}
                          className="border border-[#C4C9D4]/20 bg-[#070609] rounded-lg p-3.5 space-y-1.5 text-xs"
                        >
                          <div className="flex justify-between gap-2">
                            <span className="font-semibold text-white">
                              {entry.source_or_place} ({entry.category})
                            </span>
                            <span className="font-mono tabular-nums text-rose-400 font-semibold whitespace-nowrap">
                              -{formatCurrency(entry.amount)}
                            </span>
                          </div>
                          <div className="text-[#9CA3AF]">
                            <span className="font-mono">{entry.entry_date}</span> ·{' '}
                            <span className="text-[#E5E7EB]">
                              {FINANCE_SOURCE_LABELS[entry.source_type || 'manual'] || 'Manuel'}
                            </span>{' '}
                            · {targetParts.length > 0 ? targetParts.join(' / ') : 'Genel'}
                          </div>
                          {entry.description && <p className="text-[#D1D5DB]">{entry.description}</p>}
                          <AttachmentList attachments={entry.attachments} />
                          {entry.revisions.length > 0 && (
                            <div className="pt-1.5 text-[11px] text-[#E5E7EB]">
                              Revizyon Geçmişi: Eski {formatCurrency(entry.revisions[0].previous_amount)} (
                              {entry.revisions[0].editor_name})
                            </div>
                          )}
                          {isManual ? (
                            canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingEntry(entry);
                                  setEditAmount(entry.amount);
                                  setEditSource(entry.source_or_place);
                                  setEditCategory(entry.category);
                                  setEditDesc(entry.description);
                                  setEditReason('');
                                }}
                                className="inline-flex items-center gap-1 text-[11px] text-[#B8BDC7] hover:text-white cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Düzenle (Denetim İzli)</span>
                              </button>
                            )
                          ) : (
                            <div className="text-[10px] text-[#9CA3AF]">
                              Otomatik yansıyan iade kaydı (kaynak modülden güncellenir)
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </>
          )}

          {editingEntry && (
            <div
              className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
              onClick={() => setEditingEntry(null)}
            >
              <form
                onSubmit={handleSaveFinanceRevision}
                onClick={(e) => e.stopPropagation()}
                className="max-w-md w-full bg-[#0E0C12] border border-[#C4C9D4]/35 rounded-xl p-6 space-y-3 shadow-2xl"
              >
                <h4 className="font-serif text-xl font-semibold text-white">
                  Mali Kayıt Revizyonu #{editingEntry.id}
                </h4>
                <p className="text-xs text-[#B8BDC7]">
                  Önceki değerler değiştirilemez denetim geçmişinde korunacaktır.
                </p>
                <input
                  type="text"
                  required
                  value={editSource}
                  onChange={(e) => setEditSource(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
                <input
                  type="text"
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  value={editAmount}
                  onChange={(e) => setEditAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums"
                />
                <textarea
                  rows={2}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Değişiklik nedeni"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingEntry(null)}
                    className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] text-white hover:border-white cursor-pointer"
                  >
                    İptal
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
                  >
                    Revizyonu Kaydet
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* TAB: INTELLIGENCE REPORTS */}
      {activeTab === 'intel_reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {canEdit && (
            <form
              onSubmit={handleCreateIntelReport}
              className="lg:col-span-5 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3.5"
            >
              <h3 className="font-serif text-xl font-semibold text-white">
                İstihbarat Raporu Ekle
              </h3>
              <input
                type="text"
                required
                placeholder="Rapor başlığı"
                value={intelTitle}
                onChange={(e) => setIntelTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
              <input
                type="date"
                required
                value={intelDate}
                onChange={(e) => setIntelDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
              <textarea
                rows={4}
                required
                placeholder="Rapor metni..."
                value={intelBody}
                onChange={(e) => setIntelBody(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
              {panelType !== 'crisis' && (
                <div className="space-y-2 pt-1 text-xs">
                  <label className="flex items-center gap-2 text-[#E5E7EB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sendToCrisis}
                      onChange={(e) => setSendToCrisis(e.target.checked)}
                      className="accent-white"
                    />
                    <span>Raporu Güvenlik ve Kriz Yönetim Birimine Gönder</span>
                  </label>
                  <label className="flex items-center gap-2 text-[#E5E7EB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sendToChair}
                      onChange={(e) => setSendToChair(e.target.checked)}
                      className="accent-white"
                    />
                    <span>Kurul Başkanına Özel Bildirim İlet</span>
                  </label>
                </div>
              )}
              <AttachmentUploader
                attachments={intelAttachments}
                onChange={setIntelAttachments}
                currentUser={currentUser}
                category="istihbarat"
                unitId={unit.id}
                councilId={unit.council_id}
              />
              <button
                type="submit"
                className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
              >
                Raporu Kaydet
              </button>
            </form>
          )}

          <div className={`${canEdit ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3`}>
            <h3 className="font-serif text-xl font-semibold text-white">
              Birim Rapor Arşivi ({intelReports.length})
            </h3>
            {intelReports.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#9CA3AF]">
                Kayıtlı rapor bulunmamaktadır.
              </div>
            ) : (
              intelReports.map((ir) => (
                <div
                  key={ir.id}
                  className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-2"
                >
                  <div className="text-xs text-[#B8BDC7]">
                    <span className="font-mono text-[#D1D5DB]">{ir.report_date}</span> ·{' '}
                    {ir.author_name}
                    {ir.sent_to_crisis_unit ? ' · Kriz Birimine İletildi' : ''}
                  </div>
                  <h4 className="font-serif text-lg font-semibold text-white">{ir.title}</h4>
                  <p className="text-sm text-[#E5E7EB] whitespace-pre-wrap">{ir.body_text}</p>
                  <AttachmentList attachments={ir.attachments} />
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB: CRISIS INBOX */}
      {activeTab === 'crisis_inbox' && (
        <div className="space-y-4">
          <h3 className="font-serif text-xl font-semibold text-white">
            Gelen İstihbarat Raporları ({crisisInbox.length})
          </h3>
          {crisisInbox.length === 0 ? (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#9CA3AF]">
              İç veya Dış İstihbarat birimlerinden iletilmiş rapor bulunmamaktadır.
            </div>
          ) : (
            crisisInbox.map((ir) => (
              <div
                key={ir.id}
                className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-2"
              >
                <div className="text-xs text-[#D1D5DB]">
                  {ir.source_unit_name} · <span className="font-mono">{ir.report_date}</span> ·{' '}
                  {ir.author_name}
                </div>
                <h4 className="font-serif text-lg font-semibold text-white">{ir.title}</h4>
                <p className="text-sm text-[#E5E7EB] whitespace-pre-wrap">{ir.body_text}</p>
                <AttachmentList attachments={ir.attachments} />
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB: EMERGENCY PUBLISH */}
      {activeTab === 'emergency_publish' && (
        <form
          onSubmit={handlePublishEmergency}
          className="border border-rose-500/45 bg-[#1B0B10] rounded-xl p-6 space-y-4 max-w-2xl"
        >
          <div className="flex items-center gap-2 text-rose-300">
            <ShieldAlert className="w-5 h-5" />
            <h3 className="font-serif text-2xl font-semibold text-white">
              Acil Durum Bildirisi Gönder
            </h3>
          </div>
          <p className="text-xs text-rose-200/85">
            Bu bildiri yayınlandığı anda sistemdeki tüm kullanıcıların ekranında doğrudan görüntülenir
            ve siz sona erdirene kadar aktif kalır.
          </p>
          <input
            type="text"
            required
            placeholder="Bildiri başlığı"
            value={emTitle}
            onChange={(e) => setEmTitle(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-rose-500/40 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
          />
          <textarea
            rows={4}
            required
            placeholder="Acil durum bildirisi metni..."
            value={emBody}
            onChange={(e) => setEmBody(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-rose-500/40 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
          />
          <AttachmentUploader
            attachments={emAttachments}
            onChange={setEmAttachments}
            currentUser={currentUser}
            category="acil"
            visibility="all"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-rose-700 hover:bg-rose-600 text-white cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Acil Durum Bildirisini Yayınla</span>
          </button>
        </form>
      )}

      {/* TAB: DIRECTIVES */}
      {activeTab === 'directives' && (
        <DirectiveComposer
          currentUser={currentUser}
          councils={councils}
          units={units}
          onSent={onDataChanged}
        />
      )}

      {/* TAB: ASSIGNED CAMPAIGN GOALS (READ-ONLY FOR RECEIVING UNITS) */}
      {activeTab === 'assigned_goals' && (
        <div className="space-y-4">
          <div className="border-b border-[#C4C9D4]/20 pb-3">
            <h3 className="font-serif text-xl font-semibold text-white">
              İletilen Kampanya Hedefleri
            </h3>
            <p className="text-xs text-[#B8BDC7] mt-1">
              Reklam ve Kampanya Yönetim Birimi tarafından bu birim veya kurul üzerinden ilerlemesi için iletilen yıllık ve aylık hedefler.
            </p>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {assignedGoals.map((g) => {
              const items = Array.isArray(g.items) ? g.items : [];
              const rate = Math.min(100, Math.max(0, Number(g.completion_rate || 0)));
              return (
                <div
                  key={g.id}
                  className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8BDC7] font-mono tabular-nums">
                    <span>
                      {formatPeriodMonthTR(g.period_month)}
                      {g.start_date ? ` · Başlama: ${g.start_date}` : ''}
                      {g.duration_label ? ` · ${g.duration_label}` : ''}
                      {g.target_date ? ` · Bitiş: ${g.target_date}` : ''}
                    </span>
                    <span className={g.status === 'Tamamlandı' ? 'text-emerald-300' : 'text-white'}>
                      {g.status} · %{rate}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {g.parent_annual_goal_title && (
                      <div className="text-[11px] text-[#9CA3AF]">
                        Yıllık hedeften aktarıldı: {g.parent_annual_goal_title}
                      </div>
                    )}
                    <div className="font-serif text-lg font-semibold text-white">{g.title}</div>
                    {g.description && (
                      <p className="text-xs text-[#D1D5DB] whitespace-pre-wrap">{g.description}</p>
                    )}
                  </div>
                  <div className="h-1.5 rounded-full bg-[#1C1726] overflow-hidden">
                    <div
                      className={`h-full ${g.status === 'Tamamlandı' ? 'bg-emerald-300' : 'bg-[#EAECEF]'}`}
                      style={{ width: `${rate}%` }}
                    />
                  </div>
                  {items.length > 0 && (
                    <div className="border border-[#C4C9D4]/15 bg-[#070609] rounded-lg divide-y divide-[#C4C9D4]/10 max-h-56 overflow-y-auto">
                      {items.map((it, idx) => (
                        <div key={it.id} className="px-3 py-2 text-xs flex items-start gap-2">
                          <span className={it.completed ? 'text-emerald-300 font-mono' : 'text-[#9CA3AF] font-mono'}>
                            {it.completed ? '[x]' : '[ ]'}
                          </span>
                          <div className="min-w-0">
                            <div className={it.completed ? 'line-through text-[#9CA3AF]' : 'text-[#E5E7EB]'}>
                              {idx + 1}. {it.text}
                            </div>
                            {(it.start_date || it.duration_label) && (
                              <div className="text-[10px] text-[#9CA3AF] font-mono">
                                {[it.start_date ? `Başlama: ${it.start_date}` : '', it.duration_label || ''].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB: UNIT TO CHAIR NOTE */}
      {activeTab === 'chair_note' && (
        <form
          onSubmit={handleSendChairNote}
          className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-6 space-y-4 max-w-2xl"
        >
          <h3 className="font-serif text-xl font-semibold text-white">
            Kurul Başkanına Yazı ve Fotoğraf Gönder
          </h3>
          <p className="text-xs text-[#B8BDC7]">
            Alıcı Kurul: <span className="text-white font-medium">{unit.council_name}</span>
          </p>
          <input
            type="text"
            required
            placeholder="Yazı başlığı"
            value={chairMsgTitle}
            onChange={(e) => setChairMsgTitle(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
          />
          <textarea
            rows={4}
            required
            placeholder="Mesajınız..."
            value={chairMsgBody}
            onChange={(e) => setChairMsgBody(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
          />
          <AttachmentUploader
            attachments={chairMsgAttachments}
            onChange={setChairMsgAttachments}
            currentUser={currentUser}
            category="yazisma"
            visibility="council"
            councilId={unit.council_id}
          />
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Kurul Başkanına Gönder</span>
          </button>
        </form>
      )}
    </div>
  );
};
