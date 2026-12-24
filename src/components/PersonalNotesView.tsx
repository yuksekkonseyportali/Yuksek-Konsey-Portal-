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
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { DirectoryUser, FileAttachment, PersonalNote, PortalUser } from '../types/portal';
import {
  createPersonalNote,
  getScopeRank,
  isQueenUser,
  listAllPersonalNotesForQueen,
  listMyPersonalNotes,
  listSharedWithMePersonalNotes,
  softArchivePersonalNote,
  updatePersonalNote,
  updatePersonalNoteCollaborators,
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

  // My notes & shared-with-me notes state
  const [myNotes, setMyNotes] = useState<PersonalNote[]>([]);
  const [sharedNotes, setSharedNotes] = useState<PersonalNote[]>([]);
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

  // Invite Collaborators modal state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteSearch, setInviteSearch] = useState('');
  const [inviteDraftUids, setInviteDraftUids] = useState<string[]>([]);
  const [savingInvites, setSavingInvites] = useState(false);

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

  const loadNotes = async (preferId?: string) => {
    setLoadingMy(true);
    setError('');
    try {
      const [ownList, sharedList] = await Promise.all([
        listMyPersonalNotes(currentUser),
        listSharedWithMePersonalNotes(currentUser),
      ]);
      setMyNotes(ownList);
      setSharedNotes(sharedList);
      const combined = [...ownList, ...sharedList];
      const nextNote =
        combined.find((n) => n.id === (preferId || selectedNoteId)) ||
        ownList[ownList.length - 1] ||
        sharedList[0];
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
    void loadNotes();
  }, [currentUser.uid]);

  useEffect(() => {
    if (isQueen && activeTab === 'control') {
      void loadAllNotes();
    }
  }, [isQueen, activeTab]);

  const activeNote = useMemo(
    () => myNotes.find((n) => n.id === selectedNoteId) || sharedNotes.find((n) => n.id === selectedNoteId),
    [myNotes, sharedNotes, selectedNoteId]
  );

  const isActiveOwner = Boolean(activeNote && activeNote.owner_uid === currentUser.uid);

  const wordCount = useMemo(() => {
    const trimmed = draftBody.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [draftBody]);

  const patchLocalNote = (noteId: string, updater: (n: PersonalNote) => PersonalNote) => {
    setMyNotes((prev) => prev.map((n) => (n.id === noteId ? updater(n) : n)));
    setSharedNotes((prev) => prev.map((n) => (n.id === noteId ? updater(n) : n)));
  };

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
      const { body_file_id } = await updatePersonalNote(currentUser, activeNote, {
        title: draftTitle,
        body_text: draftBody,
        attachment_ids: attachmentIds,
      });
      const nowIso = new Date().toISOString();
      const editorName = currentUser.full_name || currentUser.username || 'Yetkili';
      patchLocalNote(activeNote.id, (n) => ({
        ...n,
        title: draftTitle.trim() || `Sayfa ${n.page_number}`,
        body_text: draftBody,
        body_file_id,
        attachment_ids: attachmentIds,
        attachments: draftAttachments,
        last_edited_by_name: editorName,
        updated_at: nowIso,
      }));
      setDirty(false);
      setNotice(
        body_file_id
          ? 'Uzun not içeriği parçalanarak eksiksiz kaydedildi.'
          : 'Not sayfası güvenle kaydedildi.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Not sayfası kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleArchivePage = async () => {
    if (!activeNote || !isActiveOwner) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await softArchivePersonalNote(currentUser, activeNote);
      const remaining = myNotes.filter((n) => n.id !== activeNote.id);
      setMyNotes(remaining);
      const next = remaining[remaining.length - 1] || sharedNotes[0];
      setSelectedNoteId(next?.id || '');
      syncEditorFromNote(next);
      setNotice(`"${activeNote.title}" sayfası arşive kaldırıldı.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sayfa arşivlenemedi.');
    } finally {
      setSaving(false);
    }
  };

  const openInviteModal = () => {
    if (!activeNote || !isActiveOwner) return;
    setInviteDraftUids([...(activeNote.shared_with_uids || [])]);
    setInviteSearch('');
    setInviteOpen(true);
  };

  const toggleInviteUid = (uid: string) => {
    setInviteDraftUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSaveInvites = async () => {
    if (!activeNote || !isActiveOwner) return;
    setSavingInvites(true);
    setError('');
    setNotice('');
    try {
      const selectedCollabs = inviteDraftUids.map((uid) => {
        const dir = directory.find((d) => d.uid === uid);
        const fallbackIdx = (activeNote.shared_with_uids || []).indexOf(uid);
        const fallbackName =
          fallbackIdx >= 0 ? activeNote.shared_with_names?.[fallbackIdx] || 'Yetkili' : 'Yetkili';
        return {
          uid,
          full_name: dir?.full_name || fallbackName,
        };
      });
      const result = await updatePersonalNoteCollaborators(currentUser, activeNote, selectedCollabs);
      patchLocalNote(activeNote.id, (n) => ({
        ...n,
        shared_with_uids: result.uids,
        shared_with_names: result.names,
        updated_at: new Date().toISOString(),
      }));
      setInviteOpen(false);
      setNotice(
        result.uids.length > 0
          ? `Ortak çalışma listesi güncellendi (${result.uids.length} kişi). Yeni eklenenlere bildirim gönderildi.`
          : 'Bu sayfa artık yalnızca size özel.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Davet listesi kaydedilemedi.');
    } finally {
      setSavingInvites(false);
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
              note_id: activeNote.id,
            },
            currentUser
          );
          const nextAtts = [...draftAttachments, ...uploaded];
          setDraftAttachments(nextAtts);
          const { body_file_id } = await updatePersonalNote(currentUser, activeNote, {
            title: draftTitle,
            body_text: draftBody,
            attachment_ids: nextAtts.map((a) => a.id),
          });
          patchLocalNote(activeNote.id, (n) => ({
            ...n,
            body_file_id,
            attachment_ids: nextAtts.map((a) => a.id),
            attachments: nextAtts,
            last_edited_by_name: currentUser.full_name || currentUser.username,
            updated_at: new Date().toISOString(),
          }));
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

  const invitableMembers = useMemo(() => {
    const q = inviteSearch.trim().toLowerCase();
    return directory
      .filter((d) => d.is_archived === 0 && d.uid !== currentUser.uid)
      .filter((d) => {
        if (!q) return true;
        return `${d.full_name} ${d.custom_title || ''} ${d.role_title || ''} ${d.username || ''}`
          .toLowerCase()
          .includes(q);
      })
      .sort(
        (a, b) =>
          getScopeRank(b.scope) - getScopeRank(a.scope) ||
          a.full_name.localeCompare(b.full_name, 'tr')
      );
  }, [directory, currentUser.uid, inviteSearch]);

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

    return Array.from(map.values())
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
            Sınırsız uzunlukta not yazabilir, fotoğraf, belge ve ses kaydı ekleyebilir; istediğiniz sayfaya yetkili davet edip ortak proje gibi sürdürebilirsiniz.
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
            Notlarım ({myNotes.length + sharedNotes.length})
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

      {/* TAB 1: PERSONAL + SHARED MULTI-PAGE NOTES */}
      {activeTab === 'my' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Pages Strip / Sidebar */}
          <div className="rounded-2xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-4 lg:col-span-4 xl:col-span-3 space-y-4">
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
            ) : (
              <div className="space-y-4 max-h-[68vh] overflow-y-auto pr-1">
                {myNotes.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#C4C9D4]/30 bg-[#070609] p-4 text-center space-y-3">
                    <p className="text-xs text-[#B8BDC7]">
                      Henüz bir not sayfanız yok. İstediğiniz kadar sayfa açabilirsiniz.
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
                  <div className="space-y-1.5">
                    {myNotes.map((note) => {
                      const isActive = note.id === selectedNoteId;
                      const sharedCount = note.shared_with_uids?.length || 0;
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
                          <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-[#9CA3AF]">
                            <span className="truncate">
                              {note.body_text
                                ? note.body_text.slice(0, 36)
                                : note.attachments.length > 0
                                  ? `${note.attachments.length} ek / medya`
                                  : 'Boş sayfa'}
                            </span>
                            {sharedCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-[#EAECEF] shrink-0">
                                <Users className="h-3 w-3" />
                                {sharedCount}
                              </span>
                            )}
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

                {sharedNotes.length > 0 && (
                  <div className="space-y-1.5 border-t border-[#C4C9D4]/20 pt-3">
                    <div className="px-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                      <Users className="h-3 w-3" />
                      Benimle Paylaşılanlar ({sharedNotes.length})
                    </div>
                    {sharedNotes.map((note) => {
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
                          </div>
                          <div className="mt-1 text-[10px] text-[#9CA3AF] truncate">
                            Sahibi: {note.owner_name}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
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
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#9CA3AF] font-mono tabular-nums">
                      <span>{isActiveOwner ? `Sayfa ${activeNote.page_number}` : `Ortak Not · Sahibi: ${activeNote.owner_name}`}</span>
                      <span>·</span>
                      <span>{(activeNote.updated_at || '').slice(0, 16).replace('T', ' ')}</span>
                      {activeNote.last_edited_by_name && (
                        <>
                          <span>·</span>
                          <span className="font-sans text-[#B8BDC7]">Son düzenleyen: {activeNote.last_edited_by_name}</span>
                        </>
                      )}
                      {dirty && <span className="text-amber-300 font-sans">· Kaydedilmemiş değişiklik</span>}
                    </div>
                    {(activeNote.shared_with_names?.length || 0) > 0 && (
                      <div className="flex items-center gap-1.5 text-[11px] text-[#E5E7EB]">
                        <Users className="h-3.5 w-3.5 text-[#D1D5DB] shrink-0" />
                        <span>
                          Ortaklar: {activeNote.shared_with_names.join(', ')}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isActiveOwner && (
                      <>
                        <button
                          type="button"
                          onClick={openInviteModal}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECEF]/55 bg-[#17131E] px-3 py-1.5 text-xs font-semibold text-white hover:border-white cursor-pointer"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Kişi Davet Et
                        </button>
                        <button
                          type="button"
                          onClick={handleArchivePage}
                          disabled={saving}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/35 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/45 disabled:opacity-50 cursor-pointer"
                        >
                          <Archive className="h-3.5 w-3.5" />
                          Sayfayı Arşivle
                        </button>
                      </>
                    )}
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
                    Sayfa / Proje Başlığı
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
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-[#D1D5DB]">Not İçeriği</label>
                    <span className="text-[11px] font-mono tabular-nums text-[#9CA3AF]">
                      {draftBody.length.toLocaleString('tr-TR')} karakter · {wordCount.toLocaleString('tr-TR')} kelime · Uzunluk sınırı yok
                    </span>
                  </div>
                  <textarea
                    rows={14}
                    value={draftBody}
                    onChange={(e) => {
                      setDraftBody(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="İstediğiniz kadar yazın — uzun proje notları otomatik olarak parçalanıp güvenle saklanır..."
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
                    noteId={activeNote.id}
                    label="Fotoğraf, Belge veya Ses Dosyası Ekle (Yalnızca size, davet ettiklerinize ve Cadıların Kraliçesi'ne görünür)"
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
                          <div>
                            <h4 className="text-sm font-semibold text-white">
                              Sayfa {note.page_number} — {note.title}
                            </h4>
                            {(note.shared_with_names?.length || 0) > 0 && (
                              <p className="text-[11px] text-[#B8BDC7]">
                                Ortaklar: {note.shared_with_names.join(', ')}
                              </p>
                            )}
                          </div>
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

      {/* INVITE COLLABORATORS MODAL */}
      {inviteOpen && activeNote && isActiveOwner && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setInviteOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-[#C4C9D4]/40 bg-[#0E0C12] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#C4C9D4]/20 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white">Not Sayfasına Kişi Davet Et</h3>
                <p className="mt-0.5 text-xs text-[#B8BDC7]">
                  &ldquo;{activeNote.title}&rdquo; sayfasına seçtiğiniz yetkililer erişebilir ve birlikte düzenleme yapabilir.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="rounded-lg p-1 text-[#9CA3AF] hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="text"
                value={inviteSearch}
                onChange={(e) => setInviteSearch(e.target.value)}
                placeholder="Yetkili veya üye adı ara..."
                className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] py-2 pl-8 pr-3 text-xs text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
              />
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {invitableMembers.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#9CA3AF]">
                  Aramaya uygun yetkili bulunamadı.
                </p>
              ) : (
                invitableMembers.map((m) => {
                  const checked = inviteDraftUids.includes(m.uid);
                  return (
                    <label
                      key={m.uid}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors ${
                        checked
                          ? 'border-white bg-[#1B1624] text-white'
                          : 'border-[#C4C9D4]/20 bg-[#070609] text-[#E5E7EB] hover:border-white/40'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{m.full_name}</div>
                        <div className="text-[11px] text-[#9CA3AF] truncate">
                          {m.custom_title || m.role_title || 'Üye'}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleInviteUid(m.uid)}
                        className="h-4 w-4 accent-[#EAECEF] shrink-0"
                      />
                    </label>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[#C4C9D4]/20 pt-3">
              <span className="text-xs text-[#B8BDC7] font-mono tabular-nums">
                {inviteDraftUids.length} kişi seçili
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setInviteOpen(false)}
                  className="rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] px-3 py-1.5 text-xs text-[#E5E7EB] hover:border-white cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="button"
                  onClick={handleSaveInvites}
                  disabled={savingInvites}
                  className="rounded-lg border border-white bg-[#EAECEF] px-4 py-1.5 text-xs font-semibold text-[#09080C] hover:bg-white disabled:opacity-50 cursor-pointer"
                >
                  {savingInvites ? 'Kaydediliyor...' : 'Davet Listesini Kaydet'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
