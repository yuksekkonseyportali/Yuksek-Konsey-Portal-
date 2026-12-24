import React, { useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Columns3,
  Edit3,
  History,
  LayoutGrid,
  List,
  Plus,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';
import {
  createMarketingGoal,
  createMarketingStrategy,
  sendMarketingGoal,
  updateMarketingGoal,
} from '../lib/portalStore';
import { formatPeriodMonthTR, TURKISH_MONTHS } from '../lib/turkeyProvinces';
import type {
  Council,
  DirectoryUser,
  FileAttachment,
  MarketingGoal,
  MarketingGoalDispatch,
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

type SubTab = 'goals' | 'strategies' | 'history';
type GoalViewMode = 'by_month' | 'table' | 'kanban';
type DispatchTargetType = 'person' | 'unit' | 'council';

const GOAL_STATUSES = ['Planlandı', 'Devam ediyor', 'Tamamlandı', 'Ertelendi'] as const;

const TARGET_TYPE_LABELS: Record<DispatchTargetType, string> = {
  person: 'Kişi',
  unit: 'Birim',
  council: 'Kurul',
};

function getGoalPeriod(g: MarketingGoal): string {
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

  const [subTab, setSubTab] = useState<SubTab>('goals');
  const [selectedYear, setSelectedYear] = useState<string>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<string>('all'); // 'all' or '01'..'12'
  const [viewMode, setViewMode] = useState<GoalViewMode>('by_month');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showCreateGoal, setShowCreateGoal] = useState<boolean>(false);

  // Create Goal form state
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPeriodYear, setNewPeriodYear] = useState(currentYear);
  const [newPeriodMonth, setNewPeriodMonth] = useState(currentMonth);
  const [newTargetDate, setNewTargetDate] = useState(todayStr);
  const [newStatus, setNewStatus] = useState<string>('Planlandı');
  const [newRate, setNewRate] = useState<number>(0);
  const [savingNewGoal, setSavingNewGoal] = useState(false);

  // Edit Goal Modal state
  const [editingGoal, setEditingGoal] = useState<MarketingGoal | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPeriodYear, setEditPeriodYear] = useState(currentYear);
  const [editPeriodMonth, setEditPeriodMonth] = useState(currentMonth);
  const [editTargetDate, setEditTargetDate] = useState('');
  const [editStatus, setEditStatus] = useState('Planlandı');
  const [editRate, setEditRate] = useState(0);
  const [savingEditGoal, setSavingEditGoal] = useState(false);

  // Send Goal Modal state
  const [sendingGoal, setSendingGoal] = useState<MarketingGoal | null>(null);
  const [dispatchType, setDispatchType] = useState<DispatchTargetType>('unit');
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);
  const [dispatchNote, setDispatchNote] = useState('');
  const [dispatchSearch, setDispatchSearch] = useState('');
  const [dispatching, setDispatching] = useState(false);

  // Strategies state
  const [stratTitle, setStratTitle] = useState('');
  const [stratDesc, setStratDesc] = useState('');
  const [stratDate, setStratDate] = useState(todayStr);
  const [stratAttachments, setStratAttachments] = useState<FileAttachment[]>([]);
  const [savingStrat, setSavingStrat] = useState(false);

  // History filter
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | DispatchTargetType>('all');
  const [historySearch, setHistorySearch] = useState('');

  // Available years
  const yearOptions = useMemo(() => {
    const set = new Set<string>(['2025', '2026', '2027', currentYear]);
    for (const g of goals) {
      const y = getGoalPeriod(g).slice(0, 4);
      if (/^\d{4}$/.test(y)) set.add(y);
    }
    return Array.from(set).sort();
  }, [goals, currentYear]);

  // Goals for selected year
  const yearGoals = useMemo(
    () => goals.filter((g) => getGoalPeriod(g).startsWith(`${selectedYear}-`)),
    [goals, selectedYear]
  );

  // Count per month for selected year
  const monthCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const m of TURKISH_MONTHS) map[m.value] = 0;
    for (const g of yearGoals) {
      const mm = getGoalPeriod(g).slice(5, 7);
      if (map[mm] !== undefined) map[mm] += 1;
    }
    return map;
  }, [yearGoals]);

  // Filtered goals
  const filteredGoals = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr');
    return yearGoals
      .filter((g) => {
        if (selectedMonth !== 'all' && getGoalPeriod(g).slice(5, 7) !== selectedMonth) {
          return false;
        }
        if (statusFilter !== 'all' && g.status !== statusFilter) {
          return false;
        }
        if (q) {
          const hay = `${g.title} ${g.description} ${g.author_name} ${g.status}`.toLocaleLowerCase('tr');
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          getGoalPeriod(a).localeCompare(getGoalPeriod(b)) ||
          (a.target_date || '').localeCompare(b.target_date || '') ||
          a.title.localeCompare(b.title, 'tr')
      );
  }, [yearGoals, selectedMonth, statusFilter, searchQuery]);

  // KPI metrics for current filtered view (month or year)
  const kpi = useMemo(() => {
    const scope =
      selectedMonth === 'all'
        ? yearGoals
        : yearGoals.filter((g) => getGoalPeriod(g).slice(5, 7) === selectedMonth);
    const total = scope.length;
    const completed = scope.filter((g) => g.status === 'Tamamlandı').length;
    const active = scope.filter(
      (g) => g.status === 'Devam ediyor' || g.status === 'Planlandı'
    ).length;
    const avgRate =
      total > 0
        ? Math.round(scope.reduce((acc, g) => acc + Number(g.completion_rate || 0), 0) / total)
        : 0;
    return { total, completed, active, avgRate };
  }, [yearGoals, selectedMonth]);

  // Grouped by month
  const goalsByMonth = useMemo(() => {
    const groups = new Map<string, MarketingGoal[]>();
    for (const g of filteredGoals) {
      const p = getGoalPeriod(g);
      const arr = groups.get(p) || [];
      arr.push(g);
      groups.set(p, arr);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredGoals]);

  // Flattened dispatch history across all goals
  const dispatchHistory = useMemo(() => {
    const rows: Array<MarketingGoalDispatch & { goal_id: string; goal_title: string; period_month: string }> = [];
    for (const g of goals) {
      const list = Array.isArray(g.sent_targets) ? g.sent_targets : [];
      for (const item of list) {
        rows.push({
          ...item,
          goal_id: g.id,
          goal_title: g.title,
          period_month: getGoalPeriod(g),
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

  // Dispatch target options
  const activeDirectory = useMemo(
    () =>
      directory.filter((u) => u.is_active !== 0 && u.is_archived !== 1),
    [directory]
  );

  const filteredDispatchTargets = useMemo(() => {
    const q = dispatchSearch.trim().toLocaleLowerCase('tr');
    if (dispatchType === 'person') {
      return activeDirectory
        .filter((u) => {
          if (!q) return true;
          return `${u.full_name} ${u.custom_title} ${u.role_title} ${u.username}`
            .toLocaleLowerCase('tr')
            .includes(q);
        })
        .map((u) => ({
          id: u.uid,
          label: u.full_name || u.username,
          sub: u.custom_title || u.role_title || u.username,
        }));
    }
    if (dispatchType === 'unit') {
      return units
        .filter((u) => {
          if (!q) return true;
          return `${u.name} ${u.council_name || ''}`.toLocaleLowerCase('tr').includes(q);
        })
        .map((u) => ({
          id: u.id,
          label: u.name,
          sub: u.council_name || '',
        }));
    }
    return councils
      .filter((c) => {
        if (!q) return true;
        return `${c.name} ${c.chair_role_title || ''}`.toLocaleLowerCase('tr').includes(q);
      })
      .map((c) => ({
        id: c.id,
        label: c.name,
        sub: c.chair_role_title || 'Kurul',
      }));
  }, [dispatchType, dispatchSearch, activeDirectory, units, councils]);

  const openCreateForMonth = (monthValue?: string) => {
    const m = monthValue && monthValue !== 'all' ? monthValue : selectedMonth !== 'all' ? selectedMonth : currentMonth;
    setNewPeriodYear(selectedYear);
    setNewPeriodMonth(m);
    setNewTargetDate(defaultEndDateOfMonth(`${selectedYear}-${m}`));
    setShowCreateGoal(true);
  };

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setSavingNewGoal(true);
    try {
      const period = `${newPeriodYear}-${newPeriodMonth}`;
      await createMarketingGoal(currentUser, unit, {
        period_month: period,
        title: newTitle,
        description: newDesc,
        target_date: newTargetDate || defaultEndDateOfMonth(period),
        status: newStatus,
        completion_rate: newRate,
      });
      setNewTitle('');
      setNewDesc('');
      setNewRate(0);
      setNewStatus('Planlandı');
      setSelectedYear(newPeriodYear);
      setShowCreateGoal(false);
      await onReload();
      onDataChanged?.();
      onShowSuccess(`${formatPeriodMonthTR(period)} dönemine hedef eklendi.`);
    } catch (err) {
      onShowError(err);
    } finally {
      setSavingNewGoal(false);
    }
  };

  const openEditModal = (goal: MarketingGoal) => {
    const period = getGoalPeriod(goal);
    const [py, pm] = period.split('-');
    setEditingGoal(goal);
    setEditTitle(goal.title);
    setEditDesc(goal.description || '');
    setEditPeriodYear(py || currentYear);
    setEditPeriodMonth(pm || currentMonth);
    setEditTargetDate(goal.target_date || defaultEndDateOfMonth(period));
    setEditStatus(goal.status || 'Planlandı');
    setEditRate(Number(goal.completion_rate || 0));
  };

  const handleSaveEditGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGoal) return;
    setSavingEditGoal(true);
    try {
      const period = `${editPeriodYear}-${editPeriodMonth}`;
      await updateMarketingGoal(currentUser, editingGoal.id, {
        period_month: period,
        title: editTitle,
        description: editDesc,
        target_date: editTargetDate || defaultEndDateOfMonth(period),
        status: editStatus,
        completion_rate: editRate,
      });
      setEditingGoal(null);
      await onReload();
      onDataChanged?.();
      onShowSuccess('Hedef bilgileri güncellendi.');
    } catch (err) {
      onShowError(err);
    } finally {
      setSavingEditGoal(false);
    }
  };

  const handleQuickComplete = async (goal: MarketingGoal) => {
    try {
      await updateMarketingGoal(currentUser, goal.id, {
        status: 'Tamamlandı',
        completion_rate: 100,
      });
      await onReload();
      onDataChanged?.();
      onShowSuccess(`"${goal.title}" tamamlandı olarak işaretlendi.`);
    } catch (err) {
      onShowError(err);
    }
  };

  const openSendModal = (goal: MarketingGoal) => {
    setSendingGoal(goal);
    setDispatchType('unit');
    setSelectedTargetIds([]);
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
        `Hedef ${sentCount} ${TARGET_TYPE_LABELS[dispatchType].toLocaleLowerCase('tr')} hedefine başarıyla gönderildi.`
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

  const renderGoalCard = (g: MarketingGoal) => {
    const dispatches = Array.isArray(g.sent_targets) ? g.sent_targets : [];
    const rate = Math.min(100, Math.max(0, Number(g.completion_rate || 0)));
    return (
      <div
        key={g.id}
        className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4 space-y-3 flex flex-col"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8BDC7]">
          <span className="font-mono tabular-nums">
            {formatPeriodMonthTR(getGoalPeriod(g))}
            {g.target_date ? ` · ${g.target_date}` : ''}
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

        <div className="space-y-1 flex-1">
          <div className="font-serif text-lg font-semibold text-white leading-snug">{g.title}</div>
          {g.description && (
            <p className="text-xs text-[#D1D5DB] whitespace-pre-wrap leading-relaxed">
              {g.description}
            </p>
          )}
        </div>

        <div className="h-1.5 rounded-full bg-[#1C1726] overflow-hidden">
          <div
            className={`h-full transition-all ${
              g.status === 'Tamamlandı' ? 'bg-emerald-300' : 'bg-[#EAECEF]'
            }`}
            style={{ width: `${rate}%` }}
          />
        </div>

        {dispatches.length > 0 && (
          <div className="text-[11px] text-[#C4C9D4] pt-1 border-t border-[#C4C9D4]/15">
            <span className="text-[#9CA3AF]">Gönderildi ({dispatches.length}): </span>
            {dispatches
              .slice(-3)
              .map((d) => `${d.target_name} (${TARGET_TYPE_LABELS[d.target_type]})`)
              .join(' · ')}
            {dispatches.length > 3 ? ` · +${dispatches.length - 3}` : ''}
          </div>
        )}

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#C4C9D4]/15">
            <button
              type="button"
              onClick={() => openSendModal(g)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Hedefi Gönder</span>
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
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#C4C9D4]/20 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('goals')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'goals'
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'border border-[#C4C9D4]/25 bg-[#0E0C12] text-[#E5E7EB] hover:border-white'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Aylık Hedefler ({goals.length})</span>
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
            <span>Gönderim Geçmişi ({totalDispatchCount})</span>
          </button>
        </div>

        {subTab === 'goals' && canEdit && (
          <button
            type="button"
            onClick={() => (showCreateGoal ? setShowCreateGoal(false) : openCreateForMonth())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showCreateGoal ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Formu Kapat</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                <span>Yeni Aylık Hedef</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* SUB-TAB 1: AYLIK HEDEFLER */}
      {subTab === 'goals' && (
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
                <span className="font-mono tabular-nums text-white">{filteredGoals.length} hedef</span>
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
                  {yearGoals.length}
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
              <div className="text-xs text-[#D1D5DB]">Toplam Hedef</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                {kpi.total}
              </div>
            </div>
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Planlanan / Devam Eden</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                {kpi.active}
              </div>
            </div>
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Tamamlanan</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-emerald-300 mt-1">
                {kpi.completed}
              </div>
            </div>
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4">
              <div className="text-xs text-[#D1D5DB]">Ortalama İlerleme</div>
              <div className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
                %{kpi.avgRate}
              </div>
            </div>
          </div>

          {/* Collapsible Create Goal Form */}
          {canEdit && showCreateGoal && (
            <form
              onSubmit={handleCreateGoal}
              className="border border-[#C4C9D4]/35 bg-[#0E0C12] rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-serif text-xl font-semibold text-white">
                  Yeni Aylık Hedef Oluştur
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCreateGoal(false)}
                  className="p-1 text-[#9CA3AF] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-[#D1D5DB]">Hedef Başlığı</label>
                  <input
                    type="text"
                    required
                    placeholder="Örn: Şubat sosyal medya etkileşim kampanyası"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-xs text-[#D1D5DB]">Hedef Ayı</label>
                    <select
                      value={newPeriodMonth}
                      onChange={(e) => {
                        const m = e.target.value;
                        setNewPeriodMonth(m);
                        setNewTargetDate(defaultEndDateOfMonth(`${newPeriodYear}-${m}`));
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
                  <div className="space-y-1">
                    <label className="text-xs text-[#D1D5DB]">Yıl</label>
                    <select
                      value={newPeriodYear}
                      onChange={(e) => {
                        const y = e.target.value;
                        setNewPeriodYear(y);
                        setNewTargetDate(defaultEndDateOfMonth(`${y}-${newPeriodMonth}`));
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
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Açıklama ve Uygulama Detayları</label>
                <textarea
                  rows={2}
                  placeholder="Hedef kapsamı, beklentiler veya ölçüm notları..."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-[#D1D5DB]">Bitiş / Hedef Tarihi</label>
                  <input
                    type="date"
                    value={newTargetDate}
                    onChange={(e) => setNewTargetDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                  />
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
                <div className="space-y-1">
                  <label className="text-xs text-[#D1D5DB]">Tamamlanma (%{newRate})</label>
                  <div className="flex items-center gap-2 pt-1.5">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={newRate}
                      onChange={(e) => setNewRate(Number(e.target.value))}
                      className="flex-1 accent-[#EAECEF]"
                    />
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={newRate}
                      onChange={(e) => setNewRate(Math.min(100, Math.max(0, Number(e.target.value))))}
                      className="w-16 px-2 py-1 text-xs rounded-md border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums text-center"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateGoal(false)}
                  className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={savingNewGoal}
                  className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] disabled:opacity-60 cursor-pointer"
                >
                  {savingNewGoal ? 'Kaydediliyor...' : 'Hedefi Kaydet'}
                </button>
              </div>
            </form>
          )}

          {/* Filter & View Mode Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <div className="relative flex-1 max-w-sm min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Hedef ara..."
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

          {/* Goals Display */}
          {filteredGoals.length === 0 ? (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-10 text-center space-y-3">
              <div className="font-serif text-xl text-white">
                Bu dönem için henüz hedef bulunmuyor
              </div>
              <p className="text-xs text-[#B8BDC7] max-w-md mx-auto">
                {selectedMonth === 'all'
                  ? `${selectedYear} yılı için arama/durum filtrelerine uyan hedef yok.`
                  : `${formatPeriodMonthTR(`${selectedYear}-${selectedMonth}`)} dönemi için yeni bir aylık hedef oluşturabilirsiniz.`}
              </p>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openCreateForMonth(selectedMonth)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Bu Aya Hedef Ekle</span>
                </button>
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
                        onClick={() => openCreateForMonth(period.slice(5, 7))}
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
                      <th className="py-3 px-4 font-medium">Tarih</th>
                      <th className="py-3 px-4 font-medium">Durum</th>
                      <th className="py-3 px-4 font-medium text-right">İlerleme</th>
                      <th className="py-3 px-4 font-medium">Gönderim</th>
                      {canEdit && <th className="py-3 px-4 font-medium text-right">İşlem</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#C4C9D4]/15">
                    {filteredGoals.map((g) => {
                      const dispatches = Array.isArray(g.sent_targets) ? g.sent_targets : [];
                      return (
                        <tr key={g.id} className="hover:bg-[#161220] transition-colors">
                          <td className="py-3 px-4 font-mono whitespace-nowrap text-[#D1D5DB]">
                            {formatPeriodMonthTR(getGoalPeriod(g))}
                          </td>
                          <td className="py-3 px-4 min-w-[220px]">
                            <div className="font-medium text-white">{g.title}</div>
                            {g.description && (
                              <div className="text-[11px] text-[#9CA3AF] line-clamp-1 mt-0.5">
                                {g.description}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono whitespace-nowrap text-[#B8BDC7]">
                            {g.target_date || '-'}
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
                          <td className="py-3 px-4 text-[#B8BDC7] whitespace-nowrap">
                            {dispatches.length > 0 ? `${dispatches.length} gönderim` : '—'}
                          </td>
                          {canEdit && (
                            <td className="py-3 px-4 whitespace-nowrap text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openSendModal(g)}
                                  className="px-2.5 py-1 rounded-md bg-[#EAECEF] hover:bg-white text-[#09080C] font-semibold cursor-pointer"
                                >
                                  Gönder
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
                const colGoals = filteredGoals.filter((g) => g.status === status);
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

      {/* SUB-TAB 2: KAMPANYA STRATEJİLERİ */}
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

      {/* SUB-TAB 3: GÖNDERİM GEÇMİŞİ */}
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
              Henüz gönderilmiş hedef kaydı bulunmuyor.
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
                      <th className="py-3 px-4 font-medium">Gönderen</th>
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

      {/* EDIT GOAL MODAL */}
      {editingGoal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditGoal}
            className="w-full max-w-xl border border-[#C4C9D4]/35 bg-[#0E0C12] rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#C4C9D4]/20 pb-3">
              <h3 className="font-serif text-2xl font-semibold text-white">Hedefi Düzenle</h3>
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

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Ay</label>
                <select
                  value={editPeriodMonth}
                  onChange={(e) => setEditPeriodMonth(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {TURKISH_MONTHS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#D1D5DB]">Yıl</label>
                <select
                  value={editPeriodYear}
                  onChange={(e) => setEditPeriodYear(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1 col-span-2 sm:col-span-1">
                <label className="text-xs text-[#D1D5DB]">Hedef Tarihi</label>
                <input
                  type="date"
                  value={editTargetDate}
                  onChange={(e) => setEditTargetDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#D1D5DB]">Açıklama</label>
              <textarea
                rows={3}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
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
                <label className="text-xs text-[#D1D5DB]">Tamamlanma Oranı (%{editRate})</label>
                <div className="flex items-center gap-2 pt-1.5">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={editRate}
                    onChange={(e) => setEditRate(Number(e.target.value))}
                    className="flex-1 accent-[#EAECEF]"
                  />
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={editRate}
                    onChange={(e) => setEditRate(Math.min(100, Math.max(0, Number(e.target.value))))}
                    className="w-16 px-2 py-1 text-xs rounded-md border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono tabular-nums text-center"
                  />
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
                  Hedefi Gönder: {sendingGoal.title}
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

            {/* Target Type Tabs */}
            <div className="grid grid-cols-3 gap-2 shrink-0">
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
                <span>Kişiye Gönder</span>
              </button>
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
                <span>Birime Gönder</span>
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
                <span>Kurula Gönder</span>
              </button>
            </div>

            <p className="text-[11px] text-[#B8BDC7] shrink-0">
              {dispatchType === 'person'
                ? 'Seçtiğiniz kişilere doğrudan bildirim olarak iletilir ve gönderim geçmişine işlenir.'
                : dispatchType === 'unit'
                  ? 'Seçtiğiniz birimlere resmi talimat kaydı olarak gönderilir ve birim üyelerine bildirim düşer.'
                  : 'Seçtiğiniz kurullara resmi talimat kaydı olarak gönderilir ve kurul/birim yöneticilerine bildirim düşer.'}
            </p>

            {/* Search & Selection List */}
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
              <label className="text-xs text-[#D1D5DB]">Gönderim Notu (İsteğe bağlı)</label>
              <textarea
                rows={2}
                placeholder="Alıcılara iletilecek ek açıklama veya talimat notu..."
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
                  <span>{dispatching ? 'Gönderiliyor...' : 'Hedefi Gönder'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
