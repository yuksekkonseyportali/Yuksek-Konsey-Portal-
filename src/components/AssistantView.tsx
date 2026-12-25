import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Paperclip,
  Pencil,
  Phone,
  PhoneOff,
  Plus,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Users,
  Video,
  VideoOff,
  Volume2,
  X,
  AlertCircle,
} from 'lucide-react';
import {
  appendAssistantMessage,
  ASSISTANT_VOICE_OPTIONS,
  base64ToBlob,
  buildScopedPortalSnapshot,
  createAssistantThread,
  DEFAULT_ASSISTANT_NAME,
  DEFAULT_ASSISTANT_VOICE,
  executeAssistantAction,
  fileToBase64,
  getAssistantProfile,
  listAllAssistantProfilesForQueen,
  listAssistantMessages,
  listAssistantThreads,
  saveAssistantProfile,
  updateAssistantThread,
  uploadAssistantBlob,
} from '../lib/assistantClient';
import {
  downloadFirestoreFile,
  fetchFileObjectUrl,
  formatDateTime,
  getFreshIdToken,
  isQueenUser,
} from '../lib/portalStore';
import type {
  AssistantMessage,
  AssistantProfile,
  AssistantThread,
  AssistantToolAction,
  Council,
  DirectoryUser,
  FileAttachment,
  PortalUser,
  Unit,
} from '../types/portal';

interface AssistantViewProps {
  currentUser: PortalUser;
  councils: Council[];
  units: Unit[];
  directory: DirectoryUser[];
  onPortalDataChanged: () => void;
}

interface GeneratedFileItem {
  name: string;
  mime_type: string;
  data_b64: string;
}

interface PendingClientAction {
  call_id: string;
  name: string;
  arguments: Record<string, unknown>;
}

interface WebSourceItem {
  url: string;
  title?: string;
}

const SOURCES_MARKER = '\n\nKaynaklar:\n';

function appendSourcesBlock(text: string, sources: WebSourceItem[]): string {
  const safe = sources.filter((s) => s?.url && /^https?:\/\//i.test(s.url));
  if (safe.length === 0) return text;
  const lines = safe.map((s) => {
    const label = (s.title || s.url).replace(/\s+/g, ' ').trim().slice(0, 120);
    return `- ${label} | ${s.url}`;
  });
  return `${text.trim()}${SOURCES_MARKER}${lines.join('\n')}`;
}

function parseSourcesBlock(text: string): { cleanText: string; sources: WebSourceItem[] } {
  const idx = text.lastIndexOf(SOURCES_MARKER);
  if (idx === -1) return { cleanText: text, sources: [] };
  const cleanText = text.slice(0, idx).trim();
  const block = text.slice(idx + SOURCES_MARKER.length).trim();
  const sources: WebSourceItem[] = [];
  const seen = new Set<string>();
  for (const rawLine of block.split('\n')) {
    const line = rawLine.replace(/^-\s*/, '').trim();
    if (!line) continue;
    const parts = line.split(' | ');
    const url = (parts.length >= 2 ? parts[parts.length - 1] : parts[0]).trim();
    const title = parts.length >= 2 ? parts.slice(0, -1).join(' | ').trim() : '';
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    sources.push({ url, title: title || undefined });
  }
  return { cleanText, sources };
}

// PCM helpers for Live API (16kHz input / 24kHz output)
function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function pcm16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const samples = Math.floor(bytes.length / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

function pickRecorderMime(kind: 'audio' | 'video'): string {
  const candidates =
    kind === 'video'
      ? [
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm;codecs=h264,opus',
          'video/webm',
          'video/mp4;codecs=avc1,mp4a',
          'video/mp4',
        ]
      : ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  if (typeof MediaRecorder === 'undefined') return '';
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

function normalizeMediaMime(rawMime: string | undefined, mode: 'voice' | 'video'): string {
  const base = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (mode === 'video') {
    if (base === 'video/mp4' || base === 'video/webm' || base === 'video/ogg' || base === 'video/quicktime') {
      return base;
    }
    return 'video/webm';
  }
  if (base === 'audio/mp4' || base === 'audio/webm' || base === 'audio/ogg' || base === 'audio/mpeg' || base === 'audio/wav') {
    return base;
  }
  return 'audio/webm';
}

function extensionForMime(mime: string, mode: 'voice' | 'video'): string {
  const m = mime.toLowerCase();
  if (m.includes('mp4') || m.includes('quicktime')) return mode === 'video' ? 'mp4' : 'm4a';
  if (m.includes('ogg')) return mode === 'video' ? 'ogv' : 'ogg';
  return 'webm';
}

function formatCallDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function formatMegabytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function mergeMessagesById(
  existing: AssistantMessage[],
  incoming: AssistantMessage[] = []
): AssistantMessage[] {
  const byId = new Map<string, AssistantMessage>();
  for (const msg of existing) {
    if (msg && msg.id) byId.set(msg.id, msg);
  }
  for (const msg of incoming) {
    if (msg && msg.id) byId.set(msg.id, msg);
  }
  return Array.from(byId.values()).sort((a, b) =>
    (a.created_at || '').localeCompare(b.created_at || '')
  );
}

function AttachmentPreview({ file }: { file: FileAttachment }) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const mime = (file.mime_type || '').toLowerCase();
  const fname = (file.original_name || '').toLowerCase();
  const isImage = mime.startsWith('image/');
  const isVideo = mime.startsWith('video/') || /\.(webm|mp4|mov|m4v|ogv)$/.test(fname);
  const isAudio = !isVideo && (mime.startsWith('audio/') || /\.(weba|ogg|mp3|m4a|wav)$/.test(fname));

  useEffect(() => {
    if (!isImage && !isAudio && !isVideo) return;
    let active = true;
    let objUrl = '';
    setLoading(true);
    fetchFileObjectUrl(file.id)
      .then((u) => {
        if (active) {
          objUrl = u;
          setUrl(u);
        } else {
          URL.revokeObjectURL(u);
        }
      })
      .catch(() => {
        // leave null; download button remains available
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [file.id, isImage, isAudio, isVideo]);

  return (
    <div className="border border-[#C4C9D4]/25 bg-[#070609] rounded-lg p-2.5 space-y-2 max-w-md">
      {isImage && url && (
        <img
          src={url}
          alt={file.original_name}
          className="w-full max-h-72 object-contain rounded-md bg-black/40"
        />
      )}
      {isAudio && url && (
        <audio controls src={url} className="w-full h-9" />
      )}
      {isVideo && url && (
        <video
          controls
          playsInline
          preload="metadata"
          src={url}
          className="w-full max-h-72 rounded-md bg-black"
        />
      )}
      {loading && (isImage || isAudio || isVideo) && (
        <div className="flex items-center gap-2 text-[11px] text-[#B8BDC7]">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Önizleme yükleniyor…</span>
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isImage ? (
            <ImageIcon className="w-3.5 h-3.5 text-[#E5E7EB] shrink-0" />
          ) : isAudio ? (
            <Volume2 className="w-3.5 h-3.5 text-[#E5E7EB] shrink-0" />
          ) : isVideo ? (
            <Video className="w-3.5 h-3.5 text-[#E5E7EB] shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-[#E5E7EB] shrink-0" />
          )}
          <span className="text-[11px] text-[#E5E7EB] truncate">{file.original_name}</span>
        </div>
        <button
          type="button"
          onClick={() => void downloadFirestoreFile(file)}
          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded border border-[#C4C9D4]/30 bg-[#0E0C12] text-white hover:border-white cursor-pointer shrink-0"
        >
          <Download className="w-3 h-3" />
          <span>İndir</span>
        </button>
      </div>
    </div>
  );
}

export function AssistantView({
  currentUser,
  councils,
  units,
  directory,
  onPortalDataChanged,
}: AssistantViewProps) {
  const isQueen = isQueenUser(currentUser);

  const [profile, setProfile] = useState<AssistantProfile>({
    uid: currentUser.uid,
    assistant_name: DEFAULT_ASSISTANT_NAME,
    voice_name: DEFAULT_ASSISTANT_VOICE,
    persona_style: '',
    updated_at: '',
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftName, setDraftName] = useState(DEFAULT_ASSISTANT_NAME);
  const [draftVoice, setDraftVoice] = useState(DEFAULT_ASSISTANT_VOICE);
  const [draftStyle, setDraftStyle] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const [sidebarTab, setSidebarTab] = useState<'active' | 'archived' | 'queen'>('active');
  const [threads, setThreads] = useState<AssistantThread[]>([]);
  const [queenThreads, setQueenThreads] = useState<AssistantThread[]>([]);
  const [queenProfiles, setQueenProfiles] = useState<AssistantProfile[]>([]);
  const [inspectOwnerUid, setInspectOwnerUid] = useState<string | null>(null);

  const [activeThread, setActiveThread] = useState<AssistantThread | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const [inputText, setInputText] = useState('');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Voice dictation (STT)
  const [dictating, setDictating] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const dictateRecorderRef = useRef<MediaRecorder | null>(null);
  const dictateChunksRef = useRef<Blob[]>([]);

  // TTS playback
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);

  // Live voice/video call state
  const [liveModalMode, setLiveModalMode] = useState<'voice' | 'video' | null>(null);
  const [liveState, setLiveState] = useState<'connecting' | 'ready' | 'saving' | 'error'>('connecting');
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveTranscript, setLiveTranscript] = useState<Array<{ who: 'user' | 'assistant'; text: string }>>([]);
  const [liveMicMuted, setLiveMicMuted] = useState(false);
  const [liveCamEnabled, setLiveCamEnabled] = useState(true);
  const [liveDurationSec, setLiveDurationSec] = useState(0);
  const [liveRecBytes, setLiveRecBytes] = useState(0);

  const liveWsRef = useRef<WebSocket | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveRecordStreamRef = useRef<MediaStream | null>(null);
  const liveInputCtxRef = useRef<AudioContext | null>(null);
  const liveOutputCtxRef = useRef<AudioContext | null>(null);
  const liveMixDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const liveMicGainRef = useRef<GainNode | null>(null);
  const liveProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const liveRecorderRef = useRef<MediaRecorder | null>(null);
  const liveRecChunksRef = useRef<Blob[]>([]);
  const liveRecSegmentsRef = useRef<Array<{ blob: Blob; mime: string }>>([]);
  const liveRecCurrentBytesRef = useRef(0);
  const liveRecTotalBytesRef = useRef(0);
  const liveRecRotatingRef = useRef(false);
  const liveRecMimeRef = useRef('');
  const liveDurationTimerRef = useRef<number | null>(null);
  const liveNextStartRef = useRef(0);
  const liveVideoElRef = useRef<HTMLVideoElement | null>(null);
  const liveFrameTimerRef = useRef<number | null>(null);
  const liveMicMutedRef = useRef(false);
  const liveCamEnabledRef = useRef(true);
  const liveActiveSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const liveTranscriptRef = useRef<Array<{ who: 'user' | 'assistant'; text: string }>>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messagesLoadSeqRef = useRef(0);
  const activeThreadIdRef = useRef<string | null>(null);

  const isInspectingOther = Boolean(activeThread && activeThread.owner_uid !== currentUser.uid);

  useEffect(() => {
    activeThreadIdRef.current = activeThread?.id ?? null;
  }, [activeThread?.id]);

  useEffect(() => {
    liveMicMutedRef.current = liveMicMuted;
    if (liveMicGainRef.current) {
      liveMicGainRef.current.gain.value = liveMicMuted ? 0 : 1;
    }
  }, [liveMicMuted]);

  useEffect(() => {
    liveCamEnabledRef.current = liveCamEnabled;
    if (liveStreamRef.current) {
      liveStreamRef.current.getVideoTracks().forEach((track) => {
        track.enabled = liveCamEnabled;
      });
    }
  }, [liveCamEnabled]);

  useEffect(() => {
    liveTranscriptRef.current = liveTranscript;
  }, [liveTranscript]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const loadOwnData = useCallback(async () => {
    setLoadingThreads(true);
    try {
      const [prof, list] = await Promise.all([
        getAssistantProfile(currentUser.uid),
        listAssistantThreads(currentUser),
      ]);
      if (prof) {
        setProfile(prof);
        setDraftName(prof.assistant_name);
        setDraftVoice(prof.voice_name);
        setDraftStyle(prof.persona_style || '');
      }
      setThreads(list);
      setActiveThread((prev) => {
        if (prev && prev.owner_uid !== currentUser.uid) return prev;
        if (prev) {
          const fresh = list.find((t) => t.id === prev.id);
          if (fresh) return fresh;
        }
        return list.find((t) => t.is_archived === 0) || list[0] || null;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Asistan verileri yüklenemedi.');
    } finally {
      setLoadingThreads(false);
    }
  }, [currentUser]);

  const loadQueenOverview = useCallback(async () => {
    if (!isQueen) return;
    try {
      const [allThreads, allProfiles] = await Promise.all([
        listAssistantThreads(currentUser, 'ALL'),
        listAllAssistantProfilesForQueen(currentUser),
      ]);
      setQueenThreads(allThreads);
      setQueenProfiles(allProfiles);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Yetkili sohbetleri yüklenemedi.');
    }
  }, [isQueen, currentUser]);

  useEffect(() => {
    void loadOwnData();
    if (isQueen) {
      void loadQueenOverview();
    }
  }, [loadOwnData, loadQueenOverview, isQueen]);

  const loadMessagesForThread = useCallback(async (thread: AssistantThread | null) => {
    const seq = ++messagesLoadSeqRef.current;
    if (!thread) {
      setMessages([]);
      setLoadingMessages(false);
      return;
    }
    const targetId = thread.id;
    setLoadingMessages(true);
    setErrorMsg(null);
    setMessages((prev) => prev.filter((m) => m.thread_id === targetId));
    try {
      const msgs = await listAssistantMessages(targetId, thread.owner_uid);
      if (seq !== messagesLoadSeqRef.current || activeThreadIdRef.current !== targetId) {
        return;
      }
      setMessages((prev) =>
        mergeMessagesById(
          prev.filter((m) => m.thread_id === targetId),
          msgs
        )
      );
    } catch (err) {
      if (seq !== messagesLoadSeqRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : 'Mesajlar yüklenemedi.');
      setMessages((prev) => prev.filter((m) => m.thread_id === targetId));
    } finally {
      if (seq === messagesLoadSeqRef.current) {
        setLoadingMessages(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadMessagesForThread(activeThread);
  }, [activeThread?.id, activeThread?.owner_uid, loadMessagesForThread]);

  // Unique officials list for Queen inspection
  const queenOwners = useMemo(() => {
    const map = new Map<
      string,
      { uid: string; name: string; title: string; assistantName: string; threadCount: number; messageCount: number; lastAt: string }
    >();
    for (const p of queenProfiles) {
      map.set(p.uid, {
        uid: p.uid,
        name: p.owner_name || 'Yetkili',
        title: p.owner_title || '',
        assistantName: p.assistant_name || DEFAULT_ASSISTANT_NAME,
        threadCount: 0,
        messageCount: 0,
        lastAt: p.updated_at || '',
      });
    }
    for (const t of queenThreads) {
      const existing = map.get(t.owner_uid) || {
        uid: t.owner_uid,
        name: t.owner_name || 'Yetkili',
        title: t.owner_title || '',
        assistantName: DEFAULT_ASSISTANT_NAME,
        threadCount: 0,
        messageCount: 0,
        lastAt: '',
      };
      existing.threadCount += 1;
      existing.messageCount += Number(t.message_count || 0);
      if ((t.updated_at || '') > existing.lastAt) {
        existing.lastAt = t.updated_at || '';
      }
      map.set(t.owner_uid, existing);
    }
    return Array.from(map.values()).sort((a, b) => (b.lastAt || '').localeCompare(a.lastAt || ''));
  }, [queenProfiles, queenThreads]);

  const visibleThreads = useMemo(() => {
    if (sidebarTab === 'active') return threads.filter((t) => t.is_archived === 0);
    if (sidebarTab === 'archived') return threads.filter((t) => t.is_archived === 1);
    if (sidebarTab === 'queen' && inspectOwnerUid) {
      return queenThreads.filter((t) => t.owner_uid === inspectOwnerUid);
    }
    return [];
  }, [sidebarTab, threads, queenThreads, inspectOwnerUid]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setErrorMsg(null);
    try {
      const updated = await saveAssistantProfile(currentUser, {
        assistant_name: draftName,
        voice_name: draftVoice,
        persona_style: draftStyle,
      });
      setProfile(updated);
      setSettingsOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ayarlar kaydedilemedi.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleNewThread = async (mode: 'text' | 'voice' | 'video' = 'text') => {
    setErrorMsg(null);
    try {
      const created = await createAssistantThread(currentUser, {
        title: mode === 'video' ? 'Görüntülü Görüşme' : mode === 'voice' ? 'Sesli Görüşme' : 'Yeni Sohbet',
        mode,
      });
      messagesLoadSeqRef.current += 1;
      activeThreadIdRef.current = created.id;
      setThreads((prev) => (prev.some((t) => t.id === created.id) ? prev : [created, ...prev]));
      setSidebarTab('active');
      setActiveThread(created);
      setMessages([]);
      return created;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Yeni sohbet açılamadı.');
      return null;
    }
  };

  const handleRenameSubmit = async () => {
    if (!activeThread || isInspectingOther) {
      setEditingTitle(false);
      return;
    }
    const clean = titleDraft.trim();
    setEditingTitle(false);
    if (!clean || clean === activeThread.title) return;
    try {
      await updateAssistantThread(activeThread.id, { title: clean });
      setActiveThread((prev) => (prev ? { ...prev, title: clean } : null));
      setThreads((prev) => prev.map((t) => (t.id === activeThread.id ? { ...t, title: clean } : t)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Başlık güncellenemedi.');
    }
  };

  const handleToggleArchive = async () => {
    if (!activeThread || isInspectingOther) return;
    const nextVal = activeThread.is_archived === 1 ? 0 : 1;
    try {
      await updateAssistantThread(activeThread.id, { is_archived: nextVal });
      setActiveThread((prev) => (prev ? { ...prev, is_archived: nextVal } : null));
      setThreads((prev) =>
        prev.map((t) => (t.id === activeThread.id ? { ...t, is_archived: nextVal } : t))
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Arşiv durumu değiştirilemedi.');
    }
  };

  const userContextPayload = useMemo(
    () => ({
      uid: currentUser.uid,
      full_name: currentUser.full_name,
      title: currentUser.custom_title || currentUser.role_title,
      scope: currentUser.scope,
      council_name: currentUser.council_name || '',
      unit_name: currentUser.unit_name || '',
      is_queen: isQueen,
    }),
    [currentUser, isQueen]
  );

  // =========================================================================
  // CHAT SEND + MULTI-STEP RBAC TOOL LOOP
  // =========================================================================

  const handleSendMessage = async (overrideMode: 'text' | 'voice_dictation' = 'text') => {
    if (sending || isInspectingOther) return;
    const text = inputText.trim();
    if (!text && pendingFiles.length === 0) return;

    setSending(true);
    setErrorMsg(null);
    setStatusNote('Hazırlanıyor…');

    try {
      let thread = activeThread;
      if (!thread || thread.owner_uid !== currentUser.uid) {
        thread = await handleNewThread('text');
        if (!thread) {
          setSending(false);
          setStatusNote(null);
          return;
        }
      }

      // Upload attached files to private_assistant first + prepare base64 for Gemini
      const uploadedAtts: FileAttachment[] = [];
      const apiAtts: Array<{ mime_type: string; data_b64: string; name?: string }> = [];
      for (const f of pendingFiles) {
        const uploaded = await uploadAssistantBlob(currentUser, f, f.name, f.type);
        uploadedAtts.push(uploaded);
        const b64 = await fileToBase64(f);
        apiAtts.push({ mime_type: f.type || 'application/octet-stream', data_b64: b64, name: f.name });
      }

      const autoTitle =
        thread.message_count === 0 && (thread.title === 'Yeni Sohbet' || !thread.title)
          ? (text || pendingFiles[0]?.name || 'Sohbet').slice(0, 64)
          : undefined;

      // Permanently store user message
      const userMsg = await appendAssistantMessage(currentUser, thread, {
        role: 'user',
        content_text: text || `[${pendingFiles.length} dosya eklendi]`,
        input_mode: overrideMode,
        attachment_ids: uploadedAtts.map((a) => a.id),
        attachments: uploadedAtts,
        bumpThreadTitle: autoTitle,
        nextMessageCount: thread.message_count + 1,
      });

      const updatedThreadAfterUser: AssistantThread = {
        ...thread,
        title: autoTitle || thread.title,
        message_count: thread.message_count + 1,
        last_message_preview: text.slice(0, 160),
      };
      setActiveThread(updatedThreadAfterUser);
      setThreads((prev) =>
        prev.map((t) => (t.id === thread!.id ? updatedThreadAfterUser : t))
      );
      setMessages((prev) =>
        mergeMessagesById(
          prev.filter((m) => m.thread_id === thread!.id),
          [userMsg]
        )
      );
      setInputText('');
      setPendingFiles([]);

      // Build scoped portal snapshot (strict RBAC) with resilient fallback
      setStatusNote(`${profile.assistant_name} portal verilerini inceliyor…`);
      let snapshot: unknown;
      try {
        snapshot = await buildScopedPortalSnapshot(currentUser, councils, units, directory);
      } catch {
        snapshot = {
          councils: councils.map((c) => ({ id: c.id, name: c.name })),
          units: units.map((u) => ({ id: u.id, name: u.name, council_id: u.council_id })),
        };
      }
      const token = await getFreshIdToken();

      const historyPayload = messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .slice(-14)
        .map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          text: m.content_text,
        }));

      let continuationInput: unknown[] | undefined;
      const collectedGenerated: GeneratedFileItem[] = [];
      const collectedActions: AssistantToolAction[] = [];
      const collectedSources: WebSourceItem[] = [];
      const seenSourceUrls = new Set<string>();
      let finalReply = '';
      let portalMutated = false;

      for (let round = 0; round < 3; round++) {
        setStatusNote(
          round === 0
            ? `${profile.assistant_name} düşünüyor…`
            : 'Sonuç özetleniyor…'
        );

        let resp: Response | null = null;
        let lastFetchErr: unknown = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 75_000);
          try {
            resp = await fetch('/api/assistant/chat', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              signal: controller.signal,
              body: JSON.stringify({
                assistantName: profile.assistant_name,
                personaStyle: profile.persona_style,
                userContext: userContextPayload,
                portalSnapshot: snapshot,
                history: continuationInput ? undefined : historyPayload,
                userMessage: continuationInput ? undefined : text,
                attachments: continuationInput ? undefined : apiAtts,
                continuationInput,
              }),
            });
            window.clearTimeout(timer);
            if (resp.status >= 502 && resp.status <= 504 && attempt === 0) {
              await new Promise((r) => setTimeout(r, 600));
              continue;
            }
            break;
          } catch (ferr) {
            window.clearTimeout(timer);
            lastFetchErr = ferr;
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 600));
              continue;
            }
          }
        }

        if (!resp) {
          throw new Error(
            lastFetchErr instanceof Error && lastFetchErr.name === 'AbortError'
              ? 'Asistan yanıt süresi doldu. Lütfen tekrar deneyin.'
              : 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.'
          );
        }

        const rawText = await resp.text();
        let data: {
          status?: string;
          replyText?: string;
          generatedFiles?: GeneratedFileItem[];
          serverToolActions?: AssistantToolAction[];
          sources?: WebSourceItem[];
          pendingActions?: PendingClientAction[];
          replayInput?: unknown[];
          error?: string;
        } = {};
        try {
          data = rawText ? (JSON.parse(rawText) as typeof data) : {};
        } catch {
          throw new Error('Asistan sunucusundan beklenmeyen bir yanıt alındı. Lütfen tekrar deneyin.');
        }

        if (!resp.ok) {
          throw new Error(data.error || 'Asistan yanıt veremedi.');
        }

        if (Array.isArray(data.generatedFiles)) {
          collectedGenerated.push(...data.generatedFiles);
        }
        if (Array.isArray(data.serverToolActions)) {
          collectedActions.push(...data.serverToolActions);
        }
        if (Array.isArray(data.sources)) {
          for (const src of data.sources) {
            if (!src?.url || !/^https?:\/\//i.test(src.url) || seenSourceUrls.has(src.url)) continue;
            seenSourceUrls.add(src.url);
            collectedSources.push(src);
          }
        }

        if (data.status === 'pending_actions' && Array.isArray(data.pendingActions) && data.pendingActions.length > 0) {
          setStatusNote('Portal işlemi gerçekleştiriliyor…');
          const resultSteps: unknown[] = [];
          for (const act of data.pendingActions) {
            const outcome = await executeAssistantAction(
              currentUser,
              act.name,
              act.arguments || {},
              councils,
              units,
              directory
            );
            if (outcome.ok) portalMutated = true;
            collectedActions.push({ name: act.name, summary: outcome.summary, ok: outcome.ok });
            resultSteps.push({
              type: 'function_result',
              call_id: act.call_id,
              name: act.name,
              result: JSON.stringify({ ok: outcome.ok, summary: outcome.summary }),
            });
          }
          continuationInput = [...(data.replayInput || []), ...resultSteps];
          continue;
        }

        finalReply = (data.replyText || '').trim() || 'İşleminiz tamamlandı.';
        break;
      }

      // Upload generated PDFs / SVGs permanently under private_assistant
      const generatedAtts: FileAttachment[] = [];
      for (const gf of collectedGenerated) {
        try {
          const blob = base64ToBlob(gf.data_b64, gf.mime_type);
          const uploaded = await uploadAssistantBlob(currentUser, blob, gf.name, gf.mime_type);
          generatedAtts.push(uploaded);
        } catch (err) {
          collectedActions.push({
            name: 'file_upload',
            summary: `Dosya kaydedilemedi (${gf.name}): ${err instanceof Error ? err.message : 'hata'}`,
            ok: false,
          });
        }
      }

      const storedAssistantText = appendSourcesBlock(
        finalReply || 'İşleminiz tamamlandı.',
        collectedSources
      );

      const assistantMsg = await appendAssistantMessage(currentUser, updatedThreadAfterUser, {
        role: 'assistant',
        content_text: storedAssistantText,
        input_mode: 'text',
        attachment_ids: generatedAtts.map((a) => a.id),
        attachments: generatedAtts,
        tool_actions: collectedActions,
        nextMessageCount: updatedThreadAfterUser.message_count + 1,
      });

      const finalThread: AssistantThread = {
        ...updatedThreadAfterUser,
        message_count: updatedThreadAfterUser.message_count + 1,
        last_message_preview: finalReply.slice(0, 160),
      };
      setActiveThread(finalThread);
      setThreads((prev) => prev.map((t) => (t.id === finalThread.id ? finalThread : t)));
      setMessages((prev) =>
        mergeMessagesById(
          prev.filter((m) => m.thread_id === finalThread.id),
          [assistantMsg]
        )
      );

      if (portalMutated) {
        onPortalDataChanged();
      }
      if (isQueen) {
        void loadQueenOverview();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Mesaj gönderilemedi.');
    } finally {
      setSending(false);
      setStatusNote(null);
    }
  };

  // =========================================================================
  // VOICE DICTATION (STT)
  // =========================================================================

  const handleToggleDictation = async () => {
    if (dictating) {
      dictateRecorderRef.current?.stop();
      setDictating(false);
      return;
    }
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = pickRecorderMime('audio');
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      dictateChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) dictateChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(dictateChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        setTranscribing(true);
        try {
          const b64 = await fileToBase64(new File([blob], 'dict.webm', { type: blob.type }));
          const token = await getFreshIdToken();
          const resp = await fetch('/api/assistant/transcribe', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ audio_b64: b64, mime_type: blob.type }),
          });
          const data = (await resp.json()) as { text?: string; error?: string };
          if (!resp.ok) throw new Error(data.error || 'Ses yazıya dökülemedi.');
          if (data.text) {
            setInputText((prev) => (prev ? `${prev.trim()} ${data.text}` : data.text!));
          }
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Ses yazıya dökülemedi.');
        } finally {
          setTranscribing(false);
        }
      };
      dictateRecorderRef.current = rec;
      rec.start();
      setDictating(true);
    } catch {
      setErrorMsg('Mikrofon izni alınamadı. Lütfen tarayıcı ayarlarından mikrofon erişimine izin verin.');
    }
  };

  // =========================================================================
  // TTS PLAYBACK
  // =========================================================================

  const handlePlayTts = async (msg: AssistantMessage) => {
    if (playingMsgId === msg.id) {
      ttsAudioRef.current?.pause();
      setPlayingMsgId(null);
      return;
    }
    setErrorMsg(null);
    setPlayingMsgId(msg.id);
    try {
      const token = await getFreshIdToken();
      const resp = await fetch('/api/assistant/tts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text: msg.content_text, voice: profile.voice_name }),
      });
      const data = (await resp.json()) as { audio_b64?: string; mime_type?: string; error?: string };
      if (!resp.ok || !data.audio_b64) {
        throw new Error(data.error || 'Seslendirme oluşturulamadı.');
      }
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
      }
      const audio = new Audio(`data:${data.mime_type || 'audio/wav'};base64,${data.audio_b64}`);
      ttsAudioRef.current = audio;
      audio.onended = () => setPlayingMsgId(null);
      audio.onerror = () => setPlayingMsgId(null);
      await audio.play();
    } catch (err) {
      setPlayingMsgId(null);
      setErrorMsg(err instanceof Error ? err.message : 'Seslendirme oynatılamadı.');
    }
  };

  // =========================================================================
  // LIVE VOICE & VIDEO CALL (RECORDED PERMANENTLY TO FIRESTORE)
  // =========================================================================

  const stopLiveResources = () => {
    if (liveFrameTimerRef.current) {
      window.clearInterval(liveFrameTimerRef.current);
      liveFrameTimerRef.current = null;
    }
    if (liveDurationTimerRef.current) {
      window.clearInterval(liveDurationTimerRef.current);
      liveDurationTimerRef.current = null;
    }
    liveActiveSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    });
    liveActiveSourcesRef.current = [];
    try {
      liveProcessorRef.current?.disconnect();
    } catch {
      // ignore
    }
    liveProcessorRef.current = null;
    liveMicGainRef.current = null;
    liveMixDestRef.current = null;
    liveRecordStreamRef.current = null;
    try {
      liveInputCtxRef.current?.close();
    } catch {
      // ignore
    }
    liveInputCtxRef.current = null;
    try {
      liveOutputCtxRef.current?.close();
    } catch {
      // ignore
    }
    liveOutputCtxRef.current = null;
    if (liveStreamRef.current) {
      liveStreamRef.current.getTracks().forEach((t) => t.stop());
      liveStreamRef.current = null;
    }
    if (liveWsRef.current) {
      try {
        if (liveWsRef.current.readyState === 1) {
          liveWsRef.current.send(JSON.stringify({ type: 'close' }));
        }
        liveWsRef.current.close();
      } catch {
        // ignore
      }
      liveWsRef.current = null;
    }
  };

  const instantiateCallRecorder = (recordStream: MediaStream, mode: 'voice' | 'video'): MediaRecorder => {
    const recMime = pickRecorderMime(mode === 'video' ? 'video' : 'audio');
    const options: MediaRecorderOptions = {
      ...(recMime ? { mimeType: recMime } : {}),
      audioBitsPerSecond: 48_000,
      ...(mode === 'video' ? { videoBitsPerSecond: 360_000 } : {}),
    };
    try {
      return new MediaRecorder(recordStream, options);
    } catch {
      try {
        return recMime ? new MediaRecorder(recordStream, { mimeType: recMime }) : new MediaRecorder(recordStream);
      } catch {
        return new MediaRecorder(recordStream);
      }
    }
  };

  const attachRecorderHandlers = (
    recorder: MediaRecorder,
    recordStream: MediaStream,
    mode: 'voice' | 'video'
  ) => {
    const MAX_SEGMENT_BYTES = 16 * 1024 * 1024; // Auto-rollover safely under 20 MB upload cap
    liveRecMimeRef.current = normalizeMediaMime(recorder.mimeType || pickRecorderMime(mode === 'video' ? 'video' : 'audio'), mode);
    recorder.ondataavailable = (ev) => {
      if (ev.data.size <= 0) return;
      liveRecChunksRef.current.push(ev.data);
      liveRecCurrentBytesRef.current += ev.data.size;
      liveRecTotalBytesRef.current += ev.data.size;
      setLiveRecBytes(liveRecTotalBytesRef.current);

      // Seal standalone playable video/audio segment before hitting the 20 MB limit
      if (
        liveRecCurrentBytesRef.current >= MAX_SEGMENT_BYTES &&
        !liveRecRotatingRef.current &&
        liveRecorderRef.current === recorder &&
        recorder.state === 'recording' &&
        liveStreamRef.current
      ) {
        liveRecRotatingRef.current = true;
        recorder.onstop = () => {
          const cleanMime = normalizeMediaMime(recorder.mimeType || liveRecMimeRef.current, mode);
          if (liveRecChunksRef.current.length > 0) {
            const sealed = new Blob(liveRecChunksRef.current, { type: cleanMime });
            if (sealed.size > 400) {
              liveRecSegmentsRef.current.push({ blob: sealed, mime: cleanMime });
            }
          }
          liveRecChunksRef.current = [];
          liveRecCurrentBytesRef.current = 0;
          if (liveStreamRef.current && recordStream.active) {
            try {
              const nextRec = instantiateCallRecorder(recordStream, mode);
              attachRecorderHandlers(nextRec, recordStream, mode);
              nextRec.start(1000);
              liveRecorderRef.current = nextRec;
            } catch {
              liveRecorderRef.current = null;
            }
          }
          liveRecRotatingRef.current = false;
        };
        try {
          recorder.stop();
        } catch {
          liveRecRotatingRef.current = false;
        }
      }
    };
  };

  const appendLiveTranscriptLine = (who: 'user' | 'assistant', chunk: string) => {
    const clean = chunk.trim();
    if (!clean) return;
    setLiveTranscript((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.who === who) {
        return [...prev.slice(0, -1), { who, text: `${last.text} ${clean}`.replace(/\s+/g, ' ').trim() }];
      }
      return [...prev, { who, text: clean }];
    });
  };

  const startLiveCall = async (mode: 'voice' | 'video') => {
    if (isInspectingOther) return;
    setErrorMsg(null);
    setLiveError(null);
    setLiveTranscript([]);
    liveTranscriptRef.current = [];
    liveRecSegmentsRef.current = [];
    liveRecChunksRef.current = [];
    liveRecCurrentBytesRef.current = 0;
    liveRecTotalBytesRef.current = 0;
    liveRecRotatingRef.current = false;
    setLiveRecBytes(0);
    setLiveDurationSec(0);
    setLiveMicMuted(false);
    setLiveCamEnabled(mode === 'video');
    setLiveState('connecting');
    setLiveModalMode(mode);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video:
          mode === 'video'
            ? {
                facingMode: 'user',
                width: { ideal: 640 },
                height: { ideal: 480 },
                frameRate: { ideal: 15, max: 24 },
              }
            : false,
      });
      liveStreamRef.current = stream;

      if (mode === 'video' && liveVideoElRef.current) {
        liveVideoElRef.current.srcObject = stream;
        void liveVideoElRef.current.play().catch(() => {
          // autoplay handled via muted attribute
        });
      }

      // Create audio contexts right inside user gesture so playback & dual-sided recording work reliably
      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      liveInputCtxRef.current = inputCtx;
      liveOutputCtxRef.current = outputCtx;
      liveNextStartRef.current = outputCtx.currentTime;
      void inputCtx.resume().catch(() => {});
      void outputCtx.resume().catch(() => {});

      // Build mixed recording stream: user camera video + user mic + assistant live audio
      let recordStream: MediaStream = stream;
      try {
        const mixDest = outputCtx.createMediaStreamDestination();
        liveMixDestRef.current = mixDest;
        if (stream.getAudioTracks().length > 0) {
          const micSource = outputCtx.createMediaStreamSource(stream);
          const micGain = outputCtx.createGain();
          micGain.gain.value = liveMicMutedRef.current ? 0 : 1;
          micSource.connect(micGain);
          micGain.connect(mixDest);
          liveMicGainRef.current = micGain;
        }
        const combinedTracks: MediaStreamTrack[] = [
          ...(mode === 'video' ? stream.getVideoTracks() : []),
          ...mixDest.stream.getAudioTracks(),
        ];
        if (combinedTracks.length > 0) {
          recordStream = new MediaStream(combinedTracks);
        }
      } catch {
        // Fallback to raw getUserMedia stream if Web Audio mixing fails
        recordStream = stream;
      }
      liveRecordStreamRef.current = recordStream;

      // Start local MediaRecorder immediately so the entire video + audio call is permanently archived
      const recorder = instantiateCallRecorder(recordStream, mode);
      attachRecorderHandlers(recorder, recordStream, mode);
      recorder.start(1000);
      liveRecorderRef.current = recorder;

      const startedAt = Date.now();
      if (liveDurationTimerRef.current) window.clearInterval(liveDurationTimerRef.current);
      liveDurationTimerRef.current = window.setInterval(() => {
        setLiveDurationSec(Math.floor((Date.now() - startedAt) / 1000));
      }, 1000);

      const [token, snapshot] = await Promise.all([
        getFreshIdToken(),
        buildScopedPortalSnapshot(currentUser, councils, units, directory),
      ]);

      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${wsProto}//${window.location.host}/api/assistant/live-ws`);
      liveWsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            token,
            mode,
            assistantName: profile.assistant_name,
            voiceName: profile.voice_name,
            personaStyle: profile.persona_style,
            userContext: userContextPayload,
            portalSnapshot: snapshot,
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (msg.type === 'ready') {
          setLiveState('ready');
          // Stream 16kHz PCM mic input
          const source = inputCtx.createMediaStreamSource(stream);
          const processor = inputCtx.createScriptProcessor(4096, 1, 1);
          liveProcessorRef.current = processor;
          source.connect(processor);
          processor.connect(inputCtx.destination);
          processor.onaudioprocess = (e) => {
            if (liveMicMutedRef.current || ws.readyState !== 1) return;
            const b64 = float32ToPcm16Base64(e.inputBuffer.getChannelData(0));
            ws.send(JSON.stringify({ type: 'audio', data: b64 }));
          };

          // Stream JPEG camera frames at ~0.4 FPS (well below 1 FPS limit)
          if (mode === 'video') {
            const canvas = document.createElement('canvas');
            canvas.width = 480;
            canvas.height = 360;
            const ctx2d = canvas.getContext('2d');
            liveFrameTimerRef.current = window.setInterval(() => {
              if (!liveCamEnabledRef.current || ws.readyState !== 1 || !liveVideoElRef.current || !ctx2d) {
                return;
              }
              ctx2d.drawImage(liveVideoElRef.current, 0, 0, canvas.width, canvas.height);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
              const base64 = dataUrl.split(',')[1];
              if (base64) {
                ws.send(JSON.stringify({ type: 'video', data: base64 }));
              }
            }, 2500);
          }
        } else if (msg.type === 'audio' && typeof msg.data === 'string') {
          const floatData = pcm16Base64ToFloat32(msg.data);
          if (floatData.length === 0) return;
          const buffer = outputCtx.createBuffer(1, floatData.length, 24000);
          buffer.getChannelData(0).set(floatData);
          const node = outputCtx.createBufferSource();
          node.buffer = buffer;
          node.connect(outputCtx.destination);
          if (liveMixDestRef.current) {
            try {
              node.connect(liveMixDestRef.current);
            } catch {
              // ignore if destination closed
            }
          }
          const startAt = Math.max(outputCtx.currentTime, liveNextStartRef.current);
          node.start(startAt);
          liveNextStartRef.current = startAt + buffer.duration;
          liveActiveSourcesRef.current.push(node);
          node.onended = () => {
            liveActiveSourcesRef.current = liveActiveSourcesRef.current.filter((n) => n !== node);
          };
        } else if (msg.type === 'interrupted') {
          liveActiveSourcesRef.current.forEach((n) => {
            try {
              n.stop();
            } catch {
              // ignore
            }
          });
          liveActiveSourcesRef.current = [];
          liveNextStartRef.current = outputCtx.currentTime;
        } else if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
          appendLiveTranscriptLine('user', msg.text);
        } else if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
          appendLiveTranscriptLine('assistant', msg.text);
        } else if (msg.type === 'error') {
          setLiveError(String(msg.message || 'Canlı görüşme hatası.'));
          setLiveState('error');
        }
      };

      ws.onerror = () => {
        setLiveError('Canlı bağlantı kurulamadı.');
        setLiveState('error');
      };
    } catch (err) {
      stopLiveResources();
      setLiveError(
        err instanceof Error && err.message.toLowerCase().includes('denied')
          ? 'Mikrofon veya kamera izni reddedildi. Lütfen tarayıcı izinlerini kontrol edin.'
          : err instanceof Error
            ? err.message
            : 'Canlı görüşme başlatılamadı.'
      );
      setLiveState('error');
    }
  };

  useEffect(() => {
    if (liveModalMode === 'video' && liveVideoElRef.current && liveStreamRef.current) {
      liveVideoElRef.current.srcObject = liveStreamRef.current;
      void liveVideoElRef.current.play().catch(() => {
        // ignore autoplay warning
      });
    }
  }, [liveModalMode, liveState]);

  const finishAndSaveLiveCall = async () => {
    const mode = liveModalMode;
    if (!mode) return;
    setLiveState('saving');
    const finalDuration = liveDurationSec;

    // Wait briefly if a rollover is mid-stop
    if (liveRecRotatingRef.current) {
      await new Promise((r) => setTimeout(r, 350));
    }

    // Stop MediaRecorder cleanly, flushing final video/audio buffer
    const finalSegment = await new Promise<{ blob: Blob; mime: string } | null>((resolve) => {
      const rec = liveRecorderRef.current;
      const fallbackMime = normalizeMediaMime(rec?.mimeType || liveRecMimeRef.current, mode);
      if (!rec || rec.state === 'inactive') {
        resolve(
          liveRecChunksRef.current.length > 0
            ? { blob: new Blob(liveRecChunksRef.current, { type: fallbackMime }), mime: fallbackMime }
            : null
        );
        return;
      }
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        const cleanMime = normalizeMediaMime(rec.mimeType || fallbackMime, mode);
        resolve(
          liveRecChunksRef.current.length > 0
            ? { blob: new Blob(liveRecChunksRef.current, { type: cleanMime }), mime: cleanMime }
            : null
        );
      };
      const timer = window.setTimeout(finish, 2500);
      rec.onstop = () => {
        window.clearTimeout(timer);
        finish();
      };
      try {
        if (rec.state === 'recording') {
          try {
            rec.requestData();
          } catch {
            // some browsers skip requestData right before stop
          }
          rec.stop();
        } else {
          window.clearTimeout(timer);
          finish();
        }
      } catch {
        window.clearTimeout(timer);
        finish();
      }
    });
    liveRecorderRef.current = null;
    const allSegments = [
      ...liveRecSegmentsRef.current,
      ...(finalSegment && finalSegment.blob.size > 400 ? [finalSegment] : []),
    ];
    liveRecSegmentsRef.current = [];
    liveRecChunksRef.current = [];
    stopLiveResources();

    try {
      let thread = activeThread;
      if (!thread || thread.owner_uid !== currentUser.uid) {
        thread = await handleNewThread(mode);
      }
      if (thread) {
        const atts: FileAttachment[] = [];
        const skippedOversize: number[] = [];
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        for (let idx = 0; idx < allSegments.length; idx++) {
          const seg = allSegments[idx];
          if (seg.blob.size > 19.5 * 1024 * 1024) {
            skippedOversize.push(seg.blob.size);
            continue;
          }
          const ext = extensionForMime(seg.mime, mode);
          const partSuffix = allSegments.length > 1 ? `_parca${idx + 1}` : '';
          const fname = `${mode === 'video' ? 'goruntulu_gorusme' : 'sesli_gorusme'}_${stamp}${partSuffix}.${ext}`;
          const uploaded = await uploadAssistantBlob(currentUser, seg.blob, fname, seg.mime);
          atts.push(uploaded);
        }

        if (skippedOversize.length > 0) {
          setErrorMsg(
            `Bazı kayıt bölümleri 19.5 MB sınırını aştığı için yüklenemedi (${skippedOversize.map(formatMegabytes).join(', ')}).`
          );
        } else if (mode === 'video' && atts.length === 0) {
          setErrorMsg('Video kaydı yakalanamadı. Tarayıcı kamera/kayıt iznini kontrol edin.');
        }

        const transcriptLines = liveTranscriptRef.current.map((line) =>
          `${line.who === 'user' ? currentUser.full_name : profile.assistant_name}: ${line.text}`
        );
        const durLabel = finalDuration > 0 ? ` · ${formatCallDuration(finalDuration)}` : '';
        const mediaLabel =
          atts.length > 0
            ? mode === 'video'
              ? ` · Video + Ses (${atts.length} parça)`
              : ` · Ses (${atts.length} parça)`
            : '';
        const header = `[${mode === 'video' ? 'Görüntülü' : 'Sesli'} Görüşme Kaydı${durLabel}${mediaLabel}]`;
        const body = transcriptLines.length > 0 ? `${header}\n${transcriptLines.join('\n')}` : header;

        const savedMsg = await appendAssistantMessage(currentUser, thread, {
          role: 'user',
          content_text: body,
          input_mode: mode === 'video' ? 'video_live' : 'voice_live',
          attachment_ids: atts.map((a) => a.id),
          attachments: atts,
          threadMode: mode,
          nextMessageCount: thread.message_count + 1,
        });
        const nextThread = {
          ...thread,
          mode,
          message_count: thread.message_count + 1,
          last_message_preview: body.slice(0, 160),
        };
        setActiveThread(nextThread);
        setThreads((prev) => prev.map((t) => (t.id === nextThread.id ? nextThread : t)));
        setMessages((prev) =>
          mergeMessagesById(
            prev.filter((m) => m.thread_id === nextThread.id),
            [savedMsg]
          )
        );
        if (isQueen) void loadQueenOverview();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? `Görüşme kaydı kaydedilemedi: ${err.message}` : 'Görüşme kaydı kaydedilemedi.'
      );
    } finally {
      setLiveModalMode(null);
      setLiveState('connecting');
      setLiveDurationSec(0);
      setLiveRecBytes(0);
    }
  };

  useEffect(() => {
    return () => {
      stopLiveResources();
      ttsAudioRef.current?.pause();
    };
  }, []);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="border-b border-[#C4C9D4]/25 pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs text-[#E5E7EB] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Kişisel Akıllı Asistan · {profile.assistant_name}</span>
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-white mt-0.5">
            Asistan
          </h1>
          <p className="text-xs text-[#D1D5DB] mt-0.5">
            Yetki kapsamınız dahilinde işlem yapar, belge ve görsel kart oluşturur, sesli ve görüntülü sohbetlerinizi kalıcı olarak kaydeder.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setDraftName(profile.assistant_name);
              setDraftVoice(profile.voice_name);
              setDraftStyle(profile.persona_style || '');
              setSettingsOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#C4C9D4]/35 bg-[#0E0C12] text-white hover:border-white cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Asistan Ayarları</span>
          </button>
          <button
            type="button"
            onClick={() => void handleNewThread('text')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Yeni Sohbet</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="border border-rose-400/50 bg-[#0E0C12] rounded-xl px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-200 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 min-h-[640px]">
        {/* Sidebar: Threads & Archive & Queen Inspector */}
        <aside className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl flex flex-col overflow-hidden max-h-[760px]">
          <div className="p-2 border-b border-[#C4C9D4]/20 flex gap-1">
            <button
              type="button"
              onClick={() => {
                setSidebarTab('active');
                setInspectOwnerUid(null);
              }}
              className={`flex-1 py-1.5 text-[11px] font-medium rounded-lg cursor-pointer ${
                sidebarTab === 'active'
                  ? 'bg-[#EAECEF] text-[#09080C]'
                  : 'text-[#D1D5DB] hover:bg-[#070609]'
              }`}
            >
              Sohbetler
            </button>
            <button
              type="button"
              onClick={() => {
                setSidebarTab('archived');
                setInspectOwnerUid(null);
              }}
              className={`flex-1 py-1.5 text-[11px] font-medium rounded-lg cursor-pointer ${
                sidebarTab === 'archived'
                  ? 'bg-[#EAECEF] text-[#09080C]'
                  : 'text-[#D1D5DB] hover:bg-[#070609]'
              }`}
            >
              Arşiv
            </button>
            {isQueen && (
              <button
                type="button"
                onClick={() => {
                  setSidebarTab('queen');
                  void loadQueenOverview();
                }}
                className={`flex-1 py-1.5 text-[11px] font-medium rounded-lg cursor-pointer ${
                  sidebarTab === 'queen'
                    ? 'bg-[#EAECEF] text-[#09080C]'
                    : 'text-[#D1D5DB] hover:bg-[#070609]'
                }`}
              >
                Yetkililer
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {loadingThreads && (
              <div className="p-4 text-center text-xs text-[#B8BDC7] flex items-center justify-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Yükleniyor…</span>
              </div>
            )}

            {/* Queen Owner Directory */}
            {sidebarTab === 'queen' && isQueen && !inspectOwnerUid && (
              <div className="space-y-1.5">
                <div className="px-2 py-1 text-[10px] tracking-wider text-[#B8BDC7] uppercase flex items-center gap-1.5">
                  <ShieldCheck className="w-3 h-3" />
                  <span>Tüm Yetkili Görüşmeleri</span>
                </div>
                {queenOwners.length === 0 ? (
                  <div className="p-4 text-xs text-[#B8BDC7] text-center">
                    Henüz kayıtlı asistan sohbeti bulunmuyor.
                  </div>
                ) : (
                  queenOwners.map((owner) => (
                    <button
                      key={owner.uid}
                      type="button"
                      onClick={() => setInspectOwnerUid(owner.uid)}
                      className="w-full text-left p-2.5 rounded-lg border border-[#C4C9D4]/20 bg-[#070609] hover:border-white/60 transition-colors cursor-pointer space-y-0.5"
                    >
                      <div className="text-xs font-semibold text-white truncate">{owner.name}</div>
                      <div className="text-[11px] text-[#B8BDC7] truncate">
                        Asistan: {owner.assistantName} · {owner.threadCount} sohbet · {owner.messageCount} mesaj
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}

            {/* Back button inside Queen Owner Drilldown */}
            {sidebarTab === 'queen' && isQueen && inspectOwnerUid && (
              <button
                type="button"
                onClick={() => setInspectOwnerUid(null)}
                className="w-full text-left px-2.5 py-1.5 text-[11px] text-[#E5E7EB] border border-[#C4C9D4]/25 rounded-lg bg-[#070609] hover:border-white cursor-pointer mb-1"
              >
                ← Yetkili Listesine Dön
              </button>
            )}

            {/* Thread Items */}
            {!(sidebarTab === 'queen' && !inspectOwnerUid) &&
              visibleThreads.map((t) => {
                const selected = activeThread?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveThread(t)}
                    className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer space-y-1 ${
                      selected
                        ? 'bg-[#46034D] border-white/70 text-white'
                        : 'bg-[#070609] border-[#C4C9D4]/15 text-[#E5E7EB] hover:border-[#C4C9D4]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate flex items-center gap-1.5">
                        {t.mode === 'video' ? (
                          <Video className="w-3 h-3 shrink-0" />
                        ) : t.mode === 'voice' ? (
                          <Phone className="w-3 h-3 shrink-0" />
                        ) : (
                          <MessageSquare className="w-3 h-3 shrink-0" />
                        )}
                        <span className="truncate">{t.title}</span>
                      </span>
                      {t.is_archived === 1 && (
                        <Archive className="w-3 h-3 shrink-0 text-[#B8BDC7]" />
                      )}
                    </div>
                    {t.last_message_preview && (
                      <div className="text-[11px] text-[#B8BDC7] truncate">
                        {t.last_message_preview}
                      </div>
                    )}
                    <div className="text-[10px] text-[#9CA3AF] font-mono tabular-nums">
                      {t.message_count} mesaj · {formatDateTime(t.updated_at || t.created_at)}
                    </div>
                  </button>
                );
              })}

            {!loadingThreads &&
              !(sidebarTab === 'queen' && !inspectOwnerUid) &&
              visibleThreads.length === 0 && (
                <div className="p-6 text-center text-xs text-[#B8BDC7]">
                  {sidebarTab === 'archived'
                    ? 'Arşivlenmiş sohbet bulunmuyor.'
                    : 'Henüz sohbet yok. Yeni bir sohbet başlatın.'}
                </div>
              )}
          </div>
        </aside>

        {/* Main Conversation Area */}
        <section className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl flex flex-col overflow-hidden max-h-[760px]">
          {/* Thread Header */}
          <div className="px-4 py-3 border-b border-[#C4C9D4]/20 bg-[#070609] flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              {isInspectingOther && activeThread && (
                <div className="text-[10px] text-amber-200 flex items-center gap-1 mb-0.5">
                  <Users className="w-3 h-3" />
                  <span>Salt Okunur Denetim · Sahibi: {activeThread.owner_name}</span>
                </div>
              )}
              {editingTitle && !isInspectingOther ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleRenameSubmit();
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    autoFocus
                    onBlur={() => void handleRenameSubmit()}
                    className="bg-[#0E0C12] border border-[#C4C9D4]/50 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-white w-full max-w-xs"
                  />
                </form>
              ) : (
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="font-serif text-lg font-semibold text-white truncate">
                    {activeThread ? activeThread.title : `${profile.assistant_name} ile Yeni Sohbet`}
                  </h2>
                  {activeThread && !isInspectingOther && (
                    <button
                      type="button"
                      onClick={() => {
                        setTitleDraft(activeThread.title);
                        setEditingTitle(true);
                      }}
                      title="Sohbet adını değiştir"
                      className="p-1 text-[#B8BDC7] hover:text-white cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {!isInspectingOther && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void startLiveCall('voice')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white hover:border-white cursor-pointer"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sesli Sohbet</span>
                </button>
                <button
                  type="button"
                  onClick={() => void startLiveCall('video')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white hover:border-white cursor-pointer"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Görüntülü Sohbet</span>
                </button>
                {activeThread && (
                  <button
                    type="button"
                    onClick={() => void handleToggleArchive()}
                    title={activeThread.is_archived === 1 ? 'Arşivden çıkar' : 'Arşivle'}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-[#E5E7EB] hover:border-white cursor-pointer"
                  >
                    {activeThread.is_archived === 1 ? (
                      <ArchiveRestore className="w-3.5 h-3.5" />
                    ) : (
                      <Archive className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden sm:inline">
                      {activeThread.is_archived === 1 ? 'Arşivden Çıkar' : 'Arşivle'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Messages Stream */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {loadingMessages && (
              <div className="flex items-center justify-center gap-2 text-xs text-[#B8BDC7] py-10">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Sohbet geçmişi yükleniyor…</span>
              </div>
            )}

            {!loadingMessages && messages.length === 0 && (
              <div className="max-w-lg mx-auto text-center py-14 space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-[#46034D] border border-[#C4C9D4]/35 flex items-center justify-center mx-auto">
                  <Sparkles className="w-6 h-6 text-white" />
                </div>
                <div className="font-serif text-xl text-white">
                  Merhaba {currentUser.full_name}, ben {profile.assistant_name}.
                </div>
                <p className="text-xs text-[#D1D5DB] leading-relaxed">
                  Portal içindeki yetkinize uygun tüm verileri ve canlı internet kaynaklarını (verdiğiniz bağlantılar ile herkese açık TikTok/Instagram içerikleri dahil) inceleyebilir, bulduğum bilgileri portala aktarabilir, Türkçe PDF belgeleri ve görsel kartlar hazırlayabilirim. İsterseniz sesli yazabilir ya da canlı sesli/görüntülü görüşme başlatabilirsiniz.
                </p>
                {!isInspectingOther && (
                  <div className="flex flex-wrap justify-center gap-2 pt-2">
                    {[
                      'Bu ayki özet durumumu anlat',
                      'Güncel TikTok ve Instagram trendlerini araştırıp Notlarım\'a kaydet',
                      'Bu ayki verilerimle bir PDF rapor hazırla',
                      'Görsel performans özet kartı oluştur',
                    ].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => setInputText(prompt)}
                        className="px-3 py-1.5 text-[11px] rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-[#E5E7EB] hover:border-white cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              const parsed = !isUser
                ? parseSourcesBlock(msg.content_text)
                : { cleanText: msg.content_text, sources: [] as WebSourceItem[] };
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1.5`}
                >
                  <div className="text-[10px] text-[#B8BDC7] px-1">
                    {isUser
                      ? isInspectingOther && activeThread
                        ? activeThread.owner_name
                        : currentUser.full_name
                      : profile.assistant_name}{' '}
                    · <span className="font-mono">{formatDateTime(msg.created_at)}</span>
                    {msg.input_mode === 'voice_live' && ' · Sesli Görüşme Kaydı'}
                    {msg.input_mode === 'video_live' && ' · Görüntülü Görüşme Kaydı'}
                    {msg.input_mode === 'voice_dictation' && ' · Sesli Yazım'}
                  </div>

                  <div
                    className={`max-w-[88%] sm:max-w-[78%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words border ${
                      isUser
                        ? 'bg-[#46034D] border-[#C4C9D4]/35 text-white'
                        : 'bg-[#070609] border-[#C4C9D4]/25 text-[#F3F4F6]'
                    }`}
                  >
                    {parsed.cleanText}
                  </div>

                  {/* Grounded Web Sources */}
                  {parsed.sources.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 max-w-[88%] sm:max-w-[78%]">
                      {parsed.sources.map((src, sIdx) => {
                        let host = src.url;
                        try {
                          host = new URL(src.url).hostname.replace(/^www\./, '');
                        } catch {
                          // fallback
                        }
                        return (
                          <a
                            key={`${msg.id}_src_${sIdx}`}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#C4C9D4]/30 bg-[#070609] hover:border-white text-[11px] text-[#E5E7EB] max-w-full"
                          >
                            <Globe className="w-3 h-3 shrink-0 text-[#D1D5DB]" />
                            <span className="truncate max-w-[240px]">{src.title || host}</span>
                            <ExternalLink className="w-3 h-3 shrink-0 text-[#9CA3AF]" />
                          </a>
                        );
                      })}
                    </div>
                  )}

                  {/* Tool Action Badges */}
                  {Array.isArray(msg.tool_actions) && msg.tool_actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 max-w-[88%] sm:max-w-[78%]">
                      {msg.tool_actions.map((act, idx) => (
                        <div
                          key={`${msg.id}_act_${idx}`}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] ${
                            act.ok
                              ? 'border-emerald-400/40 bg-emerald-950/40 text-emerald-200'
                              : 'border-rose-400/40 bg-rose-950/40 text-rose-200'
                          }`}
                        >
                          {act.ok ? (
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                          ) : (
                            <AlertCircle className="w-3 h-3 shrink-0" />
                          )}
                          <span>{act.summary}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Attachments / Generated Files / Recordings */}
                  {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                    <div className="space-y-2 max-w-[88%] sm:max-w-[78%]">
                      {msg.attachments.map((att) => (
                        <AttachmentPreview key={att.id} file={att} />
                      ))}
                    </div>
                  )}

                  {/* TTS Playback Button on Assistant Replies */}
                  {!isUser && msg.content_text.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handlePlayTts(msg)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] text-[#D1D5DB] hover:text-white cursor-pointer"
                    >
                      {playingMsgId === msg.id ? (
                        <>
                          <Square className="w-3 h-3 fill-current" />
                          <span>Durdur</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3 h-3" />
                          <span>Sesli Dinle</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              );
            })}

            {sending && (
              <div className="flex items-center gap-2 text-xs text-[#E5E7EB] px-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{statusNote || `${profile.assistant_name} yanıt hazırlıyor…`}</span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Composer */}
          {!isInspectingOther ? (
            <div className="p-3 border-t border-[#C4C9D4]/20 bg-[#070609] space-y-2">
              {pendingFiles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pendingFiles.map((f, idx) => (
                    <div
                      key={`${f.name}_${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0E0C12] border border-[#C4C9D4]/30 text-[11px] text-[#E5E7EB]"
                    >
                      <span className="max-w-[180px] truncate">{f.name}</span>
                      <button
                        type="button"
                        onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#B8BDC7] hover:text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-end gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    setPendingFiles((prev) => [...prev, ...files].slice(0, 5));
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Fotoğraf veya belge ekle"
                  className="p-2.5 rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-[#E5E7EB] hover:border-white cursor-pointer shrink-0"
                >
                  <Paperclip className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleDictation()}
                  disabled={transcribing}
                  title={dictating ? 'Kaydı durdur ve yazıya dök' : 'Sesli yazma başlat'}
                  className={`p-2.5 rounded-lg border cursor-pointer shrink-0 ${
                    dictating
                      ? 'border-rose-400 bg-rose-900/60 text-white'
                      : 'border-[#C4C9D4]/30 bg-[#0E0C12] text-[#E5E7EB] hover:border-white'
                  }`}
                >
                  {transcribing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : dictating ? (
                    <Square className="w-4 h-4 fill-current" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>

                <textarea
                  rows={1}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendMessage(dictating ? 'voice_dictation' : 'text');
                    }
                  }}
                  placeholder={`${profile.assistant_name}'e yazın veya bir işlem talimatı verin…`}
                  className="flex-1 resize-none rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] px-3.5 py-2.5 text-sm text-white placeholder-[#9CA3AF] focus:outline-none focus:border-white max-h-36"
                />

                <button
                  type="button"
                  disabled={sending || (!inputText.trim() && pendingFiles.length === 0)}
                  onClick={() => void handleSendMessage('text')}
                  className="inline-flex items-center justify-center p-2.5 rounded-lg bg-[#EAECEF] hover:bg-white disabled:opacity-50 text-[#09080C] border border-white cursor-pointer shrink-0"
                >
                  {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                </button>
              </div>
              <div className="text-[10px] text-[#9CA3AF] px-1">
                Güvenlik gereği tüm mesajlar ve görüşme kayıtları kalıcı olarak saklanır, silinemez.
              </div>
            </div>
          ) : (
            <div className="p-3 border-t border-[#C4C9D4]/20 bg-[#070609] text-center text-xs text-amber-200">
              Cadıların Kraliçesi salt okunur denetim modundasınız. Bu sohbete müdahale edilemez ve silinemez.
            </div>
          )}
        </section>
      </div>

      {/* Assistant Settings Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSettings}
            className="w-full max-w-md border border-[#C4C9D4]/35 bg-[#0E0C12] rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-xl font-semibold text-white">Asistan Ayarları</h3>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="text-[#B8BDC7] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#E5E7EB]">Asistanınızın İsmi</label>
              <input
                type="text"
                required
                maxLength={60}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="Örn. Aylin, Deniz, Mira..."
                className="w-full rounded-lg border border-[#C4C9D4]/35 bg-[#070609] px-3 py-2 text-sm text-white focus:outline-none focus:border-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#E5E7EB]">Ses Tonu (Sesli Yanıt & Canlı Görüşme)</label>
              <select
                value={draftVoice}
                onChange={(e) => setDraftVoice(e.target.value)}
                className="w-full rounded-lg border border-[#C4C9D4]/35 bg-[#070609] px-3 py-2 text-sm text-white focus:outline-none focus:border-white"
              >
                {ASSISTANT_VOICE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-[#E5E7EB]">Konuşma Tarzı / Özel Talimat (İsteğe Bağlı)</label>
              <textarea
                rows={3}
                maxLength={400}
                value={draftStyle}
                onChange={(e) => setDraftStyle(e.target.value)}
                placeholder="Örn. Kısa ve net cevaplar ver, bana ismimle hitap et..."
                className="w-full rounded-lg border border-[#C4C9D4]/35 bg-[#070609] px-3 py-2 text-sm text-white focus:outline-none focus:border-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 text-[#E5E7EB] hover:border-white cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
              >
                {savingSettings ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Live Voice / Video Call Modal */}
      {liveModalMode && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl border border-[#C4C9D4]/40 bg-[#0E0C12] rounded-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-3.5 bg-[#46034D] border-b border-[#C4C9D4]/25 flex items-center justify-between">
              <div>
                <div className="font-serif text-lg font-semibold text-white">
                  {profile.assistant_name} · {liveModalMode === 'video' ? 'Görüntülü Görüşme' : 'Sesli Görüşme'}
                </div>
                <div className="text-[11px] text-[#E5E7EB] font-mono tabular-nums">
                  {liveState === 'connecting' && `Bağlantı kuruluyor… · Kayıt aktif (${formatCallDuration(liveDurationSec)})`}
                  {liveState === 'ready' &&
                    `${liveModalMode === 'video' ? 'Video + ses kaydediliyor' : 'Ses kaydediliyor'} · ${formatCallDuration(liveDurationSec)}${liveRecBytes > 0 ? ` · ${formatMegabytes(liveRecBytes)}` : ''}`}
                  {liveState === 'saving' && 'Video/ses kaydı ve konuşma dökümü kalıcı olarak kaydediliyor…'}
                  {liveState === 'error' && `Bağlantı hatası · Kayıt süresi ${formatCallDuration(liveDurationSec)}`}
                </div>
              </div>
              <Sparkles className="w-5 h-5 text-white" />
            </div>

            <div className="p-5 flex-1 overflow-y-auto space-y-4">
              {liveError && (
                <div className="border border-rose-400/50 bg-rose-950/50 rounded-lg p-3 text-xs text-rose-200">
                  {liveError}
                </div>
              )}

              {liveModalMode === 'video' ? (
                <div className="relative rounded-xl overflow-hidden bg-black border border-[#C4C9D4]/25 aspect-video">
                  <video
                    ref={liveVideoElRef}
                    autoPlay
                    muted
                    playsInline
                    className={`w-full h-full object-cover ${liveCamEnabled ? '' : 'opacity-20'}`}
                  />
                  {liveState !== 'saving' && (
                    <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/70 border border-rose-400/50 text-[10px] font-mono font-semibold text-white">
                      <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                      <span>VİDEO KAYIT · {formatCallDuration(liveDurationSec)}</span>
                    </div>
                  )}
                  {!liveCamEnabled && (
                    <div className="absolute inset-0 flex items-center justify-center text-xs text-[#D1D5DB]">
                      Kamera kapalı
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-10 flex flex-col items-center justify-center gap-3">
                  <div
                    className={`w-24 h-24 rounded-full bg-[#46034D] border-2 border-[#C4C9D4]/50 flex items-center justify-center ${
                      liveState === 'ready' ? 'animate-pulse' : ''
                    }`}
                  >
                    <Sparkles className="w-10 h-10 text-white" />
                  </div>
                  <div className="text-xs text-[#D1D5DB]">
                    {liveState === 'ready'
                      ? `${profile.assistant_name} sizi dinliyor…`
                      : liveState === 'saving'
                        ? 'Kaydediliyor…'
                        : 'Bağlanılıyor…'}
                  </div>
                </div>
              )}

              {/* Live Transcript */}
              <div className="border border-[#C4C9D4]/20 bg-[#070609] rounded-xl p-3 max-h-44 overflow-y-auto space-y-2 text-xs">
                <div className="text-[10px] tracking-wider uppercase text-[#9CA3AF]">
                  Canlı Konuşma Dökümü
                </div>
                {liveTranscript.length === 0 ? (
                  <div className="text-[#9CA3AF]">Konuşmaya başladığınızda döküm burada görünecek.</div>
                ) : (
                  liveTranscript.map((line, idx) => (
                    <div key={idx} className="text-[#F3F4F6]">
                      <span className="font-semibold text-white">
                        {line.who === 'user' ? currentUser.full_name : profile.assistant_name}:
                      </span>{' '}
                      {line.text}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="px-5 py-4 bg-[#070609] border-t border-[#C4C9D4]/20 flex items-center justify-center gap-3">
              <button
                type="button"
                disabled={liveState === 'saving'}
                onClick={() => setLiveMicMuted((m) => !m)}
                className={`p-3 rounded-full border cursor-pointer ${
                  liveMicMuted
                    ? 'bg-rose-900/70 border-rose-400 text-white'
                    : 'bg-[#0E0C12] border-[#C4C9D4]/40 text-white hover:border-white'
                }`}
                title={liveMicMuted ? 'Mikrofonu aç' : 'Mikrofonu kapat'}
              >
                {liveMicMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>

              {liveModalMode === 'video' && (
                <button
                  type="button"
                  disabled={liveState === 'saving'}
                  onClick={() => setLiveCamEnabled((c) => !c)}
                  className={`p-3 rounded-full border cursor-pointer ${
                    !liveCamEnabled
                      ? 'bg-rose-900/70 border-rose-400 text-white'
                      : 'bg-[#0E0C12] border-[#C4C9D4]/40 text-white hover:border-white'
                  }`}
                  title={liveCamEnabled ? 'Kamerayı kapat' : 'Kamerayı aç'}
                >
                  {liveCamEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                </button>
              )}

              <button
                type="button"
                disabled={liveState === 'saving'}
                onClick={() => void finishAndSaveLiveCall()}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-rose-700 hover:bg-rose-600 text-white text-xs font-semibold border border-rose-300/40 cursor-pointer"
              >
                {liveState === 'saving' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <PhoneOff className="w-4 h-4" />
                )}
                <span>Görüşmeyi Bitir ve Kaydet</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
