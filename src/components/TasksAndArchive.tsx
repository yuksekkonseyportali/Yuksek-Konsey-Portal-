import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, CheckSquare, FolderArchive, Search } from 'lucide-react';
import {
  createArchiveDocument,
  createTask,
  listArchiveDocuments,
  listTasks,
  softDeleteArchiveDocument,
  updateTaskStatus,
} from '../lib/portalStore';
import type {
  ArchiveDocument,
  Council,
  DirectoryUser,
  FileAttachment,
  PortalUser,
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

export const TasksAndArchive: React.FC<TasksAndArchiveProps> = ({
  mode,
  councils,
  units,
  directory,
  currentUser,
  onDataChanged,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [documents, setDocuments] = useState<ArchiveDocument[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Task form
  const canCreateTask =
    currentUser.scope === 'top_executive' || currentUser.scope === 'council_chair';
  const assignableUsers = useMemo(() => {
    if (currentUser.scope === 'top_executive') return directory;
    return directory.filter((u) => u.council_id === currentUser.council_id);
  }, [directory, currentUser]);

  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [assigneeUid, setAssigneeUid] = useState<string>(assignableUsers[0]?.uid || '');
  const [taskStart, setTaskStart] = useState(todayStr);
  const [taskDue, setTaskDue] = useState(todayStr);
  const [taskAttachments, setTaskAttachments] = useState<FileAttachment[]>([]);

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

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const targetAssignee = assignableUsers.find((u) => u.uid === assigneeUid);
    if (!targetAssignee) {
      setFeedback({ type: 'err', text: 'Lütfen görevlendirilecek yetkiliyi seçin.' });
      return;
    }
    try {
      await createTask(currentUser, councils, units, targetAssignee, {
        title: taskTitle,
        description: taskDesc,
        start_date: taskStart,
        due_date: taskDue,
        attachment_ids: taskAttachments.map((a) => a.id),
      });
      setTaskTitle('');
      setTaskDesc('');
      setTaskAttachments([]);
      await loadData();
      onDataChanged();
      setFeedback({ type: 'ok', text: 'Görev oluşturuldu ve ilgili yetkiliye bildirim gönderildi.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Görev eklenemedi.' });
    }
  };

  const handleUpdateTaskStatus = async (taskId: string, status: TaskRecord['status']) => {
    await updateTaskStatus(currentUser, taskId, status);
    await loadData();
    onDataChanged();
  };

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
      <div className="border-b border-[#261F27] pb-4">
        <div className="flex items-center gap-2 text-xs text-[#C8A45D] mb-1">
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
        <h2 className="font-serif text-3xl font-semibold text-[#F8F3EA]">
          {mode === 'tasks' ? 'Görev ve Faaliyet Takip Sistemi' : 'Dijital Arşiv ve Belge Yönetimi'}
        </h2>
      </div>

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

      {mode === 'tasks' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {canCreateTask && (
            <form
              onSubmit={handleCreateTask}
              className="lg:col-span-5 border border-[#2A2229] bg-[#110F14] rounded-xl p-5 space-y-3.5"
            >
              <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">Yeni Görev Oluştur</h3>
              <input
                type="text"
                required
                placeholder="Görev başlığı"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
              />
              <div>
                <label className="block text-xs text-[#BFB5AC] mb-1">Görevlendirilen Kişi</label>
                <select
                  value={assigneeUid}
                  onChange={(e) => setAssigneeUid(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                >
                  {assignableUsers.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.full_name} — {u.custom_title || u.role_title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#BFB5AC] mb-1">Başlangıç Tarihi</label>
                  <input
                    type="date"
                    value={taskStart}
                    onChange={(e) => setTaskStart(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#BFB5AC] mb-1">Son Teslim Tarihi</label>
                  <input
                    type="date"
                    value={taskDue}
                    onChange={(e) => setTaskDue(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                  />
                </div>
              </div>
              <textarea
                rows={3}
                placeholder="Görev açıklaması..."
                value={taskDesc}
                onChange={(e) => setTaskDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
              />
              <AttachmentUploader
                attachments={taskAttachments}
                onChange={setTaskAttachments}
                currentUser={currentUser}
                category="gorev"
                visibility="council"
                councilId={currentUser.council_id || null}
                unitId={currentUser.unit_id || null}
              />
              <button
                type="submit"
                className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#7C1D30] text-[#F8F3EA] border border-[#C8A45D]/40 cursor-pointer"
              >
                Görevi Ata
              </button>
            </form>
          )}

          <div className={`${canCreateTask ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3`}>
            <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
              Görev Listesi ({tasks.length})
            </h3>
            {tasks.length === 0 ? (
              <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-8 text-center text-sm text-[#8E847C]">
                Atanmış görev bulunmamaktadır.
              </div>
            ) : (
              tasks.map((t) => (
                <div
                  key={t.id}
                  className="border border-[#261F27] bg-[#110F14] rounded-xl p-5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A89F97]">
                    <div>
                      <span className="text-[#E2C483]">Görevli: {t.assignee_name}</span> ·{' '}
                      <span>Atayan: {t.created_by_name}</span> ·{' '}
                      <span className="font-mono tabular-nums">
                        {t.start_date} → {t.due_date}
                      </span>
                    </div>
                    <select
                      value={t.status}
                      onChange={(e) =>
                        handleUpdateTaskStatus(t.id, e.target.value as TaskRecord['status'])
                      }
                      className="px-2.5 py-1 text-xs rounded-md border border-[#342931] bg-[#09080A] text-[#F3EFE8]"
                    >
                      {TASK_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <h4 className="font-serif text-lg font-semibold text-[#F8F3EA]">{t.title}</h4>
                  {t.description && <p className="text-xs text-[#D8CFC4]">{t.description}</p>}
                  <AttachmentList attachments={t.attachments} />
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCreateArchiveDoc}
            className="lg:col-span-4 border border-[#2A2229] bg-[#110F14] rounded-xl p-5 space-y-3.5"
          >
            <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">Arşive Belge Ekle</h3>
            <input
              type="text"
              required
              placeholder="Belge başlığı"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
            />
            <select
              value={docCategory}
              onChange={(e) => setDocCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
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
                className="px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
              />
              <select
                value={docVisibility}
                onChange={(e) =>
                  setDocVisibility(e.target.value as 'all' | 'council' | 'unit' | 'executive')
                }
                className="px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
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
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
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
              className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#7C1D30] text-[#F8F3EA] border border-[#C8A45D]/40 cursor-pointer"
            >
              Arşive Kaydet
            </button>
          </form>

          <div className="lg:col-span-8 space-y-4">
            {/* Search & Filters */}
            <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-4 flex flex-wrap gap-3 items-center">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-[#8E847C] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Arşivde başlık, açıklama veya yükleyen ara..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
                />
              </div>
              <select
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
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
                className="px-3 py-2 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
              >
                <option value="desc">En Yeni Tarih</option>
                <option value="asc">En Eski Tarih</option>
              </select>
            </div>

            {filteredDocs.length === 0 ? (
              <div className="border border-[#261F27] bg-[#110F14] rounded-xl p-8 text-center text-sm text-[#8E847C]">
                Kriterlere uygun arşiv belgesi bulunamadı.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredDocs.map((docItem) => (
                  <div
                    key={docItem.id}
                    className={`border rounded-xl p-5 space-y-2 ${
                      docItem.is_archived
                        ? 'border-rose-500/40 bg-rose-950/15'
                        : 'border-[#261F27] bg-[#110F14]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A89F97]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {docItem.is_archived ? (
                          <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded bg-rose-950/60 border border-rose-500/40 text-rose-200">
                            SİLİNDİ · ARŞİVDE KORUNUYOR
                          </span>
                        ) : null}
                        <span className="text-[#C8A45D]">{docItem.category}</span> ·{' '}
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
                            className="inline-flex items-center gap-1 text-[#A89F97] hover:text-rose-300 cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>Silindi İşaretle</span>
                          </button>
                        )}
                    </div>

                    {markingDeleteId === docItem.id && (
                      <div className="p-3 rounded-lg border border-rose-500/30 bg-[#0B090D] space-y-2">
                        <p className="text-[11px] text-[#E8DFD3]">
                          Bu kayıt hiçbir zaman kalıcı silinmez; arşivde &quot;Silindi&quot; etiketiyle
                          kalmaya devam eder ve Sistem Hareketleri bölümüne işlenir.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <input
                            type="text"
                            value={deleteReason}
                            onChange={(e) => setDeleteReason(e.target.value)}
                            placeholder="Sebep / hata açıklaması (opsiyonel)"
                            className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-[#2A2229] bg-[#09080A] text-[#F3EFE8]"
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
                            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-rose-900/70 hover:bg-rose-800 text-rose-100 border border-rose-500/40 cursor-pointer"
                          >
                            Silindi İşaretle
                          </button>
                          <button
                            type="button"
                            onClick={() => setMarkingDeleteId(null)}
                            className="px-3 py-1.5 text-xs rounded-lg border border-[#342931] text-[#A89F97] cursor-pointer"
                          >
                            Vazgeç
                          </button>
                        </div>
                      </div>
                    )}

                    {docItem.is_archived ? (
                      <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-950/20 text-[11px] text-rose-200">
                        Bu kayıt{' '}
                        <span className="font-semibold">{docItem.archived_by_name || 'Yetkili'}</span>{' '}
                        tarafından{' '}
                        <span className="font-mono">{docItem.archived_at || '-'}</span> tarihinde
                        silindi olarak işaretlendi.
                        {docItem.archive_reason ? ` Sebep: ${docItem.archive_reason}` : ''}
                      </div>
                    ) : null}

                    <h4 className="font-serif text-lg font-semibold text-[#F8F3EA]">
                      {docItem.title}
                    </h4>
                    {docItem.description && (
                      <p className="text-xs text-[#BFB5AC]">{docItem.description}</p>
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
