import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Columns3,
  Edit3,
  History,
  Layers,
  LayoutGrid,
  Link2,
  List,
  Plus,
  Search,
  Send,
  Square,
  CheckSquare,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  computeCompletionFromItems,
  createMarketingGoal,
  createMarketingStrategy,
  sendMarketingGoal,
  transferAnnualGoalToMonths,
  updateMarketingGoal,
} from '../lib/portalStore';
import { formatPeriodMonthTR, TURKISH_MONTHS } from '../lib/turkeyProvinces';
import type {
  Council,
  DirectoryUser,
  FileAttachment,
  MarketingGoal,
  MarketingGoalDispatch,
  MarketingGoalItem,
  MarketingStrategy,
  PortalUser,
  Unit,
} from '../types/portal';
import { AttachmentList, AttachmentUploader } from './AttachmentField';

interface MarketingWorkspacePanelProps {
  unit: Unit;
  councils: Council[];
  units: Unit[];
  directory: DirectoryUser[];
  currentUser: PortalUser;
  canEdit: boolean;
  goals: MarketingGoal[];
  strategies: MarketingStrategy[];
  onReload: () => Promise<void>;
  onDataChanged?: () => void;
  onShowSuccess: (msg: string) => void;
  onShowError: (err: unknown) => void;
}

type SubTab = 'annual' | 'monthly' | 'strategies' | 'history';
type GoalViewMode = 'by_month' | 'table' | 'kanban';
type DispatchTargetType = 'person' | 'unit' | 'council';
type TransferMode = 'split_even' | 'by_item_month' | 'copy_all';

const GOAL_STATUSES = ['Planlandı', 'Devam ediyor', 'Tamamlandı', 'Ertelendi'] as const;

const TARGET_TYPE_LABELS: Record<DispatchTargetType, string> = {
  person: 'Kişi',
  unit: 'Birim',
  council: 'Kurul',
};

function makeItemId(): string {
  return `gi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isAnnualGoal(g: MarketingGoal): boolean {
  if (g.goal_type === 'yillik') return true;
  if (g.goal_type === 'aylik') return false;
  return /^\d{4}(-YIL)?$/i.test(g.period_month || '');
}

function getGoalYear(g: MarketingGoal): string {
  if (g.target_year && /^\d{4}$/.test(g.target_year)) return g.target_year;
  if (g.period_month && /^\d{4}/.test(g.period_month)) return g.period_month.slice(0, 4);
  if (g.target_date && /^\d{4}/.test(g.target_date)) return g.target_date.slice(0, 4);
  return String(new Date().getFullYear());
}

function getGoalPeriod(g: MarketingGoal): string {
  if (isAnnualGoal(g)) return `${getGoalYear(g)}-YIL`;
  if (g.period_month && /^\d{4}-\d{2}$/.test(g.period_month)) return g.period_month;
  if (g.target_date && /^\d{4}-\d{2}/.test(g.target_date)) return g.target_date.slice(0, 7);
  return new Date().toISOString().slice(0, 7);
}

function defaultEndDateOfMonth(periodMonth: string): string {
  const [yStr, mStr] = periodMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    return new Date().toISOString().slice(0, 10);
  }
  const lastDay = new Date(y, m, 0).getDate();
  return `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;
}

function monthShortLabel(mm?: string): string {
  if (!mm) return '';
  const code = mm.includes('-') ? mm.slice(5, 7) : mm;
  return TURKISH_MONTHS.find((m) => m.value === code)?.short || mm;
}

function monthFullLabel(mm?: string): string {
  if (!mm) return '';
  const code = mm.includes('-') ? mm.slice(5, 7) : mm;
  return TURKISH_MONTHS.find((m) => m.value === code)?.label || mm;
}

export const MarketingWorkspacePanel: React.FC<MarketingWorkspacePanelProps> = ({
  unit,
  councils,
  units,
  directory,
  currentUser,
  canEdit,
  goals,
  strategies,
  onReload,
  onDataChanged,
  onShowSuccess,
  onShowError,
}) => {
  const now = new Date();
  const currentYear = String(now.getFullYear());
  const currentMonth = String(now.getMonth() + 1).padStart(2, '0');
  const todayStr = now.toISOString().slice(0, 10);

  // Default to PRIMARY Annual Panel
  const [subTab, setSubTab] = useState<SubTab>('annual');
  const [selectedYear, setSelectedYear] = useState<string>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [viewMode, setViewMode] = useState<GoalViewMode>('by_month');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showCreateForm, setShowCreateForm] = useState<boolean>(false);

  // Create form (supports both Annual and Monthly)
  const [formType, setFormType] = useState<'yillik' | 'aylik'>('yillik');
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newYear, setNewYear] = useState(currentYear);
  const [newMonth, setNewMonth] = useState(currentMonth);
  const [newStartDate, setNewStartDate] = useState(todayStr);
  const [newDuration, setNewDuration] = useState('12 Ay');
  const [newTargetDate, setNewTargetDate] = useState(`${currentYear}-12-31`);
  const [newStatus, setNewStatus] = useState<string>('Planlandı');
  const [newRate, setNewRate] = useState<number>(0);
  const [newCouncilId, setNewCouncilId] = useState('');
  const [newUnitId, setNewUnitId] = useState('');
  const [newParentAnnualId, setNewParentAnnualId] = useState('');
  const [newItems, setNewItems] = useState<MarketingGoalItem[]>([]);
  const [draftItemText, setDraftItemText] = useState('');
  const [draftItemStart, setDraftItemStart] = useState('');
  const [draftItemDuration, setDraftItemDuration] = useState('');
  const [draftItemMonth, setDraftItemMonth] = useState('');
  const [draftItemUnitId, setDraftItemUnitId] = useState('');
  const [autoDispatchOnCreate, setAutoDispatchOnCreate] = useState(true);
  const [savingNewGoal, setSavingNewGoal] = useState(false);

  // Edit Goal Modal state
  const [editingGoal, setEditingGoal] = useState<MarketingGoal | null>(null);
  const [editType, setEditType] = useState<'yillik' | 'aylik'>('yillik');
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editYear, setEditYear] = useState(currentYear);
  const [editMonth, setEditMonth] = useState(currentMonth);
  const [editStartDate, setEditStartDate] = useState('');
  const [editDuration, setEditDuration] = useState('');
  const [editTargetDate, setEditTargetDate] = useState('');
  const [editStatus, setEditStatus] = useState('Planlandı');
  const [editRate, setEditRate] = useState(0);
  const [editCouncilId, setEditCouncilId] = useState('');
  const [editUnitId, setEditUnitId] = useState('');
  const [editItems, setEditItems] = useState<MarketingGoalItem[]>([]);
  const [editDraftItemText, setEditDraftItemText] = useState('');
  const [editDraftItemStart, setEditDraftItemStart] = useState('');
  const [editDraftItemDuration, setEditDraftItemDuration] = useState('');
  const [editDraftItemMonth, setEditDraftItemMonth] = useState('');
  const [editDraftItemUnitId, setEditDraftItemUnitId] = useState('');
  const [savingEditGoal, setSavingEditGoal] = useState(false);

  // Transfer Annual -> Monthly Modal state
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferSourceId, setTransferSourceId] = useState('');
  const [transferYear, setTransferYear] = useState(currentYear);
  const [transferMode, setTransferMode] = useState<TransferMode>('split_even');
  const [transferMonths, setTransferMonths] = useState<string[]>([currentMonth]);
  const [transferItemIds, setTransferItemIds] = useState<string[]>([]);
  const [transferItemMonthMap, setTransferItemMonthMap] = useState<Record<string, string>>({});
  const [transferCouncilId, setTransferCouncilId] = useState('');
  const [transferUnitId, setTransferUnitId] = useState('');
  const [transferAutoDispatch, setTransferAutoDispatch] = useState(true);
  const [transferring, setTransferring] = useState(false);

  // Send Goal Modal state
  const [sendingGoal, setSendingGoal] = useState<MarketingGoal | null>(null);
  const [dispatchType, setDispatchType] = useState<DispatchTargetType>('unit');
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);
  const [dispatchNote, setDispatchNote] = useState('');
  const [dispatchSearch, setDispatchSearch] = useState('');
  const [dispatching, setDispatching] = useState(false);

  // Toggling item state
  const [busyItemGoalId, setBusyItemGoalId] = useState<string | null>(null);

  // Strategies state
  const [stratTitle, setStratTitle] = useState('');
  const [stratDesc, setStratDesc] = useState('');
  const [stratDate, setStratDate] = useState(todayStr);
  const [stratAttachments, setStratAttachments] = useState<FileAttachment[]>([]);
  const [savingStrat, setSavingStrat] = useState(false);

  // History filter
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | DispatchTargetType>('all');
  const [historySearch, setHistorySearch] = useState('');

  // Partition goals into annual & monthly
  const annualGoals = useMemo(() => goals.filter(isAnnualGoal), [goals]);
  const monthlyGoals = useMemo(() => goals.filter((g) => !isAnnualGoal(g)), [goals]);

  const yearOptions = useMemo(() => {
    const set = new Set<string>(['2025', '2026', '2027', '2028', currentYear]);
    for (const g of goals) {
      const y = getGoalYear(g);
      if (/^\d{4}$/.test(y)) set.add(y);
    }
    return Array.from(set).sort();
  }, [goals, currentYear]);

  // Linked monthly goals count per annual goal ID
  const linkedMonthlyMap = useMemo(() => {
    const map = new Map<string, MarketingGoal[]>();
    for (const mg of monthlyGoals) {
      if (mg.parent_annual_goal_id) {
        const arr = map.get(mg.parent_annual_goal_id) || [];
        arr.push(mg);
        map.set(mg.parent_annual_goal_id, arr);
      }
    }
    return map;
  }, [monthlyGoals]);

  // Filtered Annual Goals
  const yearAnnualGoals = useMemo(
    () => annualGoals.filter((g) => getGoalYear(g) === selectedYear),
    [annualGoals, selectedYear]
  );

  const filteredAnnualGoals = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr');
    return yearAnnualGoals
      .filter((g) => {
        if (statusFilter !== 'all' && g.status !== statusFilter) return false;
        if (q) {
          const itemsHay = (g.items || []).map((it) => it.text).join(' ');
          const hay = `${g.title} ${g.description} ${g.assigned_council_name || ''} ${g.assigned_unit_name || ''} ${itemsHay}`.toLocaleLowerCase('tr');
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.start_date || a.target_date || '').localeCompare(b.start_date || b.target_date || ''));
  }, [yearAnnualGoals, statusFilter, searchQuery]);

  // Filtered Monthly Goals
  const yearMonthlyGoals = useMemo(
    () => monthlyGoals.filter((g) => getGoalYear(g) === selectedYear),
    [monthlyGoals, selectedYear]
  );

  const monthCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const m of TURKISH_MONTHS) map[m.value] = 0;
    for (const g of yearMonthlyGoals) {
      const mm = getGoalPeriod(g).slice(5, 7);
      if (map[mm] !== undefined) map[mm] += 1;
    }
    return map;
  }, [yearMonthlyGoals]);

  const filteredMonthlyGoals = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr');
    return yearMonthlyGoals
      .filter((g) => {
        if (selectedMonth !== 'all' && getGoalPeriod(g).slice(5, 7) !== selectedMonth) {
          return false;
        }
        if (statusFilter !== 'all' && g.status !== statusFilter) return false;
        if (q) {
          const itemsHay = (g.items || []).map((it) => it.text).join(' ');
          const hay = `${g.title} ${g.description} ${g.parent_annual_goal_title || ''} ${g.assigned_council_name || ''} ${g.assigned_unit_name || ''} ${itemsHay}`.toLocaleLowerCase('tr');
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          getGoalPeriod(a).localeCompare(getGoalPeriod(b)) ||
          (a.start_date || '').localeCompare(b.start_date || '') ||
          a.title.localeCompare(b.title, 'tr')
      );
  }, [yearMonthlyGoals, selectedMonth, statusFilter, searchQuery]);

  const goalsByMonth = useMemo(() => {
    const groups = new Map<string, MarketingGoal[]>();
    for (const g of filteredMonthlyGoals) {
      const p = getGoalPeriod(g);
      const arr = groups.get(p) || [];
      arr.push(g);
      groups.set(p, arr);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredMonthlyGoals]);

  // KPIs
  const annualKpi = useMemo(() => {
    const total = yearAnnualGoals.length;
    const totalItems = yearAnnualGoals.reduce((acc, g) => acc + (g.items?.length || 0), 0);
    const doneItems = yearAnnualGoals.reduce(
      (acc, g) => acc + (g.items?.filter((i) => i.completed).length || 0),
      0
    );
    const transferredCount = yearAnnualGoals.reduce(
      (acc, g) => acc + (linkedMonthlyMap.get(g.id)?.length || 0),
      0
    );
    return { total, totalItems, doneItems, transferredCount };
  }, [yearAnnualGoals, linkedMonthlyMap]);

  const monthlyKpi = useMemo(() => {
    const scope =
      selectedMonth === 'all'
        ? yearMonthlyGoals
        : yearMonthlyGoals.filter((g) => getGoalPeriod(g).slice(5, 7) === selectedMonth);
    const total = scope.length;
    const fromAnnual = scope.filter((g) => Boolean(g.parent_annual_goal_id)).length;
    const active = scope.filter((g) => g.status === 'Devam ediyor' || g.status === 'Planlandı').length;
    const avgRate =
      total > 0
        ? Math.round(scope.reduce((acc, g) => acc + Number(g.completion_rate || 0), 0) / total)
        : 0;
    return { total, fromAnnual, active, avgRate };
  }, [yearMonthlyGoals, selectedMonth]);

  // Flattened dispatch history across all goals
  const dispatchHistory = useMemo(() => {
    const rows: Array<MarketingGoalDispatch & { goal_id: string; goal_title: string; period_month: string; is_annual: boolean }> = [];
    for (const g of goals) {
      const list = Array.isArray(g.sent_targets) ? g.sent_targets : [];
      for (const item of list) {
        rows.push({
          ...item,
          goal_id: g.id,
          goal_title: g.title,
          period_month: getGoalPeriod(g),
          is_annual: isAnnualGoal(g),
        });
      }
    }
    const q = historySearch.trim().toLocaleLowerCase('tr');
    return rows
      .filter((r) => {
        if (historyTypeFilter !== 'all' && r.target_type !== historyTypeFilter) return false;
        if (q) {
          const hay = `${r.goal_title} ${r.target_name} ${r.note} ${r.sent_by_name} ${formatPeriodMonthTR(r.period_month)}`.toLocaleLowerCase('tr');
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.sent_at || '').localeCompare(a.sent_at || ''));
  }, [goals, historyTypeFilter, historySearch]);

  const totalDispatchCount = useMemo(
    () =>
      goals.reduce(
        (sum, g) => sum + (Array.isArray(g.sent_targets) ? g.sent_targets.length : 0),
        0
      ),
    [goals]
  );

  // Active directory & filtered dispatch targets
  const activeDirectory = useMemo(
    () => directory.filter((u) => u.is_active !== 0 && u.is_archived !== 1),
    [directory]
  );

  const filteredDispatchTargets = useMemo(() => {
    const q = dispatchSearch.trim().toLocaleLowerCase('tr');
    if (dispatchType === 'person') {
      return activeDirectory
        .filter((u) =>
          !q
            ? true
            : `${u.full_name} ${u.custom_title} ${u.role_title} ${u.username}`
                .toLocaleLowerCase('tr')
                .includes(q)
        )
        .map((u) => ({
          id: u.uid,
          label: u.full_name || u.username,
          sub: u.custom_title || u.role_title || u.username,
        }));
    }
    if (dispatchType === 'unit') {
      return units
        .filter((u) =>
          !q ? true : `${u.name} ${u.council_name || ''}`.toLocaleLowerCase('tr').includes(q)
        )
        .map((u) => ({
          id: u.id,
          label: u.name,
          sub: u.council_name || '',
        }));
    }
    return councils
      .filter((c) =>
        !q ? true : `${c.name} ${c.chair_role_title || ''}`.toLocaleLowerCase('tr').includes(q)
      )
      .map((c) => ({
        id: c.id,
        label: c.name,
        sub: c.chair_role_title || 'Kurul',
      }));
  }, [dispatchType, dispatchSearch, activeDirectory, units, councils]);

  // Transfer modal source goal & preview
  const transferSourceGoal = useMemo(
    () => annualGoals.find((g) => g.id === transferSourceId) || null,
    [annualGoals, transferSourceId]
  );

  const transferPreview = useMemo(() => {
    if (!transferSourceGoal) return [];
    const items = (transferSourceGoal.items || []).filter((it) =>
      transferItemIds.includes(it.id)
    );
    const months = Array.from(new Set(transferMonths)).sort();
    if (transferMode === 'by_item_month') {
      const map = new Map<string, number>();
      for (const it of items) {
        const m = transferItemMonthMap[it.id] || it.target_month || '';
        if (/^(0[1-9]|1[0-2])$/.test(m)) {
          map.set(m, (map.get(m) || 0) + 1);
        }
      }
      return Array.from(map.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([mm, count]) => ({ mm, count }));
    }
    if (months.length === 0) return [];
    if (transferMode === 'copy_all') {
      return months.map((mm) => ({ mm, count: items.length }));
    }
    const map = new Map<string, number>();
    months.forEach((mm) => map.set(mm, 0));
    items.forEach((_, idx) => {
      const mm = months[idx % months.length];
      map.set(mm, (map.get(mm) || 0) + 1);
    });
    return months.map((mm) => ({ mm, count: map.get(mm) || 0 }));
  }, [transferSourceGoal, transferItemIds, transferMonths, transferMode, transferItemMonthMap]);

  // Helpers for opening create form
  const openCreateForm = (type: 'yillik' | 'aylik', monthVal?: string) => {
    setFormType(type);
    setNewTitle('');
    setNewDesc('');
    setNewYear(selectedYear);
    const m =
      monthVal && monthVal !== 'all'
        ? monthVal
        : selectedMonth !== 'all'
          ? selectedMonth
          : currentMonth;
    setNewMonth(m);
    if (type === 'yillik') {
      setNewStartDate(`${selectedYear}-01-01`);
      setNewDuration('12 Ay');
      setNewTargetDate(`${selectedYear}-12-31`);
    } else {
      setNewStartDate(`${selectedYear}-${m}-01`);
      setNewDuration('1 Ay');
      setNewTargetDate(defaultEndDateOfMonth(`${selectedYear}-${m}`));
    }
    setNewStatus('Planlandı');
    setNewRate(0);
    setNewCouncilId('');
    setNewUnitId('');
    setNewParentAnnualId('');
    setNewItems([]);
    setDraftItemText('');
    setDraftItemStart('');
    setDraftItemDuration('');
    setDraftItemMonth(type === 'aylik' ? m : '');
    setDraftItemUnitId('');
    setAutoDispatchOnCreate(true);
    setShowCreateForm(true);
  };

  const addDraftItemToCreate = () => {
    const clean = draftItemText.trim();
    if (!clean) return;
    const uObj = draftItemUnitId ? units.find((u) => u.id === draftItemUnitId) : undefined;
    setNewItems((prev) => [
      ...prev,
      {
        id: makeItemId(),
        text: clean.slice(0, 400),
        completed: false,
        start_date: draftItemStart || undefined,
        duration_label: draftItemDuration.trim() || undefined,
        target_month: draftItemMonth || undefined,
        assigned_unit_id: uObj?.id || undefined,
        assigned_unit_name: uObj?.name || undefined,
        assigned_council_id: uObj?.council_id || undefined,
        assigned_council_name: uObj?.council_name || undefined,
      },
    ]);
    setDraftItemText('');
    setDraftItemStart('');
    setDraftItemDuration('');
    setDraftItemMonth(formType === 'aylik' ? newMonth : '');
    setDraftItemUnitId('');
  };

  const addDraftItemToEdit = () => {
    const clean = editDraftItemText.trim();
    if (!clean) return;
    const uObj = editDraftItemUnitId ? units.find((u) => u.id === editDraftItemUnitId) : undefined;
    setEditItems((prev) => [
      ...prev,
      {
        id: makeItemId(),
        text: clean.slice(0, 400),
        completed: false,
        start_date: editDraftItemStart || undefined,
        duration_label: editDraftItemDuration.trim() || undefined,
        target_month: editDraftItemMonth || undefined,
        assigned_unit_id: uObj?.id || undefined,
        assigned_unit_name: uObj?.name || undefined,
        assigned_council_id: uObj?.council_id || undefined,
        assigned_council_name: uObj?.council_name || undefined,
      },
    ]);
    setEditDraftItemText('');
    setEditDraftItemStart('');
    setEditDraftItemDuration('');
    setEditDraftItemMonth('');
    setEditDraftItemUnitId('');
  };

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setSavingNewGoal(true);
    try {
      const pendingItems = [...newItems];
      if (draftItemText.trim()) {
        const uObj = draftItemUnitId ? units.find((u) => u.id === draftItemUnitId) : undefined;
        pendingItems.push({
          id: makeItemId(),
          text: draftItemText.trim().slice(0, 400),
          completed: false,
          start_date: draftItemStart || undefined,
          duration_label: draftItemDuration.trim() || undefined,
          target_month: draftItemMonth || undefined,
          assigned_unit_id: uObj?.id || undefined,
          assigned_unit_name: uObj?.name || undefined,
        });
      }

      const councilObj = councils.find((c) => c.id === newCouncilId);
      const unitObj = units.find((u) => u.id === newUnitId);
      const parentObj = annualGoals.find((g) => g.id === newParentAnnualId);
      const period = formType === 'yillik' ? `${newYear}-YIL` : `${newYear}-${newMonth}`;
      const rate = pendingItems.length > 0 ? computeCompletionFromItems(pendingItems, newRate) : newRate;

      const createdId = await createMarketingGoal(currentUser, unit, {
        goal_type: formType,
        target_year: newYear,
        period_month: period,
        title: newTitle,
        description: newDesc,
        start_date: newStartDate,
        duration_label: newDuration,
        target_date:
          newTargetDate ||
          (formType === 'yillik' ? `${newYear}-12-31` : defaultEndDateOfMonth(period)),
        parent_annual_goal_id: formType === 'aylik' && parentObj ? parentObj.id : '',
        parent_annual_goal_title: formType === 'aylik' && parentObj ? parentObj.title : '',
        assigned_council_id: councilObj?.id || unitObj?.council_id || '',
        assigned_council_name: councilObj?.name || unitObj?.council_name || '',
        assigned_unit_id: unitObj?.id || '',
        assigned_unit_name: unitObj?.name || '',
        items: pendingItems,
        status: newStatus,
        completion_rate: rate,
      });

      if (autoDispatchOnCreate && (unitObj || councilObj)) {
        const tempGoal: MarketingGoal = {
          id: createdId,
          council_id: unit.council_id,
          unit_id: unit.id,
          unit_name: unit.name,
          council_name: unit.council_name,
          goal_type: formType,
          target_year: newYear,
          period_month: period,
          title: newTitle.trim(),
          description: newDesc.trim(),
          start_date: newStartDate,
          duration_label: newDuration,
          target_date: newTargetDate,
          parent_annual_goal_id: formType === 'aylik' && parentObj ? parentObj.id : '',
          parent_annual_goal_title: formType === 'aylik' && parentObj ? parentObj.title : '',
          assigned_council_id: councilObj?.id || unitObj?.council_id || '',
          assigned_council_name: councilObj?.name || unitObj?.council_name || '',
          assigned_unit_id: unitObj?.id || '',
          assigned_unit_name: unitObj?.name || '',
          items: pendingItems,
          status: newStatus,
          completion_rate: rate,
          sent_targets: [],
          author_uid: currentUser.uid,
          author_name: currentUser.full_name || currentUser.username,
          created_at: new Date().toISOString(),
        };
        if (unitObj) {
          await sendMarketingGoal(currentUser, tempGoal, councils, units, activeDirectory, {
            target_type: 'unit',
            target_ids: [unitObj.id],
            note: `${formType === 'yillik' ? 'Yıllık ana hedef' : 'Aylık hedef'} oluşturuldu ve biriminize iletildi.`,
          });
        }
        if (councilObj) {
          await sendMarketingGoal(currentUser, tempGoal, councils, units, activeDirectory, {
            target_type: 'council',
            target_ids: [councilObj.id],
            note: `${formType === 'yillik' ? 'Yıllık ana hedef' : 'Aylık hedef'} oluşturuldu ve kurulunuza iletildi.`,
          });
        }
      }

      setSelectedYear(newYear);
      setShowCreateForm(false);
      await onReload();
      onDataChanged?.();
      onShowSuccess(
        `${formatPeriodMonthTR(period)} hedefine ${pendingItems.length} madde ile kaydedildi${
          autoDispatchOnCreate && (unitObj || councilObj) ? ' ve ilgili birim/kurula iletildi.' : '.'
        }`
      );
    } catch (err) {
      onShowError(err);
    } finally {
      setSavingNewGoal(false);
    }
  };

  const openEditModal = (goal: MarketingGoal) => {
    const annual = isAnnualGoal(goal);
    const period = getGoalPeriod(goal);
    setEditingGoal(goal);
    setEditType(annual ? 'yillik' : 'aylik');
    setEditTitle(goal.title);
    setEditDesc(goal.description || '');
    setEditYear(getGoalYear(goal));
    setEditMonth(annual ? currentMonth : period.slice(5, 7) || currentMonth);
    setEditStartDate(goal.start_date || '');
    setEditDuration(goal.duration_label || '');
    setEditTargetDate(goal.target_date || '');
    setEditStatus(goal.status || 'Planlandı');
    setEditRate(Number(goal.completion_rate || 0));
    setEditCouncilId(goal.assigned_council_id || '');
    setEditUnitId(goal.assigned_unit_id || '');
    setEditItems(Array.isArray(goal.items) ? goal.items.map((i) => ({ ...i })) : []);
    setEditDraftItemText('');
    setEditDraftItemStart('');
    setEditDraftItemDuration('');
    setEditDraftItemMonth('');
    setEditDraftItemUnitId('');
  };

  const handleSaveEditGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGoal) return;
    setSavingEditGoal(true);
    try {
      const pendingItems = [...editItems];
      if (editDraftItemText.trim()) {
        const uObj = editDraftItemUnitId ? units.find((u) => u.id === editDraftItemUnitId) : undefined;
        pendingItems.push({
          id: makeItemId(),
          text: editDraftItemText.trim().slice(0, 400),
          completed: false,
          start_date: editDraftItemStart || undefined,
          duration_label: editDraftItemDuration.trim() || undefined,
          target_month: editDraftItemMonth || undefined,
          assigned_unit_id: uObj?.id || undefined,
          assigned_unit_name: uObj?.name || undefined,
        });
      }
      const councilObj = councils.find((c) => c.id === editCouncilId);
      const unitObj = units.find((u) => u.id === editUnitId);
      const period = editType === 'yillik' ? `${editYear}-YIL` : `${editYear}-${editMonth}`;
      const rate = pendingItems.length > 0 ? computeCompletionFromItems(pendingItems, editRate) : editRate;
      await updateMarketingGoal(currentUser, editingGoal.id, {
        goal_type: editType,
        target_year: editYear,
        period_month: period,
        title: editTitle,
        description: editDesc,
        start_date: editStartDate,
        duration_label: editDuration,
        target_date:
          editTargetDate ||
          (editType === 'yillik' ? `${editYear}-12-31` : defaultEndDateOfMonth(period)),
        assigned_council_id: councilObj?.id || unitObj?.council_id || '',
        assigned_council_name: councilObj?.name || unitObj?.council_name || '',
        assigned_unit_id: unitObj?.id || '',
        assigned_unit_name: unitObj?.name || '',
        items: pendingItems,
        status: editStatus,
        completion_rate: rate,
      });
      setEditingGoal(null);
      await onReload();
      onDataChanged?.();
      onShowSuccess('Hedef bilgileri ve maddeler güncellendi.');
    } catch (err) {
      onShowError(err);
    } finally {
      setSavingEditGoal(false);
    }
  };

  const handleToggleItem = async (goal: MarketingGoal, itemId: string) => {
    if (!canEdit) return;
    const currentItems = Array.isArray(goal.items) ? goal.items : [];
    const updated = currentItems.map((it) =>
      it.id === itemId ? { ...it, completed: !it.completed } : it
    );
    const rate = computeCompletionFromItems(updated, goal.completion_rate);
    const nextStatus =
      updated.length > 0 && updated.every((it) => it.completed)
        ? 'Tamamlandı'
        : updated.some((it) => it.completed) && goal.status === 'Planlandı'
          ? 'Devam ediyor'
          : goal.status;
    setBusyItemGoalId(goal.id);
    try {
      await updateMarketingGoal(currentUser, goal.id, {
        items: updated,
        status: nextStatus,
        completion_rate: rate,
      });
      await onReload();
      onDataChanged?.();
    } catch (err) {
      onShowError(err);
    } finally {
      setBusyItemGoalId(null);
    }
  };

  const handleQuickComplete = async (goal: MarketingGoal) => {
    try {
      const updatedItems = (goal.items || []).map((it) => ({ ...it, completed: true }));
      await updateMarketingGoal(currentUser, goal.id, {
        status: 'Tamamlandı',
        completion_rate: 100,
        items: updatedItems.length > 0 ? updatedItems : undefined,
      });
      await onReload();
      onDataChanged?.();
      onShowSuccess(`"${goal.title}" tamamlandı olarak işaretlendi.`);
    } catch (err) {
      onShowError(err);
    }
  };

  // Open Annual -> Monthly transfer modal
  const openTransferModal = (sourceGoal?: MarketingGoal) => {
    const picked = sourceGoal || yearAnnualGoals[0] || annualGoals[0] || null;
    if (!picked) {
      onShowError(new Error('Aktarım yapabilmek için önce bir yıllık hedef oluşturun.'));
      return;
    }
    const items = picked.items || [];
    const initialMap: Record<string, string> = {};
    items.forEach((it, idx) => {
      initialMap[it.id] =
        it.target_month && /^(0[1-9]|1[0-2])$/.test(it.target_month)
          ? it.target_month
          : String((idx % 12) + 1).padStart(2, '0');
    });
    const hasPresetMonths = items.some((it) => Boolean(it.target_month));
    setTransferSourceId(picked.id);
    setTransferYear(getGoalYear(picked));
    setTransferMode(hasPresetMonths ? 'by_item_month' : 'split_even');
    setTransferMonths(
      selectedMonth !== 'all'
        ? [selectedMonth]
        : ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']
    );
    setTransferItemIds(items.map((it) => it.id));
    setTransferItemMonthMap(initialMap);
    setTransferCouncilId(picked.assigned_council_id || '');
    setTransferUnitId(picked.assigned_unit_id || '');
    setTransferAutoDispatch(Boolean(picked.assigned_council_id || picked.assigned_unit_id));
    setTransferModalOpen(true);
  };

  const handleChangeTransferSource = (newId: string) => {
    setTransferSourceId(newId);
    const picked = annualGoals.find((g) => g.id === newId);
    if (!picked) return;
    const items = picked.items || [];
    const initialMap: Record<string, string> = {};
    items.forEach((it, idx) => {
      initialMap[it.id] =
        it.target_month && /^(0[1-9]|1[0-2])$/.test(it.target_month)
          ? it.target_month
          : String((idx % 12) + 1).padStart(2, '0');
    });
    setTransferYear(getGoalYear(picked));
    setTransferItemIds(items.map((it) => it.id));
    setTransferItemMonthMap(initialMap);
    setTransferCouncilId(picked.assigned_council_id || '');
    setTransferUnitId(picked.assigned_unit_id || '');
  };

  const toggleTransferMonth = (mm: string) => {
    setTransferMonths((prev) =>
      prev.includes(mm) ? prev.filter((x) => x !== mm) : [...prev, mm].sort()
    );
  };

  const toggleTransferItem = (id: string) => {
    setTransferItemIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleExecuteTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferSourceGoal) return;
    const hasItems = (transferSourceGoal.items || []).length > 0;
    if (hasItems && transferItemIds.length === 0) {
      onShowError(new Error('Lütfen aktarılacak en az bir madde seçin.'));
      return;
    }
    if (transferMode !== 'by_item_month' && transferMonths.length === 0) {
      onShowError(new Error('Lütfen hedef ay veya ayları seçin.'));
      return;
    }
    setTransferring(true);
    try {
      const cObj = councils.find((c) => c.id === transferCouncilId);
      const uObj = units.find((u) => u.id === transferUnitId);
      const res = await transferAnnualGoalToMonths(currentUser, unit, transferSourceGoal, {
        targetYear: transferYear,
        selectedItemIds: transferItemIds,
        targetMonths: transferMonths,
        mode: transferMode,
        itemMonthMap: transferItemMonthMap,
        assignedCouncilId: cObj?.id || uObj?.council_id || '',
        assignedCouncilName: cObj?.name || uObj?.council_name || '',
        assignedUnitId: uObj?.id || '',
        assignedUnitName: uObj?.name || '',
        autoDispatchToAssigned: transferAutoDispatch,
        councils,
        units,
        directoryUsers: activeDirectory,
      });
      setTransferModalOpen(false);
      setSelectedYear(transferYear);
      setSubTab('monthly');
      if (res.months.length === 1) {
        setSelectedMonth(res.months[0].slice(5, 7));
      } else {
        setSelectedMonth('all');
      }
      await onReload();
      onDataChanged?.();
      onShowSuccess(
        `${res.createdCount} aylık hedef oluşturuldu (${res.months
          .map(formatPeriodMonthTR)
          .join(', ')})${
          transferAutoDispatch && (cObj || uObj) ? ' ve ilgili birim/kurullara iletildi.' : '.'
        }`
      );
    } catch (err) {
      onShowError(err);
    } finally {
      setTransferring(false);
    }
  };

  // Send modal handlers
  const openSendModal = (goal: MarketingGoal) => {
    setSendingGoal(goal);
    if (goal.assigned_unit_id) {
      setDispatchType('unit');
      setSelectedTargetIds([goal.assigned_unit_id]);
    } else if (goal.assigned_council_id) {
      setDispatchType('council');
      setSelectedTargetIds([goal.assigned_council_id]);
    } else {
      setDispatchType('unit');
      setSelectedTargetIds([]);
    }
    setDispatchNote('');
    setDispatchSearch('');
  };

  const toggleTargetId = (id: string) => {
    setSelectedTargetIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleDispatchGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendingGoal) return;
    if (selectedTargetIds.length === 0) {
      onShowError(new Error('Lütfen en az bir alıcı seçin.'));
      return;
    }
    setDispatching(true);
    try {
      const sentCount = await sendMarketingGoal(
        currentUser,
        sendingGoal,
        councils,
        units,
        activeDirectory,
        {
          target_type: dispatchType,
          target_ids: selectedTargetIds,
          note: dispatchNote,
        }
      );
      setSendingGoal(null);
      await onReload();
      onDataChanged?.();
      onShowSuccess(
        `Hedef ${sentCount} ${TARGET_TYPE_LABELS[dispatchType].toLocaleLowerCase('tr')} hedefine başarıyla iletildi.`
      );
    } catch (err) {
      onShowError(err);
    } finally {
      setDispatching(false);
    }
  };

  const handleCreateStrategy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stratTitle.trim()) return;
    setSavingStrat(true);
    try {
      await createMarketingStrategy(currentUser, unit, {
        title: stratTitle,
        description: stratDesc,
        campaign_date: stratDate,
        attachment_ids: stratAttachments.map((a) => a.id),
      });
      setStratTitle('');
      setStratDesc('');
      setStratAttachments([]);
      await onReload();
      onDataChanged?.();
      onShowSuccess('Reklam ve kampanya stratejisi kaydedildi.');
    } catch (err) {
      onShowError(err);
    } finally {
      setSavingStrat(false);
    }
  };

  // Shared card renderer for both Annual and Monthly goals
  const renderGoalCard = (g: MarketingGoal) => {
    const annual = isAnnualGoal(g);
    const items = Array.isArray(g.items) ? g.items : [];
    const dispatches = Array.isArray(g.sent_targets) ? g.sent_targets : [];
    const linkedMonths = annual ? linkedMonthlyMap.get(g.id) || [] : [];
    const rate = Math.min(100, Math.max(0, Number(g.completion_rate || 0)));
    const doneCount = items.filter((i) => i.completed).length;

    return (
      <div
        key={g.id}
        className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3.5 flex flex-col"
      >
        {/* Quiet metadata row */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8BDC7]">
          <span className="font-mono tabular-nums">
            {formatPeriodMonthTR(getGoalPeriod(g))}
            {g.start_date ? ` · Başlama: ${g.start_date}` : ''}
            {g.duration_label ? ` · ${g.duration_label}` : ''}
            {g.target_date ? ` · Bitiş: ${g.target_date}` : ''}
          </span>
          <span
            className={
              g.status === 'Tamamlandı'
                ? 'text-emerald-300 font-medium font-mono tabular-nums'
                : g.status === 'Ertelendi'
                  ? 'text-amber-300 font-medium font-mono tabular-nums'
                  : 'text-white font-medium font-mono tabular-nums'
            }
          >
            {g.status} · %{rate}
          </span>
        </div>

        {/* Title, provenance & responsible council/unit */}
        <div className="space-y-1.5">
          {!annual && g.parent_annual_goal_title && (
            <div className="inline-flex items-center gap-1.5 text-[11px] text-[#C4C9D4]">
              <Link2 className="w-3 h-3 shrink-0" />
              <span>Yıllık hedeften aktarıldı: {g.parent_annual_goal_title}</span>
            </div>
          )}
          <div className="font-serif text-xl font-semibold text-white leading-snug">{g.title}</div>
          {(g.assigned_council_name || g.assigned_unit_name) && (
            <div className="text-[11px] text-[#D1D5DB]">
              {[
                g.assigned_council_name ? `Kurul: ${g.assigned_council_name}` : '',
                g.assigned_unit_name ? `Birim: ${g.assigned_unit_name}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
          {g.description && (
            <p className="text-xs text-[#D1D5DB] whitespace-pre-wrap leading-relaxed">
              {g.description}
            </p>
          )}
        </div>

        {/* Progress bar */}
        <div className="space-y-1">
          <div className="h-1.5 rounded-full bg-[#1C1726] overflow-hidden">
            <div
              className={`h-full transition-all ${
                g.status === 'Tamamlandı' ? 'bg-emerald-300' : 'bg-[#EAECEF]'
              }`}
              style={{ width: `${rate}%` }}
            />
          </div>
          {items.length > 0 && (
            <div className="flex items-center justify-between text-[11px] text-[#9CA3AF] font-mono tabular-nums">
              <span>
                {doneCount} / {items.length} madde tamamlandı
              </span>
              {annual && linkedMonths.length > 0 && (
                <span className="text-[#D1D5DB]">
                  {linkedMonths.length} aylık hedefe aktarıldı
                </span>
              )}
            </div>
          )}
        </div>

        {/* Itemized Checklist */}
        {items.length > 0 && (
          <div className="border border-[#C4C9D4]/15 bg-[#070609] rounded-lg divide-y divide-[#C4C9D4]/10 max-h-64 overflow-y-auto">
            {items.map((it, idx) => {
              const meta: string[] = [];
              if (it.start_date) meta.push(`Başlama: ${it.start_date}`);
              if (it.duration_label) meta.push(it.duration_label);
              if (it.target_month) meta.push(`Ay: ${monthFullLabel(it.target_month)}`);
              if (it.assigned_unit_name) meta.push(it.assigned_unit_name);
              const transferred = Array.isArray(it.transferred_months) ? it.transferred_months : [];
              return (
                <div
                  key={it.id}
                  className="px-3 py-2 flex items-start gap-2.5 text-xs"
                >
                  <button
                    type="button"
                    disabled={!canEdit || busyItemGoalId === g.id}
                    onClick={() => void handleToggleItem(g, it.id)}
                    className={`mt-0.5 shrink-0 ${
                      canEdit ? 'cursor-pointer hover:text-white' : 'cursor-default'
                    } ${it.completed ? 'text-emerald-300' : 'text-[#9CA3AF]'}`}
                    aria-label={it.completed ? 'Tamamlandı' : 'Tamamlanmadı'}
                  >
                    {it.completed ? (
                      <CheckSquare className="w-4 h-4" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div
                      className={`leading-snug ${
                        it.completed ? 'line-through text-[#9CA3AF]' : 'text-[#E5E7EB]'
                      }`}
                    >
                      <span className="font-mono text-[11px] text-[#9CA3AF] mr-1.5">
                        {idx + 1}.
                      </span>
                      {it.text}
                    </div>
                    {(meta.length > 0 || transferred.length > 0) && (
                      <div className="text-[10px] text-[#9CA3AF] font-mono">
                        {meta.join(' · ')}
                        {meta.length > 0 && transferred.length > 0 ? ' · ' : ''}
                        {transferred.length > 0 && (
                          <span className="text-[#C4C9D4]">
                            Aktarıldı: {transferred.map(monthShortLabel).join(', ')}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Dispatch info */}
        {dispatches.length > 0 && (
          <div className="text-[11px] text-[#C4C9D4] pt-1 border-t border-[#C4C9D4]/15">
            <span className="text-[#9CA3AF]">İletildi ({dispatches.length}): </span>
            {dispatches
              .slice(-3)
              .map((d) => `${d.target_name} (${TARGET_TYPE_LABELS[d.target_type]})`)
              .join(' · ')}
            {dispatches.length > 3 ? ` · +${dispatches.length - 3}` : ''}
          </div>
        )}

        {/* Actions */}
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#C4C9D4]/15 mt-auto">
            {annual && (
              <button
                type="button"
                onClick={() => openTransferModal(g)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Aylık Hedeflere Aktar</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openSendModal(g)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                annual
                  ? 'border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white'
                  : 'bg-[#EAECEF] hover:bg-white text-[#09080C]'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Kurula / Birime İlet</span>
            </button>
            <button
              type="button"
              onClick={() => openEditModal(g)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Düzenle</span>
            </button>
            {g.status !== 'Tamamlandı' && (
              <button
                type="button"
                onClick={() => void handleQuickComplete(g)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-emerald-300 hover:text-emerald-200 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Tamamla</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Primary Sub-Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#C4C9D4]/20 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSubTab('annual');
              setShowCreateForm(false);
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'annual'
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Yıllık Hedefler · Ana Panel ({annualGoals.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('monthly');
              setShowCreateForm(false);
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'monthly'
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Aylık Hedefler ({monthlyGoals.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('strategies')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'strategies'
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Kampanya Stratejileri ({strategies.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'history'
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>İletim Geçmişi ({totalDispatchCount})</span>
          </button>
        </div>

        {canEdit && (subTab === 'annual' || subTab === 'monthly') && (
          <div className="flex flex-wrap items-center gap-2">
            {subTab === 'monthly' && annualGoals.length > 0 && (
              <button
                type="button"
                onClick={() => openTransferModal()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white hover:border-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Yıllık Hedeften Aktar</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                showCreateForm
                  ? setShowCreateForm(false)
                  : openCreateForm(subTab === 'annual' ? 'yillik' : 'aylik')
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showCreateForm ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Formu Kapat</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {subTab === 'annual' ? 'Yeni Yıllık Hedef' : 'Yeni Aylık Hedef'}
                  </span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Create Goal Form (shared for Annual & Monthly) */}
      {canEdit && showCreateForm && (subTab === 'annual' || subTab === 'monthly') && (
        <form
          onSubmit={handleCreateGoal}
          className="border border-[#C4C9D4]/35 bg-[#0E0C12] rounded-xl p-5 space-y-5"
        >
          <div className="flex items-center justify-between gap-3 border-b border-[#C4C9D4]/20 pb-3">
            <div>
              <div className="text-[11px] text-[#B8BDC7] font-mono">
                {formType === 'yillik' ? 'Ana Planlama Paneli' : 'Aylık Uygulama Paneli'}
              </div>
              <h3 className="font-serif text-xl font-semibold text-white">
                {formType === 'yillik'
                  ? 'Yeni Yıllık Hedef Oluştur'
                  : 'Yeni Aylık Hedef Oluştur'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="p-1 text-[#9CA3AF] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Title & Period */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-6 space-y-1">
              <label className="text-xs text-[#D1D5DB]">Hedef Başlığı</label>
              <input
                type="text"
                required
                placeholder={
                  formType === 'yillik'
                    ? 'Örn: 2026 Yılı Büyüme ve Marka Bilinirliği Hedefleri'
                    : 'Örn: Şubat sosyal medya etkileşim kampanyası'
                }
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>
            <div className="md:col-span-3 space-y-1">
              <label className="text-xs text-[#D1D5DB]">Planlama Yılı</label>
              <select
                value={newYear}
                onChange={(e) => {
                  const y = e.target.value;
                  setNewYear(y);
                  if (formType === 'yillik') {
                    setNewStartDate(`${y}-01-01`);
                    setNewTargetDate(`${y}-12-31`);
                  } else {
                    setNewStartDate(`${y}-${newMonth}-01`);
                    setNewTargetDate(defaultEndDateOfMonth(`${y}-${newMonth}`));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            {formType === 'aylik' ? (
              <div className="md:col-span-3 space-y-1">
                <label className="text-xs text-[#D1D5DB]">Hedef Ayı</label>
                <select
                  value={newMonth}
                  onChange={(e) => {
                    const m = e.target.value;
                    setNewMonth(m);
                    setNewStartDate(`${newYear}-${m}-01`);
                    setNewTargetDate(defaultEndDateOfMonth(`${newYear}-${m}`));
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {TURKISH_MONTHS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="md:col-span-3 space-y-1">
                <label className="text-xs text-[#D1D5DB]">Durum</label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {GOAL_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Start Date, Duration, Target Date */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Uygulanmaya Başlanma Tarihi</label>
              <input
                type="date"
                value={newStartDate}
                onChange={(e) => setNewStartDate(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Uygulama Süresi / Dönem Notu</label>
              <input
                type="text"
                placeholder={formType === 'yillik' ? 'Örn: 12 Ay, Q1-Q4' : 'Örn: 4 Hafta, 1 Ay'}
                value={newDuration}
                onChange={(e) => setNewDuration(e.target.value)}
                maxLength={80}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Bitiş / Hedef Tarihi</label>
              <input
                type="date"
                value={newTargetDate}
                onChange={(e) => setNewTargetDate(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
              />
            </div>
          </div>

          {/* Responsible Council & Unit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">İlerleyecek Kurul</label>
              <select
                value={newCouncilId}
                onChange={(e) => setNewCouncilId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              >
                <option value="">Kurul seçilmedi</option>
                {councils.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">İlerleyecek Birim</label>
              <select
                value={newUnitId}
                onChange={(e) => {
                  const uid = e.target.value;
                  setNewUnitId(uid);
                  const uObj = units.find((u) => u.id === uid);
                  if (uObj && uObj.council_id && !newCouncilId) {
                    setNewCouncilId(uObj.council_id);
                  }
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              >
                <option value="">Birim seçilmedi</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                    {u.council_name ? ` (${u.council_name})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {formType === 'aylik' && annualGoals.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Bağlı Yıllık Hedef (Opsiyonel)</label>
                <select
                  value={newParentAnnualId}
                  onChange={(e) => setNewParentAnnualId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="">Bağımsız aylık hedef</option>
                  {annualGoals.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {getGoalYear(ag)} · {ag.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Durum</label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {GOAL_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Description */}
          <div className="space-y-1">
            <label className="text-xs text-[#D1D5DB]">Genel Açıklama ve Uygulama Notları</label>
            <textarea
              rows={2}
              placeholder="Hedef kapsamı, beklentiler veya ölçüm kriterleri..."
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
            />
          </div>

          {/* Item-by-item Builder */}
          <div className="space-y-3 border border-[#C4C9D4]/20 bg-[#070609] rounded-xl p-4">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-white">
                Madde Madde Hedefler ({newItems.length})
              </div>
              <span className="text-[11px] text-[#9CA3AF]">
                Yıllık maddeleri daha sonra aylara bölerek aktarabilirsiniz.
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
              <input
                type="text"
                placeholder="Hedef maddesi yazın ve + Madde Ekle'ye basın..."
                value={draftItemText}
                onChange={(e) => setDraftItemText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addDraftItemToCreate();
                  }
                }}
                maxLength={400}
                className="md:col-span-5 px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white placeholder:text-[#9CA3AF]"
              />
              <input
                type="date"
                value={draftItemStart}
                onChange={(e) => setDraftItemStart(e.target.value)}
                title="Madde başlama tarihi"
                className="md:col-span-2 px-2.5 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white font-mono"
              />
              <input
                type="text"
                placeholder="Süre"
                value={draftItemDuration}
                onChange={(e) => setDraftItemDuration(e.target.value)}
                maxLength={80}
                className="md:col-span-2 px-2.5 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white placeholder:text-[#9CA3AF]"
              />
              <select
                value={draftItemMonth}
                onChange={(e) => setDraftItemMonth(e.target.value)}
                title="Hedef ay"
                className="md:col-span-2 px-2.5 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
              >
                <option value="">Ay (Ops.)</option>
                {TURKISH_MONTHS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={addDraftItemToCreate}
                className="md:col-span-1 inline-flex items-center justify-center gap-1 px-2 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] cursor-pointer"
                title="Madde ekle"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#9CA3AF]">
              <span>Maddeye özel birim (opsiyonel):</span>
              <select
                value={draftItemUnitId}
                onChange={(e) => setDraftItemUnitId(e.target.value)}
                className="px-2 py-1 text-[11px] rounded-md border border-[#C4C9D4]/25 bg-[#0E0C12] text-white"
              >
                <option value="">Ana hedef birimi ile aynı</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>

            {newItems.length > 0 && (
              <div className="divide-y divide-[#C4C9D4]/10 border border-[#C4C9D4]/15 rounded-lg bg-[#0E0C12]">
                {newItems.map((it, idx) => (
                  <div
                    key={it.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-[#9CA3AF] mr-1.5">{idx + 1}.</span>
                      <span className="text-white">{it.text}</span>
                      {(it.start_date || it.duration_label || it.target_month || it.assigned_unit_name) && (
                        <div className="text-[10px] text-[#9CA3AF] font-mono mt-0.5">
                          {[
                            it.start_date ? `Başlama: ${it.start_date}` : '',
                            it.duration_label ? `Süre: ${it.duration_label}` : '',
                            it.target_month ? `Ay: ${monthFullLabel(it.target_month)}` : '',
                            it.assigned_unit_name ? `Birim: ${it.assigned_unit_name}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewItems((prev) => prev.filter((x) => x.id !== it.id))}
                      className="p-1 text-[#9CA3AF] hover:text-rose-300 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Auto-dispatch checkbox & Submit */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {(newCouncilId || newUnitId) ? (
              <label className="inline-flex items-center gap-2 text-xs text-[#E5E7EB] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoDispatchOnCreate}
                  onChange={(e) => setAutoDispatchOnCreate(e.target.checked)}
                  className="accent-[#EAECEF]"
                />
                <span>Kaydedildiğinde seçili kurul ve birime otomatik ilet</span>
              </label>
            ) : (
              <span className="text-[11px] text-[#9CA3AF]">
                İsterseniz kaydettikten sonra da kurul veya birime iletebilirsiniz.
              </span>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={savingNewGoal}
                className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-60 cursor-pointer"
              >
                {savingNewGoal
                  ? 'Kaydediliyor...'
                  : formType === 'yillik'
                    ? 'Yıllık Hedefi Kaydet'
                    : 'Aylık Hedefi Kaydet'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* SUB-TAB 1: YILLIK HEDEFLER (ANA PANEL) */}
      {subTab === 'annual' && (
        <div className="space-y-5">
          {/* Year selector bar */}
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-medium text-[#D1D5DB]">Ana Planlama Yılı</span>
              <div className="flex items-center gap-1.5">
                {yearOptions.map((y) => (
                  <button
                    key={y}
                    type="button"
                    onClick={() => setSelectedYear(y)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors cursor-pointer ${
                      selectedYear === y
                        ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                        : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/20 hover:border-white/60'
                    }`}
                  >
                    {y}
                  </button>
                ))}
              </div>
            </div>
            <div className="text-xs text-[#B8BDC7]">
              Yıllık hedefler madde madde girilir ve aylık hedeflere buradan bölünerek aktarılır.
            </div>
          </div>

          {/* 4-Column KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Yıllık Ana Hedef</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                {annualKpi.total}
              </div>
            </div>
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Toplam Madde</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                {annualKpi.totalItems}
              </div>
            </div>
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Tamamlanan Madde</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-300 mt-1">
                {annualKpi.doneItems}
              </div>
            </div>
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Aylığa Aktarılan Plan</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                {annualKpi.transferredCount}
              </div>
            </div>
          </div>

          {/* Filter bar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 max-w-sm min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Yıllık hedef, madde, kurul veya birim ara..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              <option value="all">Tüm Durumlar</option>
              {GOAL_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          {/* Annual Goals List */}
          {filteredAnnualGoals.length === 0 ? (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-10 text-center space-y-3">
              <div className="font-serif text-xl text-white">
                {selectedYear} yılı için henüz yıllık ana hedef yok
              </div>
              <p className="text-xs text-[#B8BDC7] max-w-md mx-auto">
                Yıllık hedeflerinizi madde madde ekleyip uygulanmaya başlanma tarihini ve ilerleyecek kurul/birimi seçerek başlatabilirsiniz.
              </p>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openCreateForm('yillik')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>İlk Yıllık Hedefi Oluştur</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {filteredAnnualGoals.map(renderGoalCard)}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: AYLIK HEDEFLER */}
      {subTab === 'monthly' && (
        <div className="space-y-5">
          {/* Year + Month selector panel */}
          <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="text-xs font-medium text-[#D1D5DB]">Planlama Yılı</span>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <div className="text-xs text-[#B8BDC7]">
                {selectedMonth === 'all'
                  ? `${selectedYear} yılı tüm aylar`
                  : `${formatPeriodMonthTR(`${selectedYear}-${selectedMonth}`)} dönemi`}
                {' · '}
                <span className="font-mono tabular-nums text-white">
                  {filteredMonthlyGoals.length} hedef
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-[repeat(13,minmax(0,1fr))] gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedMonth('all')}
                className={`px-2 py-2 rounded-lg text-xs transition-colors border text-center cursor-pointer ${
                  selectedMonth === 'all'
                    ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                    : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/20 hover:border-white/60'
                }`}
              >
                <div className="leading-tight">Tümü</div>
                <div className="font-mono tabular-nums text-[10px] opacity-80 mt-0.5">
                  {yearMonthlyGoals.length}
                </div>
              </button>
              {TURKISH_MONTHS.map((m) => {
                const count = monthCounts[m.value] || 0;
                const active = selectedMonth === m.value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => setSelectedMonth(m.value)}
                    className={`px-2 py-2 rounded-lg text-xs transition-colors border text-center cursor-pointer ${
                      active
                        ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                        : count > 0
                          ? 'bg-[#14101C] text-white border-[#C4C9D4]/35 hover:border-white/70'
                          : 'bg-[#070609] text-[#9CA3AF] border-[#C4C9D4]/15 hover:border-white/40 hover:text-white'
                    }`}
                  >
                    <div className="leading-tight">{m.label}</div>
                    <div className="font-mono tabular-nums text-[10px] opacity-80 mt-0.5">
                      {count}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4-column KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Aylık Hedef</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                {monthlyKpi.total}
              </div>
            </div>
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Yıllıktan Aktarılan</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                {monthlyKpi.fromAnnual}
              </div>
            </div>
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Planlanan / Devam Eden</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                {monthlyKpi.active}
              </div>
            </div>
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Ortalama İlerleme</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-300 mt-1">
                %{monthlyKpi.avgRate}
              </div>
            </div>
          </div>

          {/* Filter & View Mode Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <div className="relative flex-1 max-w-sm min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Aylık hedef, madde, kurul veya birim ara..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              >
                <option value="all">Tüm Durumlar</option>
                {GOAL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-lg p-1">
              <button
                type="button"
                onClick={() => setViewMode('by_month')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'by_month'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#D1D5DB] hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Aylara Göre</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#D1D5DB] hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>Liste / Tablo</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'kanban'
                    ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                    : 'text-[#D1D5DB] hover:text-white'
                }`}
              >
                <Columns3 className="w-3.5 h-3.5" />
                <span>Durum Panosu</span>
              </button>
            </div>
          </div>

          {/* Monthly Goals Display */}
          {filteredMonthlyGoals.length === 0 ? (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-10 text-center space-y-3">
              <div className="font-serif text-xl text-white">
                Bu dönem için aylık hedef bulunmuyor
              </div>
              <p className="text-xs text-[#B8BDC7] max-w-md mx-auto">
                Yıllık hedeflerinizden maddeleri bu aya bölerek aktarabilir veya yeni bir aylık hedef oluşturabilirsiniz.
              </p>
              {canEdit && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {annualGoals.length > 0 && (
                    <button
                      type="button"
                      onClick={() => openTransferModal()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] cursor-pointer"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>Yıllık Hedeften Aktar</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openCreateForm('aylik', selectedMonth)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Bu Aya Hedef Ekle</span>
                  </button>
                </div>
              )}
            </div>
          ) : viewMode === 'by_month' ? (
            <div className="space-y-6">
              {goalsByMonth.map(([period, list]) => (
                <div key={period} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-[#C4C9D4]/20 pb-2">
                    <div className="flex items-baseline gap-2.5">
                      <h4 className="font-serif text-xl font-semibold text-white">
                        {formatPeriodMonthTR(period)}
                      </h4>
                      <span className="text-xs text-[#B8BDC7] font-mono tabular-nums">
                        {list.length} hedef
                      </span>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openCreateForm('aylik', period.slice(5, 7))}
                        className="text-xs text-[#D1D5DB] hover:text-white hover:underline cursor-pointer"
                      >
                        + Bu aya ekle
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {list.map(renderGoalCard)}
                  </div>
                </div>
              ))}
            </div>
          ) : viewMode === 'table' ? (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#C4C9D4]/20 text-[#B8BDC7] bg-[#09070D]">
                      <th className="py-3 px-4 font-medium">Dönem</th>
                      <th className="py-3 px-4 font-medium">Hedef Başlığı</th>
                      <th className="py-3 px-4 font-medium">Başlama / Bitiş</th>
                      <th className="py-3 px-4 font-medium">Kurul / Birim</th>
                      <th className="py-3 px-4 font-medium text-right">Madde</th>
                      <th className="py-3 px-4 font-medium">Durum</th>
                      <th className="py-3 px-4 font-medium text-right">İlerleme</th>
                      {canEdit && <th className="py-3 px-4 font-medium text-right">İşlem</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#C4C9D4]/15">
                    {filteredMonthlyGoals.map((g) => {
                      const items = Array.isArray(g.items) ? g.items : [];
                      const done = items.filter((i) => i.completed).length;
                      return (
                        <tr key={g.id} className="hover:bg-[#161220] transition-colors">
                          <td className="py-3 px-4 font-mono whitespace-nowrap text-[#D1D5DB]">
                            {formatPeriodMonthTR(getGoalPeriod(g))}
                          </td>
                          <td className="py-3 px-4 min-w-[220px]">
                            <div className="font-medium text-white">{g.title}</div>
                            {g.parent_annual_goal_title && (
                              <div className="text-[10px] text-[#9CA3AF] mt-0.5">
                                Yıllık: {g.parent_annual_goal_title}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono whitespace-nowrap text-[#B8BDC7]">
                            {g.start_date || '-'} / {g.target_date || '-'}
                          </td>
                          <td className="py-3 px-4 text-[#D1D5DB] max-w-[180px] truncate">
                            {g.assigned_unit_name || g.assigned_council_name || '—'}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-[#D1D5DB]">
                            {items.length > 0 ? `${done}/${items.length}` : '—'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={
                                g.status === 'Tamamlandı'
                                  ? 'text-emerald-300 font-medium'
                                  : g.status === 'Ertelendi'
                                    ? 'text-amber-300 font-medium'
                                    : 'text-[#E5E7EB]'
                              }
                            >
                              {g.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-white">
                            %{g.completion_rate}
                          </td>
                          {canEdit && (
                            <td className="py-3 px-4 whitespace-nowrap text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openSendModal(g)}
                                  className="px-2.5 py-1 rounded-md bg-[#EAECEF] hover:bg-white text-[#09080C] font-semibold cursor-pointer"
                                >
                                  İlet
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(g)}
                                  className="px-2.5 py-1 rounded-md border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
                                >
                                  Düzenle
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
              {GOAL_STATUSES.map((status) => {
                const colGoals = filteredMonthlyGoals.filter((g) => g.status === status);
                return (
                  <div
                    key={status}
                    className="border border-[#C4C9D4]/20 bg-[#09070D]/80 rounded-xl p-3 space-y-3"
                  >
                    <div className="flex items-center justify-between px-1 pb-2 border-b border-[#C4C9D4]/15">
                      <span className="text-xs font-semibold text-white">{status}</span>
                      <span className="text-xs font-mono tabular-nums text-[#9CA3AF]">
                        {colGoals.length}
                      </span>
                    </div>
                    {colGoals.length === 0 ? (
                      <div className="text-[11px] text-[#9CA3AF] text-center py-4">
                        Kayıt yok
                      </div>
                    ) : (
                      <div className="space-y-3">{colGoals.map(renderGoalCard)}</div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: KAMPANYA STRATEJİLERİ */}
      {subTab === 'strategies' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {canEdit && (
            <form
              onSubmit={handleCreateStrategy}
              className="lg:col-span-5 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3"
            >
              <h3 className="font-serif text-xl font-semibold text-white">
                Yeni Reklam & Kampanya Stratejisi
              </h3>
              <input
                type="text"
                required
                placeholder="Strateji başlığı"
                value={stratTitle}
                onChange={(e) => setStratTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
              <input
                type="date"
                value={stratDate}
                onChange={(e) => setStratDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
              />
              <textarea
                rows={4}
                placeholder="Kampanya stratejisi, hedef kitle, mecra ve bütçe notları..."
                value={stratDesc}
                onChange={(e) => setStratDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
              <AttachmentUploader
                attachments={stratAttachments}
                onChange={setStratAttachments}
                currentUser={currentUser}
                category="strateji"
                unitId={unit.id}
                councilId={unit.council_id}
              />
              <button
                type="submit"
                disabled={savingStrat}
                className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-60 cursor-pointer"
              >
                {savingStrat ? 'Kaydediliyor...' : 'Strateji Kaydet'}
              </button>
            </form>
          )}

          <div className={canEdit ? 'lg:col-span-7 space-y-3' : 'lg:col-span-12 space-y-3'}>
            {strategies.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-10 text-center text-sm text-[#B8BDC7]">
                Henüz kayıtlı kampanya stratejisi bulunmuyor.
              </div>
            ) : (
              strategies.map((s) => (
                <div
                  key={s.id}
                  className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-2"
                >
                  <div className="text-xs text-[#B8BDC7] font-mono">
                    {s.campaign_date} · {s.author_name}
                  </div>
                  <div className="font-serif text-xl font-semibold text-white">{s.title}</div>
                  {s.description && (
                    <p className="text-xs text-[#E5E7EB] whitespace-pre-wrap leading-relaxed">
                      {s.description}
                    </p>
                  )}
                  <AttachmentList attachments={s.attachments} />
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: İLETİM GEÇMİŞİ */}
      {subTab === 'history' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 max-w-sm min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Hedef, alıcı veya not ara..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>
            <select
              value={historyTypeFilter}
              onChange={(e) => setHistoryTypeFilter(e.target.value as 'all' | DispatchTargetType)}
              className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              <option value="all">Tüm Alıcı Türleri</option>
              <option value="person">Kişi</option>
              <option value="unit">Birim</option>
              <option value="council">Kurul</option>
            </select>
          </div>

          {dispatchHistory.length === 0 ? (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-10 text-center text-sm text-[#B8BDC7]">
              Henüz iletilmiş hedef kaydı bulunmuyor.
            </div>
          ) : (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#C4C9D4]/20 text-[#B8BDC7] bg-[#09070D]">
                      <th className="py-3 px-4 font-medium">Tarih</th>
                      <th className="py-3 px-4 font-medium">Dönem</th>
                      <th className="py-3 px-4 font-medium">Hedef</th>
                      <th className="py-3 px-4 font-medium">Alıcı Türü</th>
                      <th className="py-3 px-4 font-medium">Alıcı</th>
                      <th className="py-3 px-4 font-medium">Not</th>
                      <th className="py-3 px-4 font-medium">İleten</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#C4C9D4]/15">
                    {dispatchHistory.map((row) => (
                      <tr key={row.id} className="hover:bg-[#161220]">
                        <td className="py-3 px-4 font-mono whitespace-nowrap text-[#B8BDC7]">
                          {row.sent_at ? row.sent_at.slice(0, 16).replace('T', ' ') : '-'}
                        </td>
                        <td className="py-3 px-4 font-mono whitespace-nowrap text-[#D1D5DB]">
                          {formatPeriodMonthTR(row.period_month)}
                        </td>
                        <td className="py-3 px-4 text-white font-medium min-w-[180px]">
                          {row.goal_title}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-[#D1D5DB]">
                          {TARGET_TYPE_LABELS[row.target_type]}
                        </td>
                        <td className="py-3 px-4 text-white whitespace-nowrap">
                          {row.target_name}
                        </td>
                        <td className="py-3 px-4 text-[#B8BDC7] max-w-[260px]">
                          {row.note || '—'}
                        </td>
                        <td className="py-3 px-4 text-[#D1D5DB] whitespace-nowrap">
                          {row.sent_by_name}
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

      {/* TRANSFER ANNUAL -> MONTHLY MODAL */}
      {transferModalOpen && transferSourceGoal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleExecuteTransfer}
            className="w-full max-w-3xl border border-[#C4C9D4]/35 bg-[#0E0C12] rounded-2xl p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#C4C9D4]/20 pb-3">
              <div className="min-w-0">
                <div className="text-[11px] text-[#B8BDC7] font-mono">
                  Yıllık Ana Panel → Aylık Hedefler
                </div>
                <h3 className="font-serif text-2xl font-semibold text-white">
                  Yıllık Hedefi Aylara Böl & Aktar
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="p-1 text-[#9CA3AF] hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Source annual goal + year */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-3 space-y-1">
                <label className="text-xs text-[#D1D5DB]">Kaynak Yıllık Hedef</label>
                <select
                  value={transferSourceId}
                  onChange={(e) => handleChangeTransferSource(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {annualGoals.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {getGoalYear(ag)} · {ag.title} ({ag.items?.length || 0} madde)
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Hedef Yıl</label>
                <select
                  value={transferYear}
                  onChange={(e) => setTransferYear(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Transfer mode */}
            <div className="space-y-2">
              <label className="text-xs text-[#D1D5DB]">Aktarım Yöntemi</label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setTransferMode('split_even')}
                  className={`px-3 py-2.5 rounded-lg border text-xs text-left transition-colors cursor-pointer ${
                    transferMode === 'split_even'
                      ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                      : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/25 hover:border-white'
                  }`}
                >
                  <div>Aylara Eşit Böl</div>
                  <div className="text-[10px] opacity-80 font-normal mt-0.5">
                    Maddeleri seçili aylara sırayla dağıtır
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setTransferMode('by_item_month')}
                  className={`px-3 py-2.5 rounded-lg border text-xs text-left transition-colors cursor-pointer ${
                    transferMode === 'by_item_month'
                      ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                      : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/25 hover:border-white'
                  }`}
                >
                  <div>Madde Bazlı Ay Seç</div>
                  <div className="text-[10px] opacity-80 font-normal mt-0.5">
                    Her maddenin hangi aya gideceğini seçin
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setTransferMode('copy_all')}
                  className={`px-3 py-2.5 rounded-lg border text-xs text-left transition-colors cursor-pointer ${
                    transferMode === 'copy_all'
                      ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                      : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/25 hover:border-white'
                  }`}
                >
                  <div>Her Aya Kopyala</div>
                  <div className="text-[10px] opacity-80 font-normal mt-0.5">
                    Seçili maddelerin tümünü her aya ekler
                  </div>
                </button>
              </div>
            </div>

            {/* Target months (when split_even or copy_all) */}
            {transferMode !== 'by_item_month' && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs text-[#D1D5DB]">
                    Aktarılacak Aylar ({transferMonths.length} seçili)
                  </label>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setTransferMonths(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'])
                      }
                      className="text-[#D1D5DB] hover:text-white hover:underline cursor-pointer"
                    >
                      Tüm Yıl
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferMonths(['01', '02', '03'])}
                      className="text-[#D1D5DB] hover:text-white hover:underline cursor-pointer"
                    >
                      Ç1
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferMonths(['04', '05', '06'])}
                      className="text-[#D1D5DB] hover:text-white hover:underline cursor-pointer"
                    >
                      Ç2
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferMonths(['07', '08', '09'])}
                      className="text-[#D1D5DB] hover:text-white hover:underline cursor-pointer"
                    >
                      Ç3
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferMonths(['10', '11', '12'])}
                      className="text-[#D1D5DB] hover:text-white hover:underline cursor-pointer"
                    >
                      Ç4
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferMonths([])}
                      className="text-[#9CA3AF] hover:text-white hover:underline cursor-pointer"
                    >
                      Temizle
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {TURKISH_MONTHS.map((m) => {
                    const active = transferMonths.includes(m.value);
                    return (
                      <button
                        key={m.value}
                        type="button"
                        onClick={() => toggleTransferMonth(m.value)}
                        className={`px-2 py-2 rounded-lg text-xs border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                            : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/20 hover:border-white/60'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Item selection */}
            {(transferSourceGoal.items || []).length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs text-[#D1D5DB]">
                    Aktarılacak Maddeler ({transferItemIds.length}/
                    {transferSourceGoal.items?.length || 0})
                  </label>
                  <div className="flex items-center gap-3 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setTransferItemIds((transferSourceGoal.items || []).map((i) => i.id))
                      }
                      className="text-[#D1D5DB] hover:text-white hover:underline cursor-pointer"
                    >
                      Tümünü Seç
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferItemIds([])}
                      className="text-[#9CA3AF] hover:text-white hover:underline cursor-pointer"
                    >
                      Temizle
                    </button>
                  </div>
                </div>
                <div className="border border-[#C4C9D4]/20 bg-[#070609] rounded-xl divide-y divide-[#C4C9D4]/10 max-h-56 overflow-y-auto">
                  {(transferSourceGoal.items || []).map((it, idx) => {
                    const checked = transferItemIds.includes(it.id);
                    return (
                      <div
                        key={it.id}
                        className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleTransferItem(it.id)}
                            className="accent-[#EAECEF] shrink-0"
                          />
                          <span className="truncate text-[#E5E7EB]">
                            <span className="font-mono text-[#9CA3AF] mr-1.5">{idx + 1}.</span>
                            {it.text}
                          </span>
                        </label>
                        {transferMode === 'by_item_month' && checked && (
                          <select
                            value={transferItemMonthMap[it.id] || '01'}
                            onChange={(e) =>
                              setTransferItemMonthMap((prev) => ({
                                ...prev,
                                [it.id]: e.target.value,
                              }))
                            }
                            className="px-2 py-1 text-[11px] rounded-md border border-[#C4C9D4]/30 bg-[#0E0C12] text-white shrink-0"
                          >
                            {TURKISH_MONTHS.map((m) => (
                              <option key={m.value} value={m.value}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Responsible council & unit */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">İlerleyecek Kurul</label>
                <select
                  value={transferCouncilId}
                  onChange={(e) => setTransferCouncilId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="">Kurul seçilmedi</option>
                  {councils.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">İlerleyecek Birim</label>
                <select
                  value={transferUnitId}
                  onChange={(e) => {
                    const uid = e.target.value;
                    setTransferUnitId(uid);
                    const uObj = units.find((u) => u.id === uid);
                    if (uObj && uObj.council_id && !transferCouncilId) {
                      setTransferCouncilId(uObj.council_id);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="">Birim seçilmedi</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {(transferCouncilId || transferUnitId) && (
              <label className="inline-flex items-center gap-2 text-xs text-[#E5E7EB] cursor-pointer">
                <input
                  type="checkbox"
                  checked={transferAutoDispatch}
                  onChange={(e) => setTransferAutoDispatch(e.target.checked)}
                  className="accent-[#EAECEF]"
                />
                <span>
                  Oluşturulan aylık hedefleri seçili kurul ve birime otomatik ilet
                </span>
              </label>
            )}

            {/* Preview strip */}
            {transferPreview.length > 0 && (
              <div className="border border-[#C4C9D4]/20 bg-[#070609] rounded-lg px-3.5 py-2.5 text-[11px] text-[#D1D5DB]">
                <span className="text-white font-semibold">
                  Önizleme ({transferPreview.length} aylık hedef):{' '}
                </span>
                {transferPreview
                  .map((p) => `${monthShortLabel(p.mm)} (${p.count} madde)`)
                  .join(' · ')}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#C4C9D4]/20">
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={transferring || transferPreview.length === 0}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-50 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>{transferring ? 'Aktarılıyor...' : 'Aylık Hedeflere Aktar'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT GOAL MODAL */}
      {editingGoal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditGoal}
            className="w-full max-w-2xl border border-[#C4C9D4]/35 bg-[#0E0C12] rounded-2xl p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#C4C9D4]/20 pb-3">
              <div>
                <div className="text-[11px] text-[#B8BDC7] font-mono">
                  {editType === 'yillik' ? 'Yıllık Ana Hedef' : 'Aylık Hedef'}
                </div>
                <h3 className="font-serif text-2xl font-semibold text-white">Hedefi Düzenle</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingGoal(null)}
                className="p-1 text-[#9CA3AF] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Hedef Başlığı</label>
              <input
                type="text"
                required
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Yıl</label>
                <select
                  value={editYear}
                  onChange={(e) => setEditYear(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              {editType === 'aylik' && (
                <div className="space-y-1">
                  <label className="text-xs text-[#D1D5DB]">Ay</label>
                  <select
                    value={editMonth}
                    onChange={(e) => setEditMonth(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  >
                    {TURKISH_MONTHS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Başlama Tarihi</label>
                <input
                  type="date"
                  value={editStartDate}
                  onChange={(e) => setEditStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Bitiş Tarihi</label>
                <input
                  type="date"
                  value={editTargetDate}
                  onChange={(e) => setEditTargetDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Uygulama Süresi</label>
                <input
                  type="text"
                  value={editDuration}
                  onChange={(e) => setEditDuration(e.target.value)}
                  placeholder="Örn: 6 Ay"
                  maxLength={80}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">İlerleyecek Kurul</label>
                <select
                  value={editCouncilId}
                  onChange={(e) => setEditCouncilId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="">Kurul seçilmedi</option>
                  {councils.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">İlerleyecek Birim</label>
                <select
                  value={editUnitId}
                  onChange={(e) => setEditUnitId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  <option value="">Birim seçilmedi</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Açıklama</label>
              <textarea
                rows={2}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
            </div>

            {/* Edit items list */}
            <div className="space-y-2.5 border border-[#C4C9D4]/20 bg-[#070609] rounded-xl p-4">
              <div className="text-xs font-semibold text-white">
                Hedef Maddeleri ({editItems.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                <input
                  type="text"
                  placeholder="Yeni madde ekle..."
                  value={editDraftItemText}
                  onChange={(e) => setEditDraftItemText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addDraftItemToEdit();
                    }
                  }}
                  maxLength={400}
                  className="md:col-span-5 px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white placeholder:text-[#9CA3AF]"
                />
                <input
                  type="date"
                  value={editDraftItemStart}
                  onChange={(e) => setEditDraftItemStart(e.target.value)}
                  className="md:col-span-2 px-2 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white font-mono"
                />
                <input
                  type="text"
                  placeholder="Süre"
                  value={editDraftItemDuration}
                  onChange={(e) => setEditDraftItemDuration(e.target.value)}
                  className="md:col-span-2 px-2 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
                />
                <select
                  value={editDraftItemMonth}
                  onChange={(e) => setEditDraftItemMonth(e.target.value)}
                  className="md:col-span-2 px-2 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
                >
                  <option value="">Ay</option>
                  {TURKISH_MONTHS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={addDraftItemToEdit}
                  className="md:col-span-1 inline-flex items-center justify-center rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] py-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <select
                value={editDraftItemUnitId}
                onChange={(e) => setEditDraftItemUnitId(e.target.value)}
                className="px-2 py-1 text-[11px] rounded-md border border-[#C4C9D4]/25 bg-[#0E0C12] text-white"
              >
                <option value="">Madde birimi (opsiyonel)</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>

              {editItems.length > 0 && (
                <div className="divide-y divide-[#C4C9D4]/10 border border-[#C4C9D4]/15 rounded-lg bg-[#0E0C12] max-h-52 overflow-y-auto">
                  {editItems.map((it) => (
                    <div
                      key={it.id}
                      className="px-3 py-2 flex items-center gap-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setEditItems((prev) =>
                            prev.map((x) =>
                              x.id === it.id ? { ...x, completed: !x.completed } : x
                            )
                          )
                        }
                        className={`shrink-0 cursor-pointer ${
                          it.completed ? 'text-emerald-300' : 'text-[#9CA3AF]'
                        }`}
                      >
                        {it.completed ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                      <input
                        type="text"
                        value={it.text}
                        onChange={(e) =>
                          setEditItems((prev) =>
                            prev.map((x) =>
                              x.id === it.id ? { ...x, text: e.target.value } : x
                            )
                          )
                        }
                        className="flex-1 bg-transparent text-white text-xs outline-none border-b border-transparent focus:border-[#C4C9D4]/40 py-0.5"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setEditItems((prev) => prev.filter((x) => x.id !== it.id))
                        }
                        className="p-1 text-[#9CA3AF] hover:text-rose-300 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Durum</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {GOAL_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">
                  Tamamlanma Oranı (%{editItems.length > 0 ? computeCompletionFromItems(editItems, editRate) : editRate})
                </label>
                <div className="flex items-center gap-2 pt-1.5">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    disabled={editItems.length > 0}
                    value={editItems.length > 0 ? computeCompletionFromItems(editItems, editRate) : editRate}
                    onChange={(e) => setEditRate(Number(e.target.value))}
                    className="flex-1 accent-[#EAECEF] disabled:opacity-50"
                  />
                  <span className="w-12 text-xs font-mono tabular-nums text-white text-right">
                    %{editItems.length > 0 ? computeCompletionFromItems(editItems, editRate) : editRate}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#C4C9D4]/20">
              <button
                type="button"
                onClick={() => setEditingGoal(null)}
                className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={savingEditGoal}
                className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-60 cursor-pointer"
              >
                {savingEditGoal ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SEND GOAL MODAL */}
      {sendingGoal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleDispatchGoal}
            className="w-full max-w-2xl border border-[#C4C9D4]/35 bg-[#0E0C12] rounded-2xl p-6 space-y-4 max-h-[90vh] flex flex-col"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#C4C9D4]/20 pb-3 shrink-0">
              <div className="min-w-0">
                <div className="text-xs text-[#B8BDC7] font-mono">
                  {formatPeriodMonthTR(getGoalPeriod(sendingGoal))} · %{sendingGoal.completion_rate}
                </div>
                <h3 className="font-serif text-2xl font-semibold text-white truncate">
                  Hedefi İlet: {sendingGoal.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSendingGoal(null)}
                className="p-1 text-[#9CA3AF] hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setDispatchType('unit');
                  setSelectedTargetIds([]);
                  setDispatchSearch('');
                }}
                className={`inline-flex items-center justify-center gap-2 py-2.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  dispatchType === 'unit'
                    ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                    : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/25 hover:border-white'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Birime İlet</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDispatchType('council');
                  setSelectedTargetIds([]);
                  setDispatchSearch('');
                }}
                className={`inline-flex items-center justify-center gap-2 py-2.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  dispatchType === 'council'
                    ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                    : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/25 hover:border-white'
                }`}
              >
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Kurula İlet</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDispatchType('person');
                  setSelectedTargetIds([]);
                  setDispatchSearch('');
                }}
                className={`inline-flex items-center justify-center gap-2 py-2.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  dispatchType === 'person'
                    ? 'bg-[#EAECEF] text-[#09080C] border-white font-semibold'
                    : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/25 hover:border-white'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Kişiye İlet</span>
              </button>
            </div>

            <p className="text-[11px] text-[#B8BDC7] shrink-0">
              {dispatchType === 'person'
                ? 'Seçtiğiniz kişilere tüm maddeler, başlama tarihi ve uygulama süresi ile bildirim gönderilir.'
                : dispatchType === 'unit'
                  ? 'Seçtiğiniz birimlere resmi talimat olarak tüm maddelerle iletilir ve birim üyelerine bildirim düşer.'
                  : 'Seçtiğiniz kurullara resmi talimat olarak tüm maddelerle iletilir ve kurul/birim yöneticilerine bildirim düşer.'}
            </p>

            <div className="relative shrink-0">
              <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder={`${TARGET_TYPE_LABELS[dispatchType]} ara...`}
                value={dispatchSearch}
                onChange={(e) => setDispatchSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>

            <div className="flex-1 min-h-[180px] max-h-[260px] overflow-y-auto border border-[#C4C9D4]/20 rounded-xl divide-y divide-[#C4C9D4]/10 bg-[#070609]">
              {filteredDispatchTargets.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#9CA3AF]">Eşleşen alıcı bulunamadı.</div>
              ) : (
                filteredDispatchTargets.map((item) => {
                  const selected = selectedTargetIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => toggleTargetId(item.id)}
                      className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        selected ? 'bg-[#1D1528]' : 'hover:bg-[#120D1A]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate">{item.label}</div>
                        {item.sub && (
                          <div className="text-[11px] text-[#9CA3AF] truncate">{item.sub}</div>
                        )}
                      </div>
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-[#EAECEF] border-white text-[#09080C]'
                            : 'border-[#C4C9D4]/35 text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="space-y-1 shrink-0">
              <label className="text-xs text-[#D1D5DB]">İletim Notu (İsteğe bağlı)</label>
              <textarea
                rows={2}
                placeholder="Alıcılara iletilecek ek açıklama veya uygulama talimatı..."
                value={dispatchNote}
                onChange={(e) => setDispatchNote(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#C4C9D4]/20 shrink-0">
              <div className="text-xs text-[#B8BDC7] font-mono tabular-nums">
                {selectedTargetIds.length} alıcı seçildi
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSendingGoal(null)}
                  className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={dispatching || selectedTargetIds.length === 0}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{dispatching ? 'İletiliyor...' : 'Hedefi İlet'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
