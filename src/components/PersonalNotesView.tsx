import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Crown,
  Lock,
  Mic,
  Plus,
  Save,
  Search,
  Square,
  UserCheck,
} from 'lucide-react';
import type { DirectoryUser, FileAttachment, PersonalNote, PortalUser } from '../types/portal';
import {
  createPersonalNote,
  getScopeRank,
  isQueenUser,
  listAllPersonalNotesForQueen,
  listMyPersonalNotes,
  softArchivePersonalNote,
  updatePersonalNote,
  uploadFilesToFirestore,
} from '../lib/portalStore';
import { AttachmentList, AttachmentUploader } from './AttachmentField';

interface PersonalNotesViewProps {
  currentUser: PortalUser;
  directory: DirectoryUser[];
  initialInspectUid?: string;
}

const SCOPE_GROUP_LABEL: Record<string, string> = {
  top_executive: 'En Üst Yönetim',
  high_council: 'Yüksek Konsey',
  council_chair: 'Kurul Başkanları',
  unit_head: 'Birim Başkanları',
  unit_member: 'Birim Üyeleri',
  custom: 'Özel Yetkililer',
};

const SCOPE_ORDER = [
  'top_executive',
  'high_council',
  'council_chair',
  'unit_head',
  'unit_member',
  'custom',
];

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const PersonalNotesView: React.FC<PersonalNotesViewProps> = ({
  currentUser,
  directory,
  initialInspectUid,
}) => {
  const isQueen = isQueenUser(currentUser);
  const [activeTab, setActiveTab] = useState<'my' | 'control'>(
    isQueen && initialInspectUid ? 'control' : 'my'
  );

  // My notes state
  const [myNotes, setMyNotes] = useState<PersonalNote[]>([]);
  const [loadingMy, setLoadingMy] = useState(true);
  const [selectedNoteId, setSelectedNoteId] = useState<string>('');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftAttachments, setDraftAttachments] = useState<FileAttachment[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [pendingNoteSwitch, setPendingNoteSwitch] = useState<PersonalNote | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Queen control panel state
  const [allNotes, setAllNotes] = useState<PersonalNote[]>([]);
  const [loadingAll, setLoadingAll] = useState(false);
  const [controlSearch, setControlSearch] = useState('');
  const [selectedOwnerUid, setSelectedOwnerUid] = useState<string>(initialInspectUid || '');

  useEffect(() => {
    if (isQueen && initialInspectUid) {
      setActiveTab('control');
      setSelectedOwnerUid(initialInspectUid);
    }
  }, [isQueen, initialInspectUid]);

  const stopStream = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore cleanup error
        }
      }
      stopStream();
    };
  }, []);

  const syncEditorFromNote = (note: PersonalNote | undefined) => {
    if (!note) {
      setDraftTitle('');
      setDraftBody('');
      setDraftAttachments([]);
      setDirty(false);
      return;
    }
    setDraftTitle(note.title);
    setDraftBody(note.body_text);
    setDraftAttachments(note.attachments || []);
    setDirty(false);
  };

  const loadMyNotes = async (preferId?: string) => {
    setLoadingMy(true);
    setError('');
    try {
      const list = await listMyPersonalNotes(currentUser);
      setMyNotes(list);
      const nextNote =
        list.find((n) => n.id === (preferId || selectedNoteId)) || list[list.length - 1];
      setSelectedNoteId(nextNote?.id || '');
      syncEditorFromNote(nextNote);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Notlarınız yüklenemedi.');
    } finally {
      setLoadingMy(false);
    }
  };

  const loadAllNotes = async () => {
    if (!isQueen) return;
    setLoadingAll(true);
    setError('');
    try {
      const list = await listAllPersonalNotesForQueen(currentUser);
      setAllNotes(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yetkili notları yüklenemedi.');
    } finally {
      setLoadingAll(false);
    }
  };

  useEffect(() => {
    loadMyNotes();
  }, [currentUser.uid]);

  useEffect(() => {
    if (isQueen && activeTab === 'control') {
      loadAllNotes();
    }
  }, [isQueen, activeTab]);

  const activeNote = useMemo(
    () => myNotes.find((n) => n.id === selectedNoteId),
    [myNotes, selectedNoteId]
  );

  const handleSelectNote = (note: PersonalNote) => {
    if (note.id === selectedNoteId) return;
    if (dirty) {
      setPendingNoteSwitch(note);
      return;
    }
    setPendingNoteSwitch(null);
    setSelectedNoteId(note.id);
    syncEditorFromNote(note);
    setNotice('');
  };

  const confirmNoteSwitch = () => {
    if (!pendingNoteSwitch) return;
    const target = pendingNoteSwitch;
    setPendingNoteSwitch(null);
    setSelectedNoteId(target.id);
    syncEditorFromNote(target);
    setNotice('');
  };

  const handleAddPage = async () => {
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const nextPageNo =
        myNotes.reduce((max, n) => Math.max(max, Number(n.page_number || 0)), 0) + 1;
      const created = await createPersonalNote(currentUser, {
        page_number: nextPageNo,
        title: `Sayfa ${nextPageNo}`,
        body_text: '',
        attachment_ids: [],
      });
      const updated = [...myNotes, created].sort((a, b) => a.page_number - b.page_number);
      setMyNotes(updated);
      setSelectedNoteId(created.id);
      syncEditorFromNote(created);
      setNotice(`Yeni not sayfası oluşturuldu: Sayfa ${nextPageNo}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yeni sayfa oluşturulamadı.');
    } finally {
      setCreating(false);
    }
  };

  const handleSave = async () => {
    if (!activeNote) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const attachmentIds = draftAttachments.map((a) => a.id);
      await updatePersonalNote(currentUser, activeNote, {
        title: draftTitle,
        body_text: draftBody,
        attachment_ids: attachmentIds,
      });
      const nowIso = new Date().toISOString();
      setMyNotes((prev) =>
        prev.map((n) =>
          n.id === activeNote.id
            ? {
                ...n,
                title: draftTitle.trim() || `Sayfa ${n.page_number}`,
                body_text: draftBody,
                attachment_ids: attachmentIds,
                attachments: draftAttachments,
                updated_at: nowIso,
              }
            : n
        )
      );
      setDirty(false);
      setNotice('Not sayfası güvenle kaydedildi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Not sayfası kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleArchivePage = async () => {
    if (!activeNote) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await softArchivePersonalNote(currentUser, activeNote);
      const remaining = myNotes.filter((n) => n.id !== activeNote.id);
      setMyNotes(remaining);
      const next = remaining[remaining.length - 1];
      setSelectedNoteId(next?.id || '');
      syncEditorFromNote(next);
      setNotice(`"${activeNote.title}" sayfası arşive kaldırıldı.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sayfa arşivlenemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleStartRecording = async () => {
    if (!activeNote) {
      setError('Ses kaydı eklemek için önce "+" ile bir not sayfası oluşturun.');
      return;
    }
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Tarayıcınız doğrudan ses kaydını desteklemiyor. Ses dosyasını "Dosya / PDF Seç" ile yükleyebilirsiniz.');
      return;
    }
    setError('');
    setNotice('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recordChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stopStream();
        setRecording(false);
        const rawType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(recordChunksRef.current, { type: rawType });
        if (blob.size === 0) return;
        const ext = rawType.includes('mp4') ? 'm4a' : rawType.includes('ogg') ? 'ogg' : 'webm';
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const audioFile = new File([blob], `ses-kaydi-${stamp}.${ext}`, { type: rawType });

        setUploadingAudio(true);
        try {
          const uploaded = await uploadFilesToFirestore(
            [audioFile],
            {
              category: 'kisisel_not_ses',
              visibility: 'private_note',
              council_id: currentUser.council_id || '',
              unit_id: currentUser.unit_id || '',
            },
            currentUser
          );
          const nextAtts = [...draftAttachments, ...uploaded];
          setDraftAttachments(nextAtts);
          await updatePersonalNote(currentUser, activeNote, {
            title: draftTitle,
            body_text: draftBody,
            attachment_ids: nextAtts.map((a) => a.id),
          });
          setMyNotes((prev) =>
            prev.map((n) =>
              n.id === activeNote.id
                ? {
                    ...n,
                    attachment_ids: nextAtts.map((a) => a.id),
                    attachments: nextAtts,
                    updated_at: new Date().toISOString(),
                  }
                : n
            )
          );
          setDirty(false);
          setNotice('Ses kaydı nota eklendi ve kaydedildi.');
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Ses kaydı yüklenemedi.');
        } finally {
          setUploadingAudio(false);
          setRecordSeconds(0);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      stopStream();
      setRecording(false);
      setError('Mikrofon izni alınamadı. Tarayıcı ayarlarından mikrofon erişimine izin verin.');
    }
  };

  const handleStopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  // Queen Control Panel groupings (top-to-bottom by scope rank)
  const officialDirectory = useMemo(() => {
    const q = controlSearch.trim().toLowerCase();
    const map = new Map<
      string,
      {
        uid: string;
        full_name: string;
        title: string;
        scope: string;
        noteCount: number;
      }
    >();

    for (const d of directory) {
      if (d.is_archived === 1) continue;
      map.set(d.uid, {
        uid: d.uid,
        full_name: d.full_name,
        title: d.custom_title || d.role_title || '',
        scope: d.scope,
        noteCount: 0,
      });
    }

    for (const n of allNotes) {
      const existing = map.get(n.owner_uid);
      if (existing) {
        existing.noteCount += 1;
      } else {
        map.set(n.owner_uid, {
          uid: n.owner_uid,
          full_name: n.owner_name,
          title: n.owner_title,
          scope: n.owner_scope || 'unit_member',
          noteCount: 1,
        });
      }
    }

    const list = Array.from(map.values())
      .filter((o) =>
        q
          ? o.full_name.toLowerCase().includes(q) || o.title.toLowerCase().includes(q)
          : true
      )
      .sort(
        (a, b) =>
          getScopeRank(b.scope) - getScopeRank(a.scope) ||
          b.noteCount - a.noteCount ||
          a.full_name.localeCompare(b.full_name, 'tr')
      );

    return list;
  }, [directory, allNotes, controlSearch]);

  const groupedOfficials = useMemo(() => {
    const groups: Array<{ scope: string; label: string; items: typeof officialDirectory }> = [];
    for (const scope of SCOPE_ORDER) {
      const items = officialDirectory.filter((o) => o.scope === scope);
      if (items.length > 0) {
        groups.push({
          scope,
          label: SCOPE_GROUP_LABEL[scope] || scope,
          items,
        });
      }
    }
    return groups;
  }, [officialDirectory]);

  const selectedOfficialNotes = useMemo(() => {
    if (!selectedOwnerUid) return [];
    return allNotes
      .filter((n) => n.owner_uid === selectedOwnerUid)
      .sort((a, b) => a.page_number - b.page_number || a.created_at.localeCompare(b.created_at));
  }, [allNotes, selectedOwnerUid]);

  const selectedOfficialInfo = useMemo(
    () => officialDirectory.find((o) => o.uid === selectedOwnerUid),
    [officialDirectory, selectedOwnerUid]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-[#C4C9D4]/30 bg-[#0E0C12] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#E5E7EB]">
            <Lock className="h-3.5 w-3.5 text-[#EAECEF]" />
            Özel Yetkili Not Paneli
          </div>
          <h2 className="mt-1 font-serif text-2xl font-bold text-white">
            {activeTab === 'control' && isQueen ? 'Notlar Kontrolü' : 'Notlarım'}
          </h2>
          <p className="mt-1 text-xs text-[#B8BDC7]">
            {isQueen
              ? 'Kendi çok sayfalı notlarınızı oluşturabilir ve "Notlar Kontrolü" sekmesinden tüm yetkililerin notlarını en üstten en aşağıya inceleyebilirsiniz.'
              : 'Bu alandaki sayfalar yalnızca size özeldir. Yazı, fotoğraf, belge ve doğrudan ses kaydı ekleyebilirsiniz.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('my')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              activeTab === 'my'
                ? 'border-white bg-[#EAECEF] text-[#09080C]'
                : 'border-[#C4C9D4]/30 bg-[#070609] text-[#D1D5DB] hover:text-white'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Notlarım ({myNotes.length})
          </button>

          {isQueen && (
            <button
              type="button"
              onClick={() => setActiveTab('control')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                activeTab === 'control'
                  ? 'border-white bg-[#EAECEF] text-[#09080C]'
                  : 'border-[#C4C9D4]/30 bg-[#070609] text-[#D1D5DB] hover:text-white'
              }`}
            >
              <Crown className="h-3.5 w-3.5" />
              Notlar Kontrolü
            </button>
          )}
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
      {pendingNoteSwitch && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/40 bg-amber-950/40 px-4 py-3 text-xs text-amber-100">
          <span>
            Kaydedilmemiş değişiklikler var. &ldquo;{pendingNoteSwitch.title}&rdquo; sayfasına geçilirse kaydedilmemiş değişiklikler kaybolur.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingNoteSwitch(null)}
              className="rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] px-3 py-1 text-xs text-[#E5E7EB] hover:border-white cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="button"
              onClick={confirmNoteSwitch}
              className="rounded-lg bg-amber-400 px-3 py-1 text-xs font-semibold text-[#09080C] hover:bg-amber-300 cursor-pointer"
            >
              Yine de Geç
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: PERSONAL MULTI-PAGE NOTES */}
      {activeTab === 'my' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Pages Strip / Sidebar */}
          <div className="rounded-2xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-4 lg:col-span-4 xl:col-span-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#D1D5DB]">
                Sayfalarım
              </span>
              <button
                type="button"
                onClick={handleAddPage}
                disabled={creating}
                className="inline-flex items-center gap-1 rounded-lg border border-white bg-[#EAECEF] px-3 py-1.5 text-xs font-semibold text-[#09080C] hover:bg-white disabled:opacity-50 cursor-pointer"
                title="Yeni sayfa ekle"
              >
                <Plus className="h-3.5 w-3.5" />
                {creating ? 'Açılıyor...' : 'Yeni Sayfa'}
              </button>
            </div>

            {loadingMy ? (
              <p className="py-6 text-center text-xs text-[#9CA3AF]">Sayfalar yükleniyor...</p>
            ) : myNotes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#C4C9D4]/30 bg-[#070609] p-5 text-center space-y-3">
                <p className="text-xs text-[#B8BDC7]">
                  Henüz bir not sayfanız yok. İstediğiniz kadar sayfa açarak yazı, fotoğraf, belge ve ses kaydı tutabilirsiniz.
                </p>
                <button
                  type="button"
                  onClick={handleAddPage}
                  disabled={creating}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#EAECEF] px-3.5 py-2 text-xs font-semibold text-[#09080C] hover:bg-white cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  İlk Sayfayı Aç
                </button>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[60vh] overflow-y-auto pr-1">
                {myNotes.map((note) => {
                  const isActive = note.id === selectedNoteId;
                  return (
                    <button
                      key={note.id}
                      type="button"
                      onClick={() => handleSelectNote(note)}
                      className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'border-white bg-[#1B1624] text-white'
                          : 'border-[#C4C9D4]/20 bg-[#070609] text-[#D1D5DB] hover:border-white/40 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">{note.title}</span>
                        <span className="text-[10px] font-mono tabular-nums text-[#9CA3AF] shrink-0">
                          S.{note.page_number}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-[#9CA3AF]">
                        <span className="truncate">
                          {note.body_text
                            ? note.body_text.slice(0, 40)
                            : note.attachments.length > 0
                              ? `${note.attachments.length} ek / medya`
                              : 'Boş sayfa'}
                        </span>
                      </div>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={handleAddPage}
                  disabled={creating}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#C4C9D4]/35 bg-[#070609] px-3 py-2 text-xs font-medium text-[#D1D5DB] hover:border-white hover:text-white cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Bir Sayfa Daha Ekle
                </button>
              </div>
            )}
          </div>

          {/* Active Page Editor */}
          <div className="rounded-2xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-5 lg:col-span-8 xl:col-span-9">
            {!activeNote ? (
              <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 text-center">
                <BookOpen className="h-8 w-8 text-[#9CA3AF]" />
                <p className="text-sm text-[#D1D5DB]">
                  Soldaki &ldquo;+ Yeni Sayfa&rdquo; butonuna basarak not eklemeye başlayın.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#C4C9D4]/20 pb-3">
                  <div className="flex items-center gap-2 text-xs text-[#9CA3AF] font-mono tabular-nums">
                    <span>Sayfa {activeNote.page_number}</span>
                    <span>·</span>
                    <span>Son güncelleme: {(activeNote.updated_at || '').slice(0, 16).replace('T', ' ')}</span>
                    {dirty && <span className="text-amber-300 font-sans">· Kaydedilmemiş değişiklik</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleArchivePage}
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/35 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/45 disabled:opacity-50 cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      Sayfayı Arşivle
                    </button>
                    <button
                      type="button"
                      onClick={handleSave}
                      disabled={saving || uploadingAudio}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white bg-[#EAECEF] px-4 py-1.5 text-xs font-semibold text-[#09080C] hover:bg-white disabled:opacity-50 cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {saving ? 'Kaydediliyor...' : 'Kaydet'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">
                    Sayfa Başlığı
                  </label>
                  <input
                    type="text"
                    value={draftTitle}
                    onChange={(e) => {
                      setDraftTitle(e.target.value);
                      setDirty(true);
                    }}
                    placeholder={`Sayfa ${activeNote.page_number}`}
                    className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2 text-sm font-semibold text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[#D1D5DB]">
                    Not İçeriği
                  </label>
                  <textarea
                    rows={10}
                    value={draftBody}
                    onChange={(e) => {
                      setDraftBody(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="Notlarınızı doğrudan buraya yazın..."
                    className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-2.5 text-sm leading-relaxed text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
                  />
                </div>

                {/* Live Voice Recorder */}
                <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#070609] p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Mic className="h-4 w-4 text-[#EAECEF]" />
                      <span>Doğrudan Ses Kaydı</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#9CA3AF]">
                      {recording
                        ? `Kayıt sürüyor... ${formatDuration(recordSeconds)}`
                        : uploadingAudio
                          ? 'Ses kaydı nota yükleniyor...'
                          : 'Mikrofondan doğrudan ses kaydedin ve bu sayfaya ekleyin.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!recording ? (
                      <button
                        type="button"
                        onClick={handleStartRecording}
                        disabled={uploadingAudio}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/40 bg-[#17131E] px-3.5 py-2 text-xs font-semibold text-white hover:border-white disabled:opacity-50 cursor-pointer"
                      >
                        <Mic className="h-3.5 w-3.5" />
                        Ses Kaydetmeye Başla
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStopRecording}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400 bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-600 cursor-pointer"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                        Kaydı Durdur & Ekle ({formatDuration(recordSeconds)})
                      </button>
                    )}
                  </div>
                </div>

                {/* Photos, Audio Files & Documents */}
                <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0B090E] p-3.5">
                  <AttachmentUploader
                    attachments={draftAttachments}
                    onChange={(next) => {
                      setDraftAttachments(next);
                      setDirty(true);
                    }}
                    currentUser={currentUser}
                    category="kisisel_not"
                    visibility="private_note"
                    councilId={currentUser.council_id || ''}
                    unitId={currentUser.unit_id || ''}
                    label="Fotoğraf, Belge veya Ses Dosyası Ekle (Yalnızca size ve Cadıların Kraliçesi'ne görünür)"
                    accept="image/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: QUEEN-ONLY CONTROL PANEL */}
      {isQueen && activeTab === 'control' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Officials list top-to-bottom */}
          <div className="rounded-2xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-4 lg:col-span-4 space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="text"
                value={controlSearch}
                onChange={(e) => setControlSearch(e.target.value)}
                placeholder="Yetkili ara..."
                className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] py-2 pl-8 pr-3 text-xs text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
              />
            </div>

            {loadingAll ? (
              <p className="py-6 text-center text-xs text-[#9CA3AF]">Yetkili notları taranıyor...</p>
            ) : (
              <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-1">
                {groupedOfficials.map((group) => (
                  <div key={group.scope} className="space-y-1.5">
                    <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                      {group.label}
                    </div>
                    {group.items.map((o) => {
                      const active = selectedOwnerUid === o.uid;
                      return (
                        <button
                          key={o.uid}
                          type="button"
                          onClick={() => setSelectedOwnerUid(o.uid)}
                          className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-white bg-[#1B1624] text-white'
                              : 'border-[#C4C9D4]/20 bg-[#070609] text-[#E5E7EB] hover:border-white/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold truncate">{o.full_name}</span>
                            <span className="text-[11px] font-mono tabular-nums text-[#D1D5DB] shrink-0">
                              {o.noteCount} sayfa
                            </span>
                          </div>
                          {o.title && (
                            <div className="mt-0.5 text-[11px] text-[#9CA3AF] truncate">
                              {o.title}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Selected official's note pages (read-only) */}
          <div className="rounded-2xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-5 lg:col-span-8">
            {!selectedOwnerUid ? (
              <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 text-center">
                <UserCheck className="h-8 w-8 text-[#9CA3AF]" />
                <p className="text-sm text-[#D1D5DB]">
                  Notlarını görüntülemek istediğiniz yetkiliyi sol listeden seçin.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="border-b border-[#C4C9D4]/20 pb-3">
                  <h3 className="font-serif text-xl font-bold text-white">
                    {selectedOfficialInfo?.full_name || 'Yetkili'}
                  </h3>
                  <p className="text-xs text-[#B8BDC7]">
                    {selectedOfficialInfo?.title || ''} · {selectedOfficialNotes.length} aktif not sayfası
                  </p>
                </div>

                {selectedOfficialNotes.length === 0 ? (
                  <p className="py-10 text-center text-xs text-[#9CA3AF]">
                    Bu yetkilinin henüz oluşturduğu bir not sayfası bulunmuyor.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {selectedOfficialNotes.map((note) => (
                      <div
                        key={note.id}
                        className="rounded-xl border border-[#C4C9D4]/25 bg-[#070609] p-4 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C4C9D4]/15 pb-2">
                          <h4 className="text-sm font-semibold text-white">
                            Sayfa {note.page_number} — {note.title}
                          </h4>
                          <span className="text-[11px] font-mono tabular-nums text-[#9CA3AF]">
                            {(note.updated_at || note.created_at).slice(0, 16).replace('T', ' ')}
                          </span>
                        </div>
                        {note.body_text ? (
                          <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#E5E7EB]">
                            {note.body_text}
                          </p>
                        ) : (
                          <p className="text-xs italic text-[#9CA3AF]">Yazılı içerik eklenmemiş.</p>
                        )}
                        <AttachmentList attachments={note.attachments} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
