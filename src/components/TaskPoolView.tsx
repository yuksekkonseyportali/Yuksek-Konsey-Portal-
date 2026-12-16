import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Building2,
  Check,
  CheckSquare,
  Layers,
  ListChecks,
  ListPlus,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  assignFromTaskPool,
  canUserManageTaskPool,
  createTaskPoolItems,
  formatDateTime,
  getAssignableSubordinates,
  isFullViewerUser,
  listTaskPool,
  updateTaskPoolItemStatus,
} from '../lib/portalStore';
import type {
  Council,
  DirectoryUser,
  FileAttachment,
  PortalUser,
  TaskPoolItem,
  TaskPoolPriority,
  TaskPoolStatus,
  Unit,
} from '../types/portal';
import { AttachmentUploader } from './AttachmentField';

interface TaskPoolViewProps {
  currentUser: PortalUser;
  councils: Council[];
  units: Unit[];
  directory: DirectoryUser[];
  onDataChanged: () => void;
  onOpenTasks: () => void;
}

const PRIORITY_OPTIONS: TaskPoolPriority[] = ['Normal', 'Öncelikli', 'Acil'];

export const TaskPoolView: React.FC<TaskPoolViewProps> = ({
  currentUser,
  councils,
  units,
  directory,
  onDataChanged,
  onOpenTasks,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const canManage = canUserManageTaskPool(currentUser);

  // Authorized units for Görev Havuzu
  const authorizedUnits = useMemo(() => {
    if (!canManage) return [];
    if (isFullViewerUser(currentUser)) return units;
    if (currentUser.scope === 'council_chair' && currentUser.council_id) {
      return units.filter((u) => u.council_id === currentUser.council_id);
    }
    if (currentUser.scope === 'unit_head' && currentUser.unit_id) {
      return units.filter((u) => u.id === currentUser.unit_id);
    }
    return [];
  }, [canManage, currentUser, units]);

  const [selectedUnitId, setSelectedUnitId] = useState<string>('');
  const [poolItems, setPoolItems] = useState<TaskPoolItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'havuzda' | 'atandi' | 'arsivlendi' | 'all'>('havuzda');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add items builder (single detailed OR batch rows OR multiline paste)
  const [addMode, setAddMode] = useState<'batch' | 'detailed' | 'paste'>('batch');
  const [batchRows, setBatchRows] = useState<
    Array<{ id: string; title: string; priority: TaskPoolPriority }>
  >([
    { id: 'r_1', title: '', priority: 'Normal' },
    { id: 'r_2', title: '', priority: 'Normal' },
    { id: 'r_3', title: '', priority: 'Normal' },
  ]);
  const [detailTitle, setDetailTitle] = useState('');
  const [detailDesc, setDetailDesc] = useState('');
  const [detailPriority, setDetailPriority] = useState<TaskPoolPriority>('Normal');
  const [pasteText, setPasteText] = useState('');
  const [pastePriority, setPastePriority] = useState<TaskPoolPriority>('Normal');
  const [addingBusy, setAddingBusy] = useState(false);

  // Ordered selection (array of pool item IDs preserving exact selection order)
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Downward-only assignable subordinates
  const subordinates = useMemo(
    () => getAssignableSubordinates(currentUser, directory),
    [currentUser, directory]
  );

  // When a specific unit is selected, prioritize/optionally filter unit subordinates or show all allowed subordinates
  const [onlyUnitSubordinates, setOnlyUnitSubordinates] = useState<boolean>(
    currentUser.scope === 'unit_head'
  );

  const visibleSubordinates = useMemo(() => {
    if (!onlyUnitSubordinates || !selectedUnitId) return subordinates;
    const unitMatched = subordinates.filter((u) => u.unit_id === selectedUnitId);
    return unitMatched.length > 0 ? unitMatched : subordinates;
  }, [onlyUnitSubordinates, selectedUnitId, subordinates]);

  const [assigneeUid, setAssigneeUid] = useState<string>('');
  const [assignTitle, setAssignTitle] = useState('');
  const [assignDesc, setAssignDesc] = useState('');
  const [assignStart, setAssignStart] = useState(todayStr);
  const [assignDue, setAssignDue] = useState(todayStr);
  const [assignAttachments, setAssignAttachments] = useState<FileAttachment[]>([]);
  const [assignBusy, setAssignBusy] = useState(false);

  useEffect(() => {
    if (authorizedUnits.length > 0 && !authorizedUnits.some((u) => u.id === selectedUnitId)) {
      setSelectedUnitId(authorizedUnits[0].id);
    }
  }, [authorizedUnits, selectedUnitId]);

  useEffect(() => {
    if (
      visibleSubordinates.length > 0 &&
      !visibleSubordinates.some((u) => u.uid === assigneeUid)
    ) {
      setAssigneeUid(visibleSubordinates[0].uid);
    } else if (visibleSubordinates.length === 0) {
      setAssigneeUid('');
    }
  }, [visibleSubordinates, assigneeUid]);

  const loadPool = useCallback(async () => {
    if (!canManage) return;
    setLoading(true);
    try {
      const list = await listTaskPool(currentUser);
      setPoolItems(list);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Görev havuzu yüklenemedi.',
      });
    } finally {
      setLoading(false);
    }
  }, [canManage, currentUser]);

  useEffect(() => {
    void loadPool();
  }, [loadPool]);

  const activeUnit = authorizedUnits.find((u) => u.id === selectedUnitId) || null;

  const unitCounts = useMemo(() => {
    const map = new Map<string, { waiting: number; assigned: number }>();
    for (const item of poolItems) {
      const prev = map.get(item.unit_id) || { waiting: 0, assigned: 0 };
      if (item.status === 'havuzda') prev.waiting += 1;
      if (item.status === 'atandi') prev.assigned += 1;
      map.set(item.unit_id, prev);
    }
    return map;
  }, [poolItems]);

  const unitItems = useMemo(() => {
    if (!selectedUnitId) return [];
    return poolItems.filter((it) => it.unit_id === selectedUnitId);
  }, [poolItems, selectedUnitId]);

  const filteredUnitItems = useMemo(() => {
    return unitItems.filter((it) => {
      if (statusFilter === 'all') return true;
      return it.status === statusFilter;
    });
  }, [unitItems, statusFilter]);

  const selectedOrderedItems = useMemo(() => {
    const itemMap = new Map(unitItems.map((it) => [it.id, it]));
    return selectedIds.map((id) => itemMap.get(id)).filter((it): it is TaskPoolItem => Boolean(it));
  }, [selectedIds, unitItems]);

  // Clear selection when switching unit
  const handleSelectUnit = (unitId: string) => {
    setSelectedUnitId(unitId);
    setSelectedIds([]);
    setAssignTitle('');
  };

  const toggleSelectPoolItem = (itemId: string) => {
    setSelectedIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  };

  const moveSelectedOrder = (index: number, delta: -1 | 1) => {
    setSelectedIds((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, moved);
      return copy;
    });
  };

  const handleSelectAllVisible = () => {
    const ids = filteredUnitItems
      .filter((it) => it.status !== 'arsivlendi')
      .map((it) => it.id);
    setSelectedIds(ids);
  };

  const handleAddToPool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUnit) return;
    setFeedback(null);

    let itemsToCreate: Array<{ title: string; description?: string; priority?: TaskPoolPriority }> =
      [];

    if (addMode === 'batch') {
      itemsToCreate = batchRows
        .map((r) => ({ title: r.title.trim(), priority: r.priority }))
        .filter((r) => r.title.length > 0);
    } else if (addMode === 'detailed') {
      if (detailTitle.trim()) {
        itemsToCreate = [
          {
            title: detailTitle.trim(),
            description: detailDesc.trim(),
            priority: detailPriority,
          },
        ];
      }
    } else {
      itemsToCreate = pasteText
        .split('\n')
        .map((line) => line.replace(/^\s*[-*•\d.)]+\s*/, '').trim())
        .filter((line) => line.length > 0)
        .map((title) => ({ title, priority: pastePriority }));
    }

    if (itemsToCreate.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Havuza eklemek için en az bir görev maddesi yazmalısınız.',
      });
      return;
    }

    const maxOrder = unitItems.reduce((mx, it) => Math.max(mx, Number(it.sort_order || 0)), 0);
    setAddingBusy(true);
    try {
      const count = await createTaskPoolItems(currentUser, activeUnit, itemsToCreate, maxOrder + 1);
      setBatchRows([
        { id: `r_${Date.now()}_1`, title: '', priority: 'Normal' },
        { id: `r_${Date.now()}_2`, title: '', priority: 'Normal' },
        { id: `r_${Date.now()}_3`, title: '', priority: 'Normal' },
      ]);
      setDetailTitle('');
      setDetailDesc('');
      setPasteText('');
      await loadPool();
      onDataChanged();
      setFeedback({
        type: 'ok',
        text: `${activeUnit.name} görev havuzuna ${count} yeni görev maddesi eklendi.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Görev havuzuna eklenemedi.',
      });
    } finally {
      setAddingBusy(false);
    }
  };

  const handleAssignSelected = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUnit) return;
    setFeedback(null);

    if (selectedOrderedItems.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Lütfen havuzdan sırayla en az bir görev maddesi seçin.',
      });
      return;
    }

    const targetAssignee = subordinates.find((u) => u.uid === assigneeUid);
    if (!targetAssignee) {
      setFeedback({
        type: 'err',
        text: 'Lütfen alt yetkili veya birim üyesi seçin.',
      });
      return;
    }

    setAssignBusy(true);
    try {
      await assignFromTaskPool(
        currentUser,
        councils,
        units,
        activeUnit,
        selectedOrderedItems,
        targetAssignee,
        {
          title: assignTitle,
          description: assignDesc,
          start_date: assignStart,
          due_date: assignDue,
          attachment_ids: assignAttachments.map((a) => a.id),
        }
      );
      setSelectedIds([]);
      setAssignTitle('');
      setAssignDesc('');
      setAssignAttachments([]);
      await loadPool();
      onDataChanged();
      setFeedback({
        type: 'ok',
        text: `${selectedOrderedItems.length} maddelik sıralı görev "${targetAssignee.full_name}" yetkilisine/üyesine atandı.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Görev ataması tamamlanamadı.',
      });
    } finally {
      setAssignBusy(false);
    }
  };

  const handleStatusChange = async (item: TaskPoolItem, status: TaskPoolStatus) => {
    setFeedback(null);
    try {
      await updateTaskPoolItemStatus(currentUser, item, status);
      if (status === 'arsivlendi') {
        setSelectedIds((prev) => prev.filter((id) => id !== item.id));
      }
      await loadPool();
      onDataChanged();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Havuz maddesi güncellenemedi.',
      });
    }
  };

  if (!canManage) {
    return (
      <div className="border border-rose-500/35 bg-[#0E0C12] rounded-xl p-6 text-center text-sm text-rose-200">
        Görev Havuzu yalnızca Birim Başkanı ve üstü yetkililere açıktır.
      </div>
    );
  }

  const selectedTarget = subordinates.find((u) => u.uid === assigneeUid);
  const attachmentUnitId = selectedTarget?.unit_id || activeUnit?.id || currentUser.unit_id || null;
  const attachmentCouncilId =
    selectedTarget?.council_id || activeUnit?.council_id || currentUser.council_id || null;
  const attachmentVisibility = attachmentUnitId
    ? 'unit'
    : attachmentCouncilId
      ? 'council'
      : 'all';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#C4C9D4]/25 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#E5E7EB] mb-1">
            <Layers className="w-3.5 h-3.5" />
            <span>BİRİM BAZLI GÖREV HAVUZU &amp; HİYERARŞİK ATAMA</span>
          </div>
          <h2 className="font-serif text-3xl font-semibold text-white">Görev Havuzu</h2>
          <p className="text-sm text-[#D1D5DB] mt-1">
            Her birim için madde madde görev havuzu oluşturun, maddeleri sırasıyla seçin ve yalnızca
            sizden alt yetkideki yetkili veya birim üyelerine atayın.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenTasks}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-[#C4C9D4]/40 bg-[#0B090E] text-white hover:bg-[#17131E] hover:border-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <CheckSquare className="w-3.5 h-3.5" />
          <span>Görev Takibini Aç</span>
        </button>
      </div>

      {/* Unit Selector Strip */}
      <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
            <Building2 className="w-4 h-4 text-[#D1D5DB]" />
            <span>Birim Seçenekleri ({authorizedUnits.length} Yetkili Birim)</span>
          </span>
          {activeUnit && (
            <span className="text-xs text-[#B8BDC7]">
              Seçili Havuz: <strong className="text-white">{activeUnit.name}</strong> (
              {activeUnit.council_name})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {authorizedUnits.map((u) => {
            const counts = unitCounts.get(u.id) || { waiting: 0, assigned: 0 };
            const isSelected = u.id === selectedUnitId;
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => handleSelectUnit(u.id)}
                className={`text-left rounded-lg border px-3.5 py-2.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#EAECEF] border-white text-[#09080C]'
                    : 'bg-[#070609] border-[#C4C9D4]/25 text-white hover:border-white/60'
                }`}
              >
                <div
                  className={`text-[10px] truncate ${
                    isSelected ? 'text-[#374151]' : 'text-[#9CA3AF]'
                  }`}
                >
                  {u.council_name}
                </div>
                <div className="text-xs font-semibold truncate mt-0.5">{u.name}</div>
                <div
                  className={`text-[11px] font-mono tabular-nums mt-1 ${
                    isSelected ? 'text-[#111827]' : 'text-[#D1D5DB]'
                  }`}
                >
                  Havuzda: {counts.waiting} · Atanan: {counts.assigned}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-400/50 bg-[#0B1712] text-emerald-200'
              : 'border-rose-400/50 bg-[#1B0B10] text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {activeUnit && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Add to Pool + Unit Pool List */}
          <div className="xl:col-span-7 space-y-6">
            {/* Add Items to Unit Pool */}
            <form
              onSubmit={handleAddToPool}
              className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-serif text-xl font-semibold text-white">
                    {activeUnit.name} — Havuza Madde Ekle
                  </h3>
                  <p className="text-xs text-[#B8BDC7] mt-0.5">
                    Bu birim için tek tek veya madde madde toplu görev havuzu oluşturun.
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 rounded-lg border border-[#C4C9D4]/25 bg-[#070609]">
                  <button
                    type="button"
                    onClick={() => setAddMode('batch')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      addMode === 'batch'
                        ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                        : 'text-[#D1D5DB] hover:text-white'
                    }`}
                  >
                    Madde Madde
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddMode('paste')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      addMode === 'paste'
                        ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                        : 'text-[#D1D5DB] hover:text-white'
                    }`}
                  >
                    Toplu Liste
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddMode('detailed')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      addMode === 'detailed'
                        ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                        : 'text-[#D1D5DB] hover:text-white'
                    }`}
                  >
                    Detaylı Tek
                  </button>
                </div>
              </div>

              {addMode === 'batch' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[#E5E7EB] font-medium">
                      Görev Maddeleri ({batchRows.length} satır)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setBatchRows((prev) => [
                          ...prev,
                          {
                            id: `r_${Date.now()}_${prev.length + 1}`,
                            title: '',
                            priority: 'Normal',
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#C4C9D4]/35 bg-[#070609] text-white hover:border-white cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Satır Ekle</span>
                    </button>
                  </div>

                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {batchRows.map((row, idx) => (
                      <div key={row.id} className="flex items-center gap-2">
                        <span className="w-6 text-right font-mono tabular-nums text-xs text-[#B8BDC7] shrink-0">
                          {idx + 1}.
                        </span>
                        <input
                          type="text"
                          value={row.title}
                          onChange={(e) => {
                            const val = e.target.value;
                            setBatchRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, title: val } : r))
                            );
                          }}
                          placeholder={`${idx + 1}. havuz maddesini yazın...`}
                          className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                        />
                        <select
                          value={row.priority}
                          onChange={(e) => {
                            const p = e.target.value as TaskPoolPriority;
                            setBatchRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, priority: p } : r))
                            );
                          }}
                          className="px-2 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                        >
                          {PRIORITY_OPTIONS.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                        {batchRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setBatchRows((prev) =>
                                prev.length <= 1 ? prev : prev.filter((r) => r.id !== row.id)
                              )
                            }
                            className="p-2 rounded-lg border border-[#C4C9D4]/25 bg-[#070609] text-[#B8BDC7] hover:text-rose-300 cursor-pointer"
                            title="Satırı kaldır"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {addMode === 'paste' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-[#D1D5DB]">
                      Her satıra bir görev maddesi yazın veya yapıştırın:
                    </span>
                    <select
                      value={pastePriority}
                      onChange={(e) => setPastePriority(e.target.value as TaskPoolPriority)}
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    >
                      {PRIORITY_OPTIONS.map((p) => (
                        <option key={p} value={p}>
                          Öncelik: {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    rows={5}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder={`Örnek:\nHaftalık stok sayımını kontrol et\nEksik ürün listesini çıkar\nKargo takip numaralarını güncelle`}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                  />
                </div>
              )}

              {addMode === 'detailed' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      value={detailTitle}
                      onChange={(e) => setDetailTitle(e.target.value)}
                      placeholder="Görev maddesi başlığı"
                      className="sm:col-span-2 px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                    />
                    <select
                      value={detailPriority}
                      onChange={(e) => setDetailPriority(e.target.value as TaskPoolPriority)}
                      className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                    >
                      {PRIORITY_OPTIONS.map((p) => (
                        <option key={p} value={p}>
                          Öncelik: {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    rows={2}
                    value={detailDesc}
                    onChange={(e) => setDetailDesc(e.target.value)}
                    placeholder="Madde açıklaması veya dikkat edilecek detaylar (opsiyonel)..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={addingBusy}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer disabled:opacity-60"
              >
                <ListPlus className="w-4 h-4" />
                <span>{addingBusy ? 'Havuza Ekleniyor...' : `${activeUnit.name} Havuzuna Ekle`}</span>
              </button>
            </form>

            {/* Unit Pool List with Sequential Selection */}
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-serif text-xl font-semibold text-white">
                    Havuzdaki Görevler ({filteredUnitItems.length})
                  </h3>
                  <p className="text-xs text-[#B8BDC7]">
                    Sırayla atamak istediğiniz maddelere tıklayın; tıklama sıranıza göre numaralandırılır.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border border-[#C4C9D4]/25 bg-[#070609]">
                  {[
                    { id: 'havuzda', label: 'Havuzda' },
                    { id: 'atandi', label: 'Atandı' },
                    { id: 'arsivlendi', label: 'Arşiv' },
                    { id: 'all', label: 'Tümü' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatusFilter(f.id as typeof statusFilter)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        statusFilter === f.id
                          ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                          : 'text-[#D1D5DB] hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#D1D5DB]">
                  Seçilen Madde: <strong className="text-white">{selectedOrderedItems.length}</strong>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllVisible}
                    className="px-2.5 py-1 rounded border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer"
                  >
                    Görünenleri Sırayla Seç
                  </button>
                  {selectedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="px-2.5 py-1 rounded border border-[#C4C9D4]/30 bg-[#070609] text-[#D1D5DB] hover:text-white cursor-pointer"
                    >
                      Seçimi Temizle
                    </button>
                  )}
                </div>
              </div>

              {loading ? (
                <div className="p-6 text-center text-xs text-[#9CA3AF]">Havuz yükleniyor...</div>
              ) : filteredUnitItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#C4C9D4]/25 bg-[#070609] p-6 text-center text-xs text-[#B8BDC7]">
                  Bu görünümde havuz maddesi bulunmamaktadır. Yukarıdaki formdan madde ekleyebilirsiniz.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredUnitItems.map((item) => {
                    const orderIdx = selectedIds.indexOf(item.id);
                    const isSelected = orderIdx !== -1;
                    const isArchived = item.status === 'arsivlendi';

                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-3.5 transition-colors ${
                          isSelected
                            ? 'border-white bg-[#17131E]'
                            : isArchived
                              ? 'border-rose-500/30 bg-[#140A0E] opacity-75'
                              : 'border-[#C4C9D4]/25 bg-[#070609] hover:border-white/45'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          {!isArchived && (
                            <button
                              type="button"
                              onClick={() => toggleSelectPoolItem(item.id)}
                              className={`mt-0.5 w-7 h-7 rounded-lg border flex items-center justify-center text-xs font-mono font-bold shrink-0 cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-[#EAECEF] border-white text-[#09080C]'
                                  : 'bg-[#0E0C12] border-[#C4C9D4]/35 text-[#9CA3AF] hover:border-white hover:text-white'
                              }`}
                              title={isSelected ? 'Seçimden çıkar' : 'Sıraya ekle'}
                            >
                              {isSelected ? `#${orderIdx + 1}` : <Check className="w-3.5 h-3.5 opacity-40" />}
                            </button>
                          )}

                          <div
                            className="min-w-0 flex-1 cursor-pointer"
                            onClick={() => !isArchived && toggleSelectPoolItem(item.id)}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-sm font-medium text-white">{item.title}</span>
                              <div className="flex items-center gap-2 text-[11px]">
                                <span
                                  className={
                                    item.priority === 'Acil'
                                      ? 'text-rose-300 font-semibold'
                                      : item.priority === 'Öncelikli'
                                        ? 'text-amber-200 font-semibold'
                                        : 'text-[#B8BDC7]'
                                  }
                                >
                                  {item.priority}
                                </span>
                                <span className="text-[#9CA3AF]">·</span>
                                <span
                                  className={
                                    item.status === 'havuzda'
                                      ? 'text-[#EAECEF]'
                                      : item.status === 'atandi'
                                        ? 'text-emerald-300'
                                        : 'text-rose-300'
                                  }
                                >
                                  {item.status === 'havuzda'
                                    ? 'Havuzda'
                                    : item.status === 'atandi'
                                      ? `Atandı (${item.assigned_count} kez)`
                                      : 'Arşivlendi'}
                                </span>
                              </div>
                            </div>

                            {item.description && (
                              <p className="text-xs text-[#D1D5DB] mt-1">{item.description}</p>
                            )}

                            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
                              <span>
                                Ekleyen: {item.created_by_name} ·{' '}
                                <span className="font-mono">{formatDateTime(item.created_at)}</span>
                                {item.last_assigned_to_name && (
                                  <>
                                    {' · '}
                                    <span className="text-[#D1D5DB]">
                                      Son atanan: {item.last_assigned_to_name}
                                    </span>
                                  </>
                                )}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {isArchived ? (
                              <button
                                type="button"
                                onClick={() => handleStatusChange(item, 'havuzda')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#C4C9D4]/30 bg-[#0E0C12] text-[11px] text-white hover:border-white cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Havuza Al</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleStatusChange(item, 'arsivlendi')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#C4C9D4]/25 bg-[#0E0C12] text-[11px] text-[#B8BDC7] hover:text-rose-200 hover:border-rose-400/50 cursor-pointer"
                                title="Kalıcı silme olmadan arşivle"
                              >
                                <Archive className="w-3 h-3" />
                                <span>Arşivle</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Sequential Selection Order & Subordinate Assignment */}
          <form
            onSubmit={handleAssignSelected}
            className="xl:col-span-5 border border-[#C4C9D4]/30 bg-[#0E0C12] rounded-xl p-5 space-y-4 xl:sticky xl:top-6"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#C4C9D4]/20 pb-3">
              <div>
                <h3 className="font-serif text-xl font-semibold text-white">
                  Sıralı Görev Atama Paneli
                </h3>
                <p className="text-[11px] text-[#B8BDC7] mt-0.5">
                  Seçilen maddeler sıra numaralarıyla alttaki yetkili veya birime üyesine atanır.
                </p>
              </div>
              <ListChecks className="w-5 h-5 text-[#EAECEF] shrink-0" />
            </div>

            {/* Hierarchy rule notice */}
            <div className="rounded-lg border border-[#C4C9D4]/20 bg-[#070609] p-3 flex items-start gap-2.5 text-xs text-[#D1D5DB]">
              <ShieldCheck className="w-4 h-4 text-[#EAECEF] shrink-0 mt-0.5" />
              <span>
                Hiyerarşi kuralı aktiftir: Yalnızca sizden alt yetkideki yetkili ve birim üyelerine
                atama yapabilirsiniz; üst makamlara veya eş makamlara görev atanamaz.
              </span>
            </div>

            {/* Ordered Selected Items Queue */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white">
                  Seçim Sırası ({selectedOrderedItems.length} Madde)
                </span>
                {selectedOrderedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-[#B8BDC7] hover:text-white cursor-pointer"
                  >
                    Listeyi Boşalt
                  </button>
                )}
              </div>

              {selectedOrderedItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#C4C9D4]/25 bg-[#070609] p-4 text-center text-xs text-[#9CA3AF]">
                  Soldaki havuzdan görev maddelerine tıklayarak atama sırasını oluşturun.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {selectedOrderedItems.map((it, idx) => (
                    <div
                      key={it.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#C4C9D4]/25 bg-[#070609] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-2">
                        <span className="font-mono font-bold text-[#EAECEF] shrink-0">
                          {idx + 1}.
                        </span>
                        <span className="text-white truncate">{it.title}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveSelectedOrder(idx, -1)}
                          className="p-1 rounded border border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white disabled:opacity-30 cursor-pointer"
                          title="Yukarı taşı"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === selectedOrderedItems.length - 1}
                          onClick={() => moveSelectedOrder(idx, 1)}
                          className="p-1 rounded border border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white disabled:opacity-30 cursor-pointer"
                          title="Aşağı taşı"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleSelectPoolItem(it.id)}
                          className="p-1 rounded border border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-rose-300 cursor-pointer"
                          title="Kaldır"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Target Subordinate */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-[#D1D5DB]">
                  Atanacak Alt Yetkili veya Birim Üyesi *
                </label>
                {currentUser.scope !== 'unit_head' && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#D1D5DB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyUnitSubordinates}
                      onChange={(e) => setOnlyUnitSubordinates(e.target.checked)}
                      className="accent-white cursor-pointer"
                    />
                    <span>Önce Bu Birimdekiler</span>
                  </label>
                )}
              </div>

              {visibleSubordinates.length === 0 ? (
                <div className="rounded-lg border border-amber-500/35 bg-amber-950/30 p-3 text-xs text-amber-200">
                  Yetki alanınızda sizden alt kademede aktif bir yetkili veya birim üyesi bulunmuyor.
                </div>
              ) : (
                <select
                  required
                  value={assigneeUid}
                  onChange={(e) => setAssigneeUid(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {visibleSubordinates.map((u) => {
                    const uObj = units.find((unitItem) => unitItem.id === u.unit_id);
                    return (
                      <option key={u.uid} value={u.uid}>
                        {u.full_name} — {u.custom_title || u.role_title}
                        {uObj ? ` (${uObj.name})` : ''}
                      </option>
                    );
                  })}
                </select>
              )}
            </div>

            <input
              type="text"
              value={assignTitle}
              onChange={(e) => setAssignTitle(e.target.value)}
              placeholder={`${activeUnit.name} — Sıralı Görev Paketi (boş bırakılırsa otomatik adlandırılır)`}
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
            />

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Başlangıç Tarihi</label>
                <input
                  type="date"
                  value={assignStart}
                  onChange={(e) => setAssignStart(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Son Teslim Tarihi</label>
                <input
                  type="date"
                  value={assignDue}
                  onChange={(e) => setAssignDue(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                />
              </div>
            </div>

            <textarea
              rows={2}
              value={assignDesc}
              onChange={(e) => setAssignDesc(e.target.value)}
              placeholder="Atanan kişiye genel not veya yönerge (opsiyonel)..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
            />

            <AttachmentUploader
              attachments={assignAttachments}
              onChange={setAssignAttachments}
              currentUser={currentUser}
              category="gorev"
              visibility={attachmentVisibility}
              councilId={attachmentCouncilId}
              unitId={attachmentUnitId}
              label="Görev Paketi Ek PDF / Belge Ekle"
            />

            <button
              type="submit"
              disabled={assignBusy || selectedOrderedItems.length === 0 || !assigneeUid}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {assignBusy
                  ? 'Atanıyor...'
                  : `Seçili ${selectedOrderedItems.length} Görevi Sırayla Ata`}
              </span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
