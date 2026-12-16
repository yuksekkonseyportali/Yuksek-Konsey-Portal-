import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  CheckSquare,
  FolderArchive,
  ListChecks,
  Plus,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import {
  canUserManageTaskPool,
  createArchiveDocument,
  createTask,
  formatDateTime,
  getAssignableSubordinates,
  listArchiveDocuments,
  listTasks,
  softDeleteArchiveDocument,
  submitTaskResponse,
  updateTaskStatus,
} from '../lib/portalStore';
import type {
  ArchiveDocument,
  Council,
  DirectoryUser,
  FileAttachment,
  PortalUser,
  TaskItem,
  TaskRecord,
  Unit,
} from '../types/portal';
import { AttachmentList, AttachmentUploader } from './AttachmentField';

interface TasksAndArchiveProps {
  mode: 'tasks' | 'archive';
  councils: Council[];
  units: Unit[];
  directory: DirectoryUser[];
  currentUser: PortalUser;
  onDataChanged: () => void;
  onOpenTaskResponses?: () => void;
}

const ARCHIVE_CATEGORIES = [
  'Yönetim Kararları',
  'Kurul Kararları',
  'Politikalar',
  'Yönetmelikler',
  'Eğitim Belgeleri',
  'PDF Kitaplar',
  'Fotoğraflar',
  'Faaliyet Raporları',
  'Topluluk Belgeleri',
  'Geçmiş Kayıtlar',
];

const TASK_STATUSES: TaskRecord['status'][] = ['Yeni', 'Devam ediyor', 'Tamamlandı', 'Gecikti'];

interface DraftResponseState {
  statusAfter: TaskRecord['status'];
  summaryNote: string;
  items: TaskItem[];
  attachments: FileAttachment[];
}

export const TasksAndArchive: React.FC<TasksAndArchiveProps> = ({
  mode,
  councils,
  units,
  directory,
  currentUser,
  onDataChanged,
  onOpenTaskResponses,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [documents, setDocuments] = useState<ArchiveDocument[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Task creation form (Birim Başkanı ve üstü -> yalnızca alt yetkililere)
  const canCreateTask = canUserManageTaskPool(currentUser);
  const assignableUsers = useMemo(
    () => getAssignableSubordinates(currentUser, directory),
    [directory, currentUser]
  );

  const [assignMode, setAssignMode] = useState<'single' | 'multi'>('single');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [multiItems, setMultiItems] = useState<Array<{ id: string; text: string }>>([
    { id: 'm_1', text: '' },
    { id: 'm_2', text: '' },
  ]);
  const [assigneeUid, setAssigneeUid] = useState<string>(assignableUsers[0]?.uid || '');
  const [taskStart, setTaskStart] = useState(todayStr);
  const [taskDue, setTaskDue] = useState(todayStr);
  const [taskAttachments, setTaskAttachments] = useState<FileAttachment[]>([]);
  const [submittingTask, setSubmittingTask] = useState(false);

  // Task filtering & interactive per-task response drafts
  const [taskFilter, setTaskFilter] = useState<'all' | 'mine' | 'created' | 'answered'>('all');
  const [expandedResponseTaskId, setExpandedResponseTaskId] = useState<string | null>(null);
  const [draftResponses, setDraftResponses] = useState<Record<string, DraftResponseState>>({});
  const [sendingResponseId, setSendingResponseId] = useState<string | null>(null);

  // Archive form + filters
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState(ARCHIVE_CATEGORIES[0]);
  const [docDesc, setDocDesc] = useState('');
  const [docDate, setDocDate] = useState(todayStr);
  const [docVisibility, setDocVisibility] = useState<'all' | 'council' | 'unit' | 'executive'>(
    currentUser.scope === 'top_executive' ? 'all' : 'council'
  );
  const [docAttachments, setDocAttachments] = useState<FileAttachment[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('Tümü');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [markingDeleteId, setMarkingDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  const loadData = useCallback(async () => {
    if (mode === 'tasks') {
      const list = await listTasks(currentUser);
      setTasks(list);
    } else {
      const list = await listArchiveDocuments(currentUser);
      setDocuments(list);
    }
  }, [mode, currentUser]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (assignableUsers.length > 0 && !assignableUsers.some((u) => u.uid === assigneeUid)) {
      setAssigneeUid(assignableUsers[0].uid);
    }
  }, [assignableUsers, assigneeUid]);

  const initDraftForTask = (t: TaskRecord): DraftResponseState => ({
    statusAfter: t.status === 'Yeni' ? 'Tamamlandı' : t.status,
    summaryNote: t.response_text || '',
    items: (t.items || []).map((it) => ({
      ...it,
      selected: Boolean(it.selected || it.completed),
      completed: Boolean(it.completed),
      response_text: it.response_text || '',
      attachment_ids: it.attachment_ids || [],
      attachments: it.attachments || [],
    })),
    attachments: t.response_attachments || [],
  });

  const getDraft = (t: TaskRecord): DraftResponseState =>
    draftResponses[t.id] || initDraftForTask(t);

  const updateDraft = (t: TaskRecord, updater: (prev: DraftResponseState) => DraftResponseState) => {
    setDraftResponses((prev) => {
      const current = prev[t.id] || initDraftForTask(t);
      return { ...prev, [t.id]: updater(current) };
    });
  };

  const handleAddMultiItem = () => {
    setMultiItems((prev) => [
      ...prev,
      { id: `m_${prev.length + 1}_${Date.now().toString(36)}`, text: '' },
    ]);
  };

  const handleRemoveMultiItem = (id: string) => {
    setMultiItems((prev) => (prev.length <= 1 ? prev : prev.filter((it) => it.id !== id)));
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const targetAssignee = assignableUsers.find((u) => u.uid === assigneeUid);
    if (!targetAssignee) {
      setFeedback({ type: 'err', text: 'Lütfen görevlendirilecek yetkiliyi seçin.' });
      return;
    }

    const cleanedItems =
      assignMode === 'multi'
        ? multiItems
            .map((it, idx) => ({
              id: `m_${idx + 1}`,
              text: it.text.trim(),
            }))
            .filter((it) => it.text.length > 0)
        : [];

    if (assignMode === 'multi' && cleanedItems.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Çoklu görev atamak için en az bir madde yazmalısınız.',
      });
      return;
    }

    setSubmittingTask(true);
    try {
      await createTask(currentUser, councils, units, targetAssignee, {
        title: taskTitle,
        description: taskDesc,
        start_date: taskStart,
        due_date: taskDue,
        attachment_ids: taskAttachments.map((a) => a.id),
        task_mode: assignMode,
        items: cleanedItems,
      });
      setTaskTitle('');
      setTaskDesc('');
      setMultiItems([
        { id: 'm_1', text: '' },
        { id: 'm_2', text: '' },
      ]);
      setTaskAttachments([]);
      await loadData();
      onDataChanged();
      setFeedback({
        type: 'ok',
        text:
          assignMode === 'multi'
            ? `${cleanedItems.length} maddelik çoklu görev oluşturuldu ve yetkiliye bildirim gönderildi.`
            : 'Tekli görev oluşturuldu ve ilgili yetkiliye bildirim gönderildi.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Görev eklenemedi.' });
    } finally {
      setSubmittingTask(false);
    }
  };

  const handleUpdateTaskStatus = async (taskId: string, status: TaskRecord['status']) => {
    await updateTaskStatus(currentUser, taskId, status);
    await loadData();
    onDataChanged();
  };

  const handleSubmitResponse = async (t: TaskRecord) => {
    setFeedback(null);
    const draft = getDraft(t);
    const isMulti = (t.items && t.items.length > 0) || t.task_mode === 'multi';
    const hasCompletedItem = draft.items.some((it) => it.completed);
    const allItemsCompleted = isMulti && draft.items.length > 0 && draft.items.every((it) => it.completed);

    const computedStatus: TaskRecord['status'] = isMulti
      ? allItemsCompleted
        ? 'Tamamlandı'
        : hasCompletedItem && draft.statusAfter === 'Yeni'
          ? 'Devam ediyor'
          : draft.statusAfter
      : draft.statusAfter;

    setSendingResponseId(t.id);
    try {
      await submitTaskResponse(currentUser, t, {
        statusAfter: computedStatus,
        summaryNote: draft.summaryNote,
        items: draft.items,
        attachmentIds: draft.attachments.map((a) => a.id),
      });
      setDraftResponses((prev) => {
        const next = { ...prev };
        delete next[t.id];
        return next;
      });
      setExpandedResponseTaskId(null);
      await loadData();
      onDataChanged();
      setFeedback({
        type: 'ok',
        text: `"${t.title}" görevi için yanıtınız ve ekleriniz Görev Cevapları bölümüne iletildi.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Görev yanıtı gönderilemedi.',
      });
    } finally {
      setSendingResponseId(null);
    }
  };

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (taskFilter === 'mine') return t.assignee_uid === currentUser.uid;
      if (taskFilter === 'created') return t.created_by_uid === currentUser.uid;
      if (taskFilter === 'answered') return Boolean(t.has_response);
      return true;
    });
  }, [tasks, taskFilter, currentUser.uid]);

  const handleCreateArchiveDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await createArchiveDocument(currentUser, {
        title: docTitle,
        category: docCategory,
        description: docDesc,
        doc_date: docDate,
        visibility: docVisibility,
        attachment_ids: docAttachments.map((a) => a.id),
      });
      setDocTitle('');
      setDocDesc('');
      setDocAttachments([]);
      await loadData();
      onDataChanged();
      setFeedback({ type: 'ok', text: 'Belge dijital arşive kaydedildi.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Belge kaydedilemedi.',
      });
    }
  };

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents
      .filter((d) => {
        if (filterCategory !== 'Tümü' && d.category !== filterCategory) return false;
        if (!q) return true;
        return (
          d.title.toLowerCase().includes(q) ||
          d.description.toLowerCase().includes(q) ||
          d.category.toLowerCase().includes(q) ||
          d.uploader_name.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        sortOrder === 'desc'
          ? b.doc_date.localeCompare(a.doc_date)
          : a.doc_date.localeCompare(b.doc_date)
      );
  }, [documents, searchQuery, filterCategory, sortOrder]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#C4C9D4]/25 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#E5E7EB] mb-1">
            {mode === 'tasks' ? (
              <>
                <CheckSquare className="w-3.5 h-3.5" />
                <span>GÖREV VE FAALİYET TAKİBİ</span>
              </>
            ) : (
              <>
                <FolderArchive className="w-3.5 h-3.5" />
                <span>KURUMSAL DİJİTAL ARŞİV</span>
              </>
            )}
          </div>
          <h2 className="font-serif text-3xl font-semibold text-white">
            {mode === 'tasks' ? 'Görev ve Faaliyet Takip Sistemi' : 'Dijital Arşiv ve Belge Yönetimi'}
          </h2>
        </div>

        {mode === 'tasks' && onOpenTaskResponses && (
          <button
            type="button"
            onClick={onOpenTaskResponses}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-[#C4C9D4]/40 bg-[#0B090E] text-white hover:bg-[#17131E] hover:border-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Görev Cevapları Bölümünü Aç</span>
          </button>
        )}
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

      {mode === 'tasks' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {canCreateTask && (
            <form
              onSubmit={handleCreateTask}
              className="lg:col-span-5 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-serif text-xl font-semibold text-white">Yeni Görev Oluştur</h3>
                <div className="flex items-center gap-1 p-1 rounded-lg border border-[#C4C9D4]/25 bg-[#070609]">
                  <button
                    type="button"
                    onClick={() => setAssignMode('single')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      assignMode === 'single'
                        ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                        : 'text-[#D1D5DB] hover:text-white'
                    }`}
                  >
                    Tekli Görev
                  </button>
                  <button
                    type="button"
                    onClick={() => setAssignMode('multi')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      assignMode === 'multi'
                        ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                        : 'text-[#D1D5DB] hover:text-white'
                    }`}
                  >
                    Çoklu Görev
                  </button>
                </div>
              </div>

              <p className="text-xs text-[#B8BDC7]">
                {assignMode === 'single'
                  ? 'Tek bir görev başlığı ve açıklamasıyla görevlendirme yapın.'
                  : 'Madde madde alt görevler ekleyerek çoklu kontrol listesi atayın.'}
              </p>

              <input
                type="text"
                required
                placeholder={
                  assignMode === 'multi'
                    ? 'Çoklu görev paket başlığı (ör. Haftalık Hazırlık)'
                    : 'Görev başlığı'
                }
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />

              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">
                  Görevlendirilen Kişi (Sizden Alt Yetkili / Üye)
                </label>
                {assignableUsers.length === 0 ? (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-950/30 p-2.5 text-xs text-amber-200">
                    Yetki alanınızda sizden alt kademede aktif bir yetkili veya birim üyesi bulunmuyor.
                  </div>
                ) : (
                  <select
                    value={assigneeUid}
                    onChange={(e) => setAssigneeUid(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  >
                    {assignableUsers.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.full_name} — {u.custom_title || u.role_title}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Başlangıç Tarihi</label>
                  <input
                    type="date"
                    value={taskStart}
                    onChange={(e) => setTaskStart(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#D1D5DB] mb-1">Son Teslim Tarihi</label>
                  <input
                    type="date"
                    value={taskDue}
                    onChange={(e) => setTaskDue(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                  />
                </div>
              </div>

              {assignMode === 'multi' && (
                <div className="space-y-2.5 pt-1 border-t border-[#C4C9D4]/20">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                      <ListChecks className="w-3.5 h-3.5 text-[#D1D5DB]" />
                      <span>Görev Maddeleri ({multiItems.length})</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleAddMultiItem}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#C4C9D4]/35 bg-[#070609] text-white hover:border-white transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Madde Ekle</span>
                    </button>
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {multiItems.map((item, idx) => (
                      <div key={item.id} className="flex items-center gap-2">
                        <span className="w-6 text-right font-mono tabular-nums text-xs text-[#B8BDC7] shrink-0">
                          {idx + 1}.
                        </span>
                        <input
                          type="text"
                          value={item.text}
                          onChange={(e) =>
                            setMultiItems((prev) =>
                              prev.map((row) =>
                                row.id === item.id ? { ...row, text: e.target.value } : row
                              )
                            )
                          }
                          placeholder={`${idx + 1}. görev maddesini yazın...`}
                          className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                        />
                        {multiItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMultiItem(item.id)}
                            title="Maddeyi kaldır"
                            className="p-1.5 rounded-md border border-[#C4C9D4]/25 bg-[#070609] text-[#B8BDC7] hover:text-rose-300 hover:border-rose-400/50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <textarea
                rows={3}
                placeholder={
                  assignMode === 'multi'
                    ? 'Çoklu görev hakkında genel not veya açıklama (opsiyonel)...'
                    : 'Görev açıklaması...'
                }
                value={taskDesc}
                onChange={(e) => setTaskDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
              />

              {(() => {
                const targetObj = assignableUsers.find((u) => u.uid === assigneeUid);
                const targetUnitId = targetObj?.unit_id || currentUser.unit_id || null;
                const targetCouncilId = targetObj?.council_id || currentUser.council_id || null;
                const targetVis = targetUnitId ? 'unit' : targetCouncilId ? 'council' : 'all';
                return (
                  <AttachmentUploader
                    attachments={taskAttachments}
                    onChange={setTaskAttachments}
                    currentUser={currentUser}
                    category="gorev"
                    visibility={targetVis}
                    councilId={targetCouncilId}
                    unitId={targetUnitId}
                  />
                );
              })()}

              <button
                type="submit"
                disabled={submittingTask || !assigneeUid}
                className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer disabled:opacity-60"
              >
                {submittingTask
                  ? 'Kaydediliyor...'
                  : assignMode === 'multi'
                    ? 'Çoklu Görevi Ata'
                    : 'Tekli Görevi Ata'}
              </button>
            </form>
          )}

          <div className={`${canCreateTask ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-serif text-xl font-semibold text-white">
                Görev Listesi ({filteredTasks.length})
              </h3>
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border border-[#C4C9D4]/25 bg-[#0E0C12]">
                {[
                  { id: 'all', label: 'Tümü' },
                  { id: 'mine', label: 'Bana Atananlar' },
                  ...(canCreateTask ? [{ id: 'created', label: 'Atadıklarım' }] : []),
                  { id: 'answered', label: 'Yanıtlananlar' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTaskFilter(tab.id as typeof taskFilter)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      taskFilter === tab.id
                        ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                        : 'text-[#D1D5DB] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredTasks.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#B8BDC7]">
                Bu filtreye uygun atanmış görev bulunmamaktadır.
              </div>
            ) : (
              filteredTasks.map((t) => {
                const isMulti = t.task_mode === 'multi' || (t.items && t.items.length > 0);
                const draft = getDraft(t);
                const isAssigneeOrEditor =
                  t.assignee_uid === currentUser.uid ||
                  t.created_by_uid === currentUser.uid ||
                  currentUser.scope === 'top_executive' ||
                  (currentUser.scope === 'council_chair' && currentUser.council_id === t.council_id) ||
                  (currentUser.scope === 'unit_head' && currentUser.unit_id === t.unit_id);
                const isResponding =
                  expandedResponseTaskId === t.id || t.assignee_uid === currentUser.uid;
                const fileCouncilId = t.council_id || currentUser.council_id || null;
                const fileVisibility = t.unit_id ? 'unit' : fileCouncilId ? 'council' : 'all';
                const completedCount = draft.items.filter((it) => it.completed).length;

                return (
                  <div
                    key={t.id}
                    className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8BDC7]">
                      <div>
                        <span className="text-white font-medium">Görevli: {t.assignee_name}</span>
                        {' · '}
                        <span>Atayan: {t.created_by_name}</span>
                        {' · '}
                        <span className="font-mono tabular-nums">
                          {t.start_date} → {t.due_date}
                        </span>
                        {isMulti && (
                          <>
                            {' · '}
                            <span className="text-[#E5E7EB]">
                              Çoklu Görev ({completedCount}/{draft.items.length} Tamamlandı)
                            </span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={t.status}
                          onChange={(e) =>
                            handleUpdateTaskStatus(t.id, e.target.value as TaskRecord['status'])
                          }
                          className="px-2.5 py-1 text-xs rounded-md border border-[#C4C9D4]/30 bg-[#070609] text-white"
                        >
                          {TASK_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        {isAssigneeOrEditor && expandedResponseTaskId !== t.id && (
                          <button
                            type="button"
                            onClick={() => setExpandedResponseTaskId(t.id)}
                            className="px-3 py-1 text-xs font-medium rounded-md border border-[#C4C9D4]/40 bg-[#070609] text-white hover:border-white cursor-pointer whitespace-nowrap"
                          >
                            Yanıtla / Düzenle
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <h4 className="font-serif text-lg font-semibold text-white">{t.title}</h4>
                      {t.description && (
                        <p className="text-xs text-[#D1D5DB] mt-1 whitespace-pre-wrap">
                          {t.description}
                        </p>
                      )}
                      <AttachmentList attachments={t.attachments} />
                    </div>

                    {t.has_response === 1 && (
                      <div className="rounded-lg border border-emerald-400/35 bg-[#08140F] p-3 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Son geri bildirim{' '}
                          <strong className="text-white">{t.submitted_by_name || t.assignee_name}</strong>{' '}
                          tarafından{' '}
                          <span className="font-mono tabular-nums">
                            {formatDateTime(t.submitted_at)}
                          </span>{' '}
                          tarihinde gönderildi.
                        </span>
                        {onOpenTaskResponses && (
                          <button
                            type="button"
                            onClick={onOpenTaskResponses}
                            className="underline text-white hover:text-emerald-100 cursor-pointer"
                          >
                            Görev Cevaplarında Gör
                          </button>
                        )}
                      </div>
                    )}

                    {/* Multi-item interactive checklist & per-item answers + PDFs */}
                    {isMulti && draft.items.length > 0 && (
                      <div className="space-y-3 pt-2 border-t border-[#C4C9D4]/20">
                        <div className="text-xs font-semibold text-white">
                          Görev Maddeleri — Seçin, Tamamlandı işaretleyin, metin ve PDF ekleyin
                        </div>
                        {draft.items.map((item, idx) => (
                          <div
                            key={item.id}
                            className={`rounded-lg border p-3.5 space-y-2.5 transition-colors ${
                              item.completed
                                ? 'border-emerald-400/45 bg-[#0A1410]'
                                : 'border-[#C4C9D4]/25 bg-[#070609]'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-[200px]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(item.completed)}
                                  disabled={!isAssigneeOrEditor}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    updateDraft(t, (prev) => ({
                                      ...prev,
                                      items: prev.items.map((row) =>
                                        row.id === item.id
                                          ? { ...row, selected: checked, completed: checked }
                                          : row
                                      ),
                                    }));
                                  }}
                                  className="mt-0.5 h-4 w-4 rounded border-[#C4C9D4] accent-white cursor-pointer"
                                />
                                <span className="text-sm text-white">
                                  <span className="font-mono text-xs text-[#B8BDC7] mr-1.5">
                                    {idx + 1}.
                                  </span>
                                  {item.text}
                                </span>
                              </label>

                              <button
                                type="button"
                                disabled={!isAssigneeOrEditor}
                                onClick={() =>
                                  updateDraft(t, (prev) => ({
                                    ...prev,
                                    items: prev.items.map((row) =>
                                      row.id === item.id
                                        ? {
                                            ...row,
                                            selected: !row.completed,
                                            completed: !row.completed,
                                          }
                                        : row
                                    ),
                                  }))
                                }
                                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                                  item.completed
                                    ? 'bg-[#EAECEF] text-[#09080C] border-white'
                                    : 'bg-[#0E0C12] text-[#D1D5DB] border-[#C4C9D4]/30 hover:border-white hover:text-white'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{item.completed ? 'Tamamlandı' : 'Tamamlandı İşaretle'}</span>
                              </button>
                            </div>

                            {(isResponding || item.response_text || (item.attachments && item.attachments.length > 0)) && (
                              <div className="pl-6 space-y-2.5">
                                {isAssigneeOrEditor && isResponding ? (
                                  <>
                                    <textarea
                                      rows={2}
                                      value={item.response_text}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        updateDraft(t, (prev) => ({
                                          ...prev,
                                          items: prev.items.map((row) =>
                                            row.id === item.id ? { ...row, response_text: val } : row
                                          ),
                                        }));
                                      }}
                                      placeholder="Bu maddeye ait cevap veya tamamlanma açıklaması yazın..."
                                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white placeholder:text-[#9CA3AF]"
                                    />
                                    <AttachmentUploader
                                      attachments={item.attachments || []}
                                      onChange={(nextFiles) =>
                                        updateDraft(t, (prev) => ({
                                          ...prev,
                                          items: prev.items.map((row) =>
                                            row.id === item.id
                                              ? {
                                                  ...row,
                                                  attachments: nextFiles,
                                                  attachment_ids: nextFiles.map((f) => f.id),
                                                }
                                              : row
                                          ),
                                        }))
                                      }
                                      currentUser={currentUser}
                                      category="gorev_cevabi"
                                      visibility={fileVisibility}
                                      councilId={fileCouncilId}
                                      unitId={t.unit_id || currentUser.unit_id || null}
                                      label="Bu Maddeye PDF / Belge Yükle"
                                      accept=".pdf,application/pdf,image/*"
                                    />
                                  </>
                                ) : (
                                  <>
                                    {item.response_text && (
                                      <p className="text-xs text-[#E5E7EB] whitespace-pre-wrap">
                                        Cevap: {item.response_text}
                                      </p>
                                    )}
                                    <AttachmentList attachments={item.attachments} />
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Single task response + general note & PDF + Geri Gönder */}
                    {isAssigneeOrEditor && isResponding ? (
                      <div className="space-y-3 pt-2 border-t border-[#C4C9D4]/20">
                        {!isMulti && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-white">
                              Tekli Görev Cevabı ve PDF Yükleme
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft(t, (prev) => ({
                                  ...prev,
                                  statusAfter:
                                    prev.statusAfter === 'Tamamlandı' ? 'Devam ediyor' : 'Tamamlandı',
                                }))
                              }
                              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                                draft.statusAfter === 'Tamamlandı'
                                  ? 'bg-[#EAECEF] text-[#09080C] border-white'
                                  : 'bg-[#070609] text-[#D1D5DB] border-[#C4C9D4]/30 hover:border-white'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>
                                {draft.statusAfter === 'Tamamlandı'
                                  ? 'Tamamlandı Olarak İşaretli'
                                  : 'Tamamlandı İşaretle'}
                              </span>
                            </button>
                          </div>
                        )}

                        <textarea
                          rows={2}
                          value={draft.summaryNote}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft(t, (prev) => ({ ...prev, summaryNote: val }));
                          }}
                          placeholder={
                            isMulti
                              ? 'Tüm görev maddeleri için genel özet / geri bildirim notu (opsiyonel)...'
                              : 'Görevi tamamladıysanız cevap metnini veya açıklamanızı yazın...'
                          }
                          className="w-full px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                        />

                        <AttachmentUploader
                          attachments={draft.attachments}
                          onChange={(nextFiles) =>
                            updateDraft(t, (prev) => ({ ...prev, attachments: nextFiles }))
                          }
                          currentUser={currentUser}
                          category="gorev_cevabi"
                          visibility={fileVisibility}
                          councilId={fileCouncilId}
                          unitId={t.unit_id || currentUser.unit_id || null}
                          label={isMulti ? 'Genel Görev Cevabı PDF / Belge Yükle' : 'Görev Cevabı PDF Yükle'}
                          accept=".pdf,application/pdf,image/*"
                        />

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <div className="flex items-center gap-2 text-xs text-[#D1D5DB]">
                            <span>Gönderim Durumu:</span>
                            <select
                              value={draft.statusAfter}
                              onChange={(e) => {
                                const st = e.target.value as TaskRecord['status'];
                                updateDraft(t, (prev) => ({ ...prev, statusAfter: st }));
                              }}
                              className="px-2.5 py-1 text-xs rounded-md border border-[#C4C9D4]/30 bg-[#070609] text-white"
                            >
                              {TASK_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </div>

                          <button
                            type="button"
                            disabled={sendingResponseId === t.id}
                            onClick={() => handleSubmitResponse(t)}
                            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>
                              {sendingResponseId === t.id
                                ? 'Gönderiliyor...'
                                : 'Geri Gönder (Görev Cevaplarına İlet)'}
                            </span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      (t.response_text || (t.response_attachments && t.response_attachments.length > 0)) && (
                        <div className="space-y-2 pt-2 border-t border-[#C4C9D4]/20 text-xs">
                          {t.response_text && (
                            <p className="text-[#E5E7EB] whitespace-pre-wrap">
                              <strong className="text-white">Görev Cevabı: </strong>
                              {t.response_text}
                            </p>
                          )}
                          <AttachmentList attachments={t.response_attachments} />
                        </div>
                      )
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCreateArchiveDoc}
            className="lg:col-span-4 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3.5"
          >
            <h3 className="font-serif text-xl font-semibold text-white">Arşive Belge Ekle</h3>
            <input
              type="text"
              required
              placeholder="Belge başlığı"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
            />
            <select
              value={docCategory}
              onChange={(e) => setDocCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              {ARCHIVE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={docDate}
                onChange={(e) => setDocDate(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
              <select
                value={docVisibility}
                onChange={(e) =>
                  setDocVisibility(e.target.value as 'all' | 'council' | 'unit' | 'executive')
                }
                className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              >
                <option value="unit">Birim İçi</option>
                <option value="council">Kurul İçi</option>
                <option value="all">Tüm Yetkililer</option>
                {currentUser.scope === 'top_executive' && (
                  <option value="executive">Yalnızca Üst Yönetim</option>
                )}
              </select>
            </div>
            <textarea
              rows={2}
              placeholder="Belge açıklaması"
              value={docDesc}
              onChange={(e) => setDocDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
            />
            <AttachmentUploader
              attachments={docAttachments}
              onChange={setDocAttachments}
              currentUser={currentUser}
              category={docCategory}
              visibility={docVisibility}
              councilId={currentUser.council_id || null}
              unitId={currentUser.unit_id || null}
              label="Belge / PDF / Görsel Yükle"
            />
            <button
              type="submit"
              className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer"
            >
              Arşive Kaydet
            </button>
          </form>

          <div className="lg:col-span-8 space-y-4">
            {/* Search & Filters */}
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4 flex flex-wrap gap-3 items-center">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-[#B8BDC7] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Arşivde başlık, açıklama veya yükleyen ara..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
                />
              </div>
              <select
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              >
                <option value="Tümü">Tüm Kategoriler</option>
                {ARCHIVE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as 'desc' | 'asc')}
                className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              >
                <option value="desc">En Yeni Tarih</option>
                <option value="asc">En Eski Tarih</option>
              </select>
            </div>

            {filteredDocs.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#B8BDC7]">
                Kriterlere uygun arşiv belgesi bulunamadı.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredDocs.map((docItem) => (
                  <div
                    key={docItem.id}
                    className={`border rounded-xl p-5 space-y-2 ${
                      docItem.is_archived
                        ? 'border-rose-400/45 bg-[#1A0B12]'
                        : 'border-[#C4C9D4]/25 bg-[#0E0C12]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8BDC7]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {docItem.is_archived ? (
                          <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded bg-rose-950/70 border border-rose-400/50 text-rose-200">
                            SİLİNDİ · ARŞİVDE KORUNUYOR
                          </span>
                        ) : null}
                        <span className="text-[#E5E7EB] font-medium">{docItem.category}</span> ·{' '}
                        <span className="font-mono tabular-nums">{docItem.doc_date}</span> ·{' '}
                        <span>{docItem.uploader_name}</span>
                        {docItem.council_name && <span> · {docItem.council_name}</span>}
                        {docItem.unit_name && <span> / {docItem.unit_name}</span>}
                      </div>
                      {!docItem.is_archived &&
                        (currentUser.scope === 'top_executive' ||
                          docItem.uploader_uid === currentUser.uid) && (
                          <button
                            type="button"
                            onClick={() => {
                              setMarkingDeleteId(markingDeleteId === docItem.id ? null : docItem.id);
                              setDeleteReason('');
                            }}
                            className="inline-flex items-center gap-1 text-[#B8BDC7] hover:text-rose-300 cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>Silindi İşaretle</span>
                          </button>
                        )}
                    </div>

                    {markingDeleteId === docItem.id && (
                      <div className="p-3 rounded-lg border border-rose-400/35 bg-[#070609] space-y-2">
                        <p className="text-[11px] text-[#E5E7EB]">
                          Bu kayıt hiçbir zaman kalıcı silinmez; arşivde &quot;Silindi&quot; etiketiyle
                          kalmaya devam eder ve Sistem Hareketleri bölümüne işlenir.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <input
                            type="text"
                            value={deleteReason}
                            onChange={(e) => setDeleteReason(e.target.value)}
                            placeholder="Sebep / hata açıklaması (opsiyonel)"
                            className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              await softDeleteArchiveDocument(currentUser, docItem, deleteReason);
                              setMarkingDeleteId(null);
                              setDeleteReason('');
                              await loadData();
                              onDataChanged();
                            }}
                            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-rose-900/80 hover:bg-rose-800 text-white border border-rose-400/40 cursor-pointer"
                          >
                            Silindi İşaretle
                          </button>
                          <button
                            type="button"
                            onClick={() => setMarkingDeleteId(null)}
                            className="px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 text-[#D1D5DB] cursor-pointer"
                          >
                            Vazgeç
                          </button>
                        </div>
                      </div>
                    )}

                    {docItem.is_archived ? (
                      <div className="p-2.5 rounded-lg border border-rose-400/35 bg-rose-950/25 text-[11px] text-rose-200">
                        Bu kayıt{' '}
                        <span className="font-semibold">{docItem.archived_by_name || 'Yetkili'}</span>{' '}
                        tarafından{' '}
                        <span className="font-mono">{docItem.archived_at || '-'}</span> tarihinde
                        silindi olarak işaretlendi.
                        {docItem.archive_reason ? ` Sebep: ${docItem.archive_reason}` : ''}
                      </div>
                    ) : null}

                    <h4 className="font-serif text-lg font-semibold text-white">
                      {docItem.title}
                    </h4>
                    {docItem.description && (
                      <p className="text-xs text-[#D1D5DB]">{docItem.description}</p>
                    )}
                    <AttachmentList attachments={docItem.attachments} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
