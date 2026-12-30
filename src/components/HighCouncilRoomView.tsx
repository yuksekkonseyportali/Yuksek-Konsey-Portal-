import {
  Archive,
  BarChart3,
  Calendar,
  Check,
  CheckSquare,
  ClipboardList,
  Clock,
  Copy,
  Download,
  FileAudio,
  FileText,
  Headphones,
  ListChecks,
  Loader2,
  MessageSquareText,
  Mic,
  MicOff,
  Paperclip,
  Pencil,
  PhoneCall,
  PhoneOff,
  Plus,
  Search,
  Send,
  Shield,
  Sparkles,
  Target,
  Undo2,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addMeetingTranscriptEntry,
  buildDefaultMeetingTitle,
  checkServerFfmpegAvailable,
  cleanupAudioSession,
  createHcMeeting,
  encodeBlobToAudioClipsForAi,
  encodeVoiceInstructionBlobToWav,
  exportHcAiReportPdf,
  exportHcMeetingPdf,
  exportSessionAiClips,
  fetchMergedSessionAudioBlob,
  formatClockLabel,
  formatDurationClock,
  formatTimeHMS,
  formatTurkishMonthLabel,
  generateHcMeetingAiReport,
  listHcMeetings,
  listHcMembers,
  listMeetingTranscripts,
  mergeAudioAttachmentsToWavFallback,
  prepareFullMeetingAudioSession,
  reviseHcMeetingAiReport,
  reviseHcTranscriptWithAudio,
  sendHcMessage,
  subscribeHcMeetings,
  subscribeHcMessages,
  subscribeMeetingTranscripts,
  transcribeAudioBlobToText,
  transcribeFullSessionToText,
  transcribeHcAudioTurn,
  type AiAudioClip,
  type FullAudioSessionInfo,
  updateHcMeeting,
  uploadHcBlob,
  uploadHcFiles,
  upsertHcMember,
} from '../lib/highCouncilClient';
import {
  fetchFileBlob,
  fetchFileObjectUrl,
  formatDateTime,
  getFreshIdToken,
  isFullViewerUser,
} from '../lib/portalStore';
import type {
  DirectoryUser,
  FileAttachment,
  HighCouncilMeeting,
  HighCouncilRoomMember,
  HighCouncilRoomMessage,
  HighCouncilTranscriptEntry,
  MeetingAiReport,
  PortalUser,
} from '../types/portal';

interface HighCouncilRoomViewProps {
  currentUser: PortalUser;
  directory: DirectoryUser[];
  initialTab?: 'room' | 'history';
  hideInnerTabs?: boolean;
}

interface OnlinePresenceUser {
  uid: string;
  full_name: string;
  role_title: string;
  inCall: boolean;
}

interface CallParticipant {
  connId: string;
  uid: string;
  full_name: string;
  role_title: string;
  muted: boolean;
  speaking: boolean;
}

const RTC_CONFIG: RTCConfiguration = {
  iceCandidatePoolSize: 4,
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

const MAX_AUDIO_SEGMENT_BYTES = 10 * 1024 * 1024;
const AUDIO_BITRATE = 48_000;
const RELAY_SAMPLE_RATE = 16_000;
const VAD_THRESHOLD = 0.016;
const VAD_SILENCE_STOP_MS = 1350;
const VAD_MAX_TURN_MS = 18_000;
const VAD_PRE_ROLL_MAX_SAMPLES = Math.round(RELAY_SAMPLE_RATE * 0.65);

function downsampleTo16kInt16(input: Float32Array, inputSampleRate: number): Int16Array {
  if (!input.length) return new Int16Array(0);
  if (inputSampleRate === RELAY_SAMPLE_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / RELAY_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[idx] || 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] || s0;
    const interpolated = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-1, Math.min(1, interpolated));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function int16ToBase64(samples: Int16Array): string {
  return bytesToBase64(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength));
}

function base64ToFloat32(b64: string): Float32Array<ArrayBuffer> {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

function encodeWavBase64(chunks: Int16Array[], sampleRate = RELAY_SAMPLE_RATE): string {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;
  if (totalSamples < Math.floor(sampleRate * 0.25)) return '';

  const dataByteLen = totalSamples * 2;
  const buf = new ArrayBuffer(44 + dataByteLen);
  const view = new DataView(buf);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLen, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(offset, chunk[i], true);
      offset += 2;
    }
  }
  return bytesToBase64(new Uint8Array(buf));
}

function pickAudioMimeType(): { mimeType: string; ext: string } {
  const candidates = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
  ];
  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    }
  }
  return { mimeType: '', ext: 'webm' };
}

function normalizeAudioMime(rawMime: string): { mimeType: string; ext: string } {
  const base = (rawMime || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (base.includes('mp4') || base.includes('m4a')) return { mimeType: 'audio/mp4', ext: 'm4a' };
  if (base.includes('ogg')) return { mimeType: 'audio/ogg', ext: 'ogg' };
  return { mimeType: 'audio/webm', ext: 'webm' };
}

function formatBytesShort(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'dosya';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function HcAudioPlayer({
  attachment,
  segmentIndex,
  segmentTotal,
  probedDurationSec,
  onTranscribeAndReport,
  aiBusy = false,
  aiDisabled = false,
}: {
  attachment: FileAttachment;
  segmentIndex?: number;
  segmentTotal?: number;
  probedDurationSec?: number;
  onTranscribeAndReport?: () => void;
  aiBusy?: boolean;
  aiDisabled?: boolean;
}) {
  const [url, setUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [err, setErr] = useState('');
  const isMulti = (segmentTotal || 1) > 1;

  const handleLoad = async () => {
    if (url || loading) return;
    setLoading(true);
    setErr('');
    try {
      const objUrl = await fetchFileObjectUrl(attachment.id);
      setUrl(objUrl);
    } catch {
      setErr('Ses kaydı yüklenemedi.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    setErr('');
    try {
      const { meta, blob } = await fetchFileBlob(attachment.id);
      const safeName = meta.original_name || attachment.original_name || 'yuksek-konsey-ses.webm';
      triggerDownload(blob, safeName);
    } catch {
      setErr('Ses dosyası indirilemedi.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="rounded-lg border border-[#C4C9D4]/20 bg-[#070609]/80 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs text-[#EAECEF]">
          <FileAudio className="h-3.5 w-3.5 shrink-0 text-[#C4C9D4]" />
          {isMulti && segmentIndex !== undefined && (
            <span className="shrink-0 rounded border border-[#C4C9D4]/25 bg-[#0E0C12] px-1.5 py-0.5 font-mono text-[10px] text-[#C4C9D4]">
              Bölüm {segmentIndex + 1}/{segmentTotal}
            </span>
          )}
          <span className="truncate font-medium">{attachment.original_name}</span>
          <span className="shrink-0 font-mono text-[11px] text-[#9A9FA8] tabular-nums">
            · {formatBytesShort(attachment.size_bytes)}
            {probedDurationSec && probedDurationSec > 0 ? ` · ${formatTimeHMS(probedDurationSec)}` : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!url && (
            <button
              type="button"
              onClick={handleLoad}
              disabled={loading}
              className="rounded border border-[#C4C9D4]/25 px-2.5 py-1 text-[11px] font-medium text-[#EAECEF] transition hover:bg-[#46034D]/60 disabled:opacity-50"
            >
              {loading ? 'Yükleniyor...' : isMulti ? 'Bölümü Dinle' : 'Dinle'}
            </button>
          )}
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className="inline-flex items-center gap-1 rounded border border-[#C4C9D4]/25 px-2.5 py-1 text-[11px] font-medium text-[#C4C9D4] transition hover:bg-[#191522] hover:text-white disabled:opacity-50"
          >
            <Download className="h-3 w-3" />
            {downloading ? 'İniyor...' : isMulti ? 'Bölümü İndir' : 'Ham Dosya'}
          </button>
          {onTranscribeAndReport && (
            <button
              type="button"
              onClick={onTranscribeAndReport}
              disabled={aiDisabled || aiBusy}
              className="inline-flex items-center gap-1 rounded border border-[#C4C9D4]/30 bg-[#46034D]/80 px-2.5 py-1 text-[11px] font-semibold text-[#EAECEF] transition hover:bg-[#680571] disabled:opacity-50"
            >
              {aiBusy ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              {aiBusy ? 'İşleniyor...' : isMulti ? 'Sadece Bu Bölümü Çevir' : 'Metne Çevir ve Rapor Oluştur'}
            </button>
          )}
        </div>
      </div>
      {url && (
        <audio
          controls
          preload="metadata"
          src={url}
          className="mt-2 h-9 w-full accent-[#680571]"
        />
      )}
      {err && <p className="mt-1 text-[11px] text-rose-300">{err}</p>}
    </div>
  );
}

export default function HighCouncilRoomView({
  currentUser,
  directory,
  initialTab = 'room',
  hideInnerTabs = false,
}: HighCouncilRoomViewProps) {
  const canManageMembers = isFullViewerUser(currentUser);
  const [innerTab, setInnerTab] = useState<'room' | 'history'>(initialTab);

  useEffect(() => {
    setInnerTab(initialTab);
  }, [initialTab]);

  // Data state
  const [messages, setMessages] = useState<HighCouncilRoomMessage[]>([]);
  const [meetings, setMeetings] = useState<HighCouncilMeeting[]>([]);
  const [meetingsLoading, setMeetingsLoading] = useState(true);
  const [meetingsError, setMeetingsError] = useState('');
  const [members, setMembers] = useState<HighCouncilRoomMember[]>([]);
  const [showMemberModal, setShowMemberModal] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberBusyUid, setMemberBusyUid] = useState('');

  // Chat composer
  const [draftMsg, setDraftMsg] = useState('');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [sendingMsg, setSendingMsg] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Toast / notice
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const flash = useCallback((type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  // Presence & WebSocket signaling state
  const [wsConnected, setWsConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<OnlinePresenceUser[]>([]);
  const [serverActiveMeetingId, setServerActiveMeetingId] = useState<string | null>(null);
  const [serverActiveMeetingTitle, setServerActiveMeetingTitle] = useState<string | null>(null);
  const [callParticipants, setCallParticipants] = useState<CallParticipant[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const myConnIdRef = useRef<string>('');
  const reconnectTimerRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);

  // Active call state
  const [inCall, setInCall] = useState(false);
  const [activeMeeting, setActiveMeeting] = useState<HighCouncilMeeting | null>(null);
  const [customMeetingTitle, setCustomMeetingTitle] = useState('');
  const [isMuted, setIsMuted] = useState(false);
  const [callElapsedSec, setCallElapsedSec] = useState(0);
  const [callBusy, setCallBusy] = useState(false);
  const [liveTranscripts, setLiveTranscripts] = useState<HighCouncilTranscriptEntry[]>([]);
  const [manualNoteDraft, setManualNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [recordingBytes, setRecordingBytes] = useState(0);
  const [recordingSegmentsSaved, setRecordingSegmentsSaved] = useState(0);
  const [transcribingNow, setTranscribingNow] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [peerAudioModes, setPeerAudioModes] = useState<Record<string, 'p2p' | 'relay' | 'connecting'>>({});

  // Refs for WebRTC + WS Live PCM Relay + Mixed Audio Recording + Verbatim WAV VAD
  const inCallRef = useRef(false);
  const isMutedRef = useRef(false);
  const activeMeetingRef = useRef<HighCouncilMeeting | null>(null);
  const callParticipantsRef = useRef<CallParticipant[]>([]);
  const pendingJoinRef = useRef<{ meetingId: string; title: string; muted: boolean } | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localGainRef = useRef<GainNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mixDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const silentSinkRef = useRef<GainNode | null>(null);
  const peerConnsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const restartTimersRef = useRef<Map<string, number>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const remoteAudioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const remoteSourcesRef = useRef<Map<string, MediaStreamAudioSourceNode>>(new Map());
  const relayCursorRef = useRef<Map<string, number>>(new Map());
  const lastMicUiMsRef = useRef(0);
  const mixedRecorderRef = useRef<MediaRecorder | null>(null);
  const mixedChunksRef = useRef<Blob[]>([]);
  const mixedMimeRef = useRef<{ mimeType: string; ext: string }>({ mimeType: 'audio/webm', ext: 'webm' });
  const segmentBytesRef = useRef(0);
  const segmentIndexRef = useRef(1);
  const uploadedAudioIdsRef = useRef<string[]>([]);
  const uploadChainRef = useRef<Promise<string[]>>(Promise.resolve([]));
  const rollingOverRef = useRef(false);
  const callStartedAtMsRef = useRef(0);
  const seenParticipantNamesRef = useRef<Set<string>>(new Set());

  // Lossless 16kHz PCM VAD refs (with 650ms pre-roll so first syllables are never clipped)
  const vadPreRollRef = useRef<Int16Array[]>([]);
  const vadPreRollSamplesRef = useRef(0);
  const vadTurnChunksRef = useRef<Int16Array[]>([]);
  const vadSpeakingRef = useRef(false);
  const vadSpeechStartMsRef = useRef(0);
  const vadLastLoudMsRef = useRef(0);
  const vadLoudStreakRef = useRef(0);
  const vadTurnStartedLabelRef = useRef('');

  // History view state
  const [historyMonth, setHistoryMonth] = useState('all');
  const [historySearch, setHistorySearch] = useState('');
  const [expandedMeetingId, setExpandedMeetingId] = useState<string>('');
  const [historyTranscripts, setHistoryTranscripts] = useState<Record<string, HighCouncilTranscriptEntry[]>>({});
  const [loadingTranscriptId, setLoadingTranscriptId] = useState('');
  const [exportingPdfId, setExportingPdfId] = useState('');
  const [editingSummaryId, setEditingSummaryId] = useState('');
  const [summaryDraft, setSummaryDraft] = useState('');
  const [savingSummary, setSavingSummary] = useState(false);

  // One-click AI recording transcription & meeting report state
  const [aiReports, setAiReports] = useState<Record<string, MeetingAiReport>>({});
  const [aiReportHistory, setAiReportHistory] = useState<Record<string, MeetingAiReport[]>>({});
  const [aiEditDrafts, setAiEditDrafts] = useState<Record<string, string>>({});
  const [aiRevisingMeetingId, setAiRevisingMeetingId] = useState('');
  const [aiTranscriptTexts, setAiTranscriptTexts] = useState<Record<string, string>>({});
  const [aiBusyMeetingId, setAiBusyMeetingId] = useState('');
  const [aiProgressText, setAiProgressText] = useState('');
  const [aiIncludeTranscriptPdf, setAiIncludeTranscriptPdf] = useState<Record<string, boolean>>({});
  const [aiShowTranscriptId, setAiShowTranscriptId] = useState('');
  const [aiExportingReportId, setAiExportingReportId] = useState('');
  const [aiSavingReportSummaryId, setAiSavingReportSummaryId] = useState('');

  // Multimodal transcript + audio re-listening edit state (standalone + end of transcript text)
  const [aiEditorOpenMap, setAiEditorOpenMap] = useState<Record<string, boolean>>({});
  const [aiTranscriptEditDrafts, setAiTranscriptEditDrafts] = useState<Record<string, string>>({});
  const [aiTranscriptHistory, setAiTranscriptHistory] = useState<
    Record<string, Array<{ text: string; report?: MeetingAiReport }>>
  >({});
  const [aiTranscriptEditNotes, setAiTranscriptEditNotes] = useState<
    Record<string, { note: string; listenedCount: number }>
  >({});
  const [aiTranscriptBusyId, setAiTranscriptBusyId] = useState('');
  const [aiTranscriptProgress, setAiTranscriptProgress] = useState('');
  const [aiTranscriptUseAudio, setAiTranscriptUseAudio] = useState<Record<string, boolean>>({});
  const [aiTranscriptSyncReport, setAiTranscriptSyncReport] = useState<Record<string, boolean>>({});
  const [aiTranscriptAudioTarget, setAiTranscriptAudioTarget] = useState<Record<string, string>>({});
  const [aiDictatingMeetingId, setAiDictatingMeetingId] = useState('');
  const [aiDictateTranscribingId, setAiDictateTranscribingId] = useState('');
  const audioClipCacheRef = useRef<Map<string, AiAudioClip[]>>(new Map());
  const fullAudioSessionRef = useRef<Map<string, FullAudioSessionInfo>>(new Map());
  const [mergedAudioUrlMap, setMergedAudioUrlMap] = useState<Record<string, string>>({});
  const [mergedAudioInfoMap, setMergedAudioInfoMap] = useState<
    Record<string, { totalDurationSec: number; mergedSizeBytes: number; segmentDurations: Record<string, number> }>
  >({});
  const [mergedAudioBusyMap, setMergedAudioBusyMap] = useState<Record<string, 'play' | 'download' | ''>>({});
  const [mergedAudioProgressMap, setMergedAudioProgressMap] = useState<Record<string, string>>({});
  const dictateRecorderRef = useRef<MediaRecorder | null>(null);
  const dictateStreamRef = useRef<MediaStream | null>(null);
  const dictateChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      if (inCallRef.current && mixedChunksRef.current.length > 0) {
        ev.preventDefault();
        ev.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (dictateRecorderRef.current && dictateRecorderRef.current.state !== 'inactive') {
        try {
          dictateRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      dictateStreamRef.current?.getTracks().forEach((t) => t.stop());
      dictateStreamRef.current = null;
      fullAudioSessionRef.current.forEach((sess) => {
        void cleanupAudioSession(sess.sessionId);
      });
      fullAudioSessionRef.current.clear();
    };
  }, []);

  useEffect(() => {
    inCallRef.current = inCall;
  }, [inCall]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    activeMeetingRef.current = activeMeeting;
  }, [activeMeeting]);

  useEffect(() => {
    callParticipantsRef.current = callParticipants;
  }, [callParticipants]);

  const sendWs = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  // Load allowlist members for managers
  const refreshMembers = useCallback(async () => {
    if (!canManageMembers) return;
    try {
      const list = await listHcMembers();
      setMembers(list);
    } catch {
      // ignore transient error
    }
  }, [canManageMembers]);

  useEffect(() => {
    void refreshMembers();
  }, [refreshMembers]);

  const refreshMeetingsFallback = useCallback(async (showToast = false) => {
    setMeetingsLoading(true);
    setMeetingsError('');
    try {
      const list = await listHcMeetings();
      setMeetings(list);
      if (showToast) {
        flash('ok', `${list.length} toplantı kaydı yenilendi.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Toplantı geçmişi alınamadı.';
      setMeetingsError(msg);
      if (showToast) flash('err', msg);
    } finally {
      setMeetingsLoading(false);
    }
  }, [flash]);

  // Subscribe to messages & meetings
  useEffect(() => {
    setMeetingsLoading(true);
    setMeetingsError('');
    const unsubMsg = subscribeHcMessages(
      (rows) => setMessages(rows),
      (err) => flash('err', `Yüksek Konsey mesajları alınamadı: ${err.message || 'Bağlantı hatası'}`)
    );
    const unsubMeet = subscribeHcMeetings(
      (rows) => {
        setMeetings(rows);
        setMeetingsLoading(false);
        setMeetingsError('');
      },
      (err) => {
        console.error('HighCouncilRoomView meetings snapshot error:', err);
        // Automatic one-shot fallback fetch in case real-time listener hit a transient issue
        void listHcMeetings()
          .then((list) => {
            setMeetings(list);
            setMeetingsError('');
          })
          .catch((fallbackErr) => {
            const msg =
              fallbackErr instanceof Error
                ? fallbackErr.message
                : err instanceof Error
                  ? err.message
                  : 'Toplantı geçmişi alınamadı.';
            setMeetingsError(msg);
            flash('err', `Toplantı geçmişi alınamadı: ${msg}`);
          })
          .finally(() => {
            setMeetingsLoading(false);
          });
      }
    );
    return () => {
      unsubMsg();
      unsubMeet();
    };
  }, [flash]);

  // Auto scroll chat
  useEffect(() => {
    if (innerTab === 'room') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, innerTab]);

  // Live transcripts subscription during active call
  useEffect(() => {
    if (!activeMeeting?.id) {
      setLiveTranscripts([]);
      return;
    }
    const unsub = subscribeMeetingTranscripts(activeMeeting.id, (rows) => {
      setLiveTranscripts(rows);
    });
    return () => unsub();
  }, [activeMeeting?.id]);

  // Elapsed timer while in call
  useEffect(() => {
    if (!inCall) {
      setCallElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      const started = callStartedAtMsRef.current || Date.now();
      setCallElapsedSec(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [inCall]);

  // Play incoming WS-relayed 16kHz Int16 PCM frame smoothly (fallback when peer P2P isn't connected)
  const playRelayedPcmFrame = useCallback((fromConnId: string, b64: string, sr: number) => {
    const pc = peerConnsRef.current.get(fromConnId);
    if (pc && pc.connectionState === 'connected') {
      // Already hearing crisp direct WebRTC audio from this peer — prevent double audio / echo
      return;
    }
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      setAudioBlocked(true);
      void ctx.resume().then(() => setAudioBlocked(false)).catch(() => {});
      return;
    }
    try {
      const floatSamples = base64ToFloat32(b64);
      if (floatSamples.length === 0) return;
      const sampleRate = Math.min(48000, Math.max(8000, Number(sr) || RELAY_SAMPLE_RATE));
      const audioBuffer = ctx.createBuffer(1, floatSamples.length, sampleRate);
      audioBuffer.copyToChannel(floatSamples, 0);

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      src.connect(ctx.destination);
      if (mixDestRef.current) {
        src.connect(mixDestRef.current);
      }

      const now = ctx.currentTime;
      const prevCursor = relayCursorRef.current.get(fromConnId) || 0;
      const startAt = prevCursor > now + 0.01 && prevCursor < now + 0.65 ? prevCursor : now + 0.05;
      src.start(startAt);
      relayCursorRef.current.set(fromConnId, startAt + audioBuffer.duration);

      setPeerAudioModes((prev) => (prev[fromConnId] === 'relay' ? prev : { ...prev, [fromConnId]: 'relay' }));
    } catch {
      // ignore malformed frame
    }
  }, []);

  // Explicitly unlock speakers & resume AudioContext after browser autoplay block
  const unlockSpeakers = useCallback(async () => {
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state !== 'running') {
      await ctx.resume().catch(() => {});
    }
    let anyBlocked = false;
    for (const el of remoteAudioElsRef.current.values()) {
      el.muted = false;
      el.volume = 1;
      try {
        await el.play();
      } catch {
        anyBlocked = true;
      }
    }
    setAudioBlocked(anyBlocked || Boolean(ctx && ctx.state !== 'running'));
    if (!anyBlocked) flash('ok', 'Hoparlörler ve canlı ses açıldı.');
  }, [flash]);

  // Attach remote audio stream into mixer + audio element
  const attachRemoteAudio = useCallback((connId: string, stream: MediaStream) => {
    remoteStreamsRef.current.set(connId, stream);
    let audioEl = remoteAudioElsRef.current.get(connId);
    if (!audioEl) {
      audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      audioEl.muted = false;
      audioEl.volume = 1;
      audioEl.setAttribute('playsinline', 'true');
      audioEl.style.display = 'none';
      document.body.appendChild(audioEl);
      remoteAudioElsRef.current.set(connId, audioEl);
    }
    audioEl.srcObject = stream;
    audioEl.muted = false;
    audioEl.volume = 1;
    void audioEl.play().catch(() => {
      setAudioBlocked(true);
    });

    if (audioCtxRef.current && mixDestRef.current) {
      const prevSrc = remoteSourcesRef.current.get(connId);
      if (prevSrc) {
        try {
          prevSrc.disconnect();
        } catch {
          // ignore
        }
      }
      try {
        const src = audioCtxRef.current.createMediaStreamSource(stream);
        src.connect(mixDestRef.current);
        remoteSourcesRef.current.set(connId, src);
      } catch {
        // ignore if audio context closed
      }
    }
  }, []);

  const detachPeer = useCallback((connId: string) => {
    const rt = restartTimersRef.current.get(connId);
    if (rt !== undefined) {
      window.clearTimeout(rt);
      restartTimersRef.current.delete(connId);
    }
    pendingIceRef.current.delete(connId);
    relayCursorRef.current.delete(connId);

    const pc = peerConnsRef.current.get(connId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // ignore
      }
      peerConnsRef.current.delete(connId);
    }
    const src = remoteSourcesRef.current.get(connId);
    if (src) {
      try {
        src.disconnect();
      } catch {
        // ignore
      }
      remoteSourcesRef.current.delete(connId);
    }
    const el = remoteAudioElsRef.current.get(connId);
    if (el) {
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {
        // ignore
      }
      remoteAudioElsRef.current.delete(connId);
    }
    remoteStreamsRef.current.delete(connId);
    setPeerAudioModes((prev) => {
      if (!(connId in prev)) return prev;
      const copy = { ...prev };
      delete copy[connId];
      return copy;
    });
  }, []);

  const flushPendingIce = useCallback(async (connId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(connId);
    if (!queued || queued.length === 0) return;
    pendingIceRef.current.delete(connId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore obsolete candidate
      }
    }
  }, []);

  const createPeerConnection = useCallback(
    (targetConnId: string) => {
      const existing = peerConnsRef.current.get(targetConnId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      peerConnsRef.current.set(targetConnId, pc);
      setPeerAudioModes((prev) => ({ ...prev, [targetConnId]: 'connecting' }));

      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendWs({
            type: 'rtc_ice',
            targetConnId,
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams[0] || new MediaStream([ev.track]);
        attachRemoteAudio(targetConnId, stream);
      };

      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'connected') {
          const rt = restartTimersRef.current.get(targetConnId);
          if (rt !== undefined) {
            window.clearTimeout(rt);
            restartTimersRef.current.delete(targetConnId);
          }
          setPeerAudioModes((prev) => ({ ...prev, [targetConnId]: 'p2p' }));
          return;
        }
        if (st === 'disconnected' || st === 'failed') {
          // Immediately fall back to WS live PCM relay so zero speech is lost!
          setPeerAudioModes((prev) => ({ ...prev, [targetConnId]: 'relay' }));
          if (!restartTimersRef.current.has(targetConnId) && inCallRef.current) {
            const tId = window.setTimeout(async () => {
              restartTimersRef.current.delete(targetConnId);
              const cur = peerConnsRef.current.get(targetConnId);
              if (!cur || !inCallRef.current) return;
              if (cur.connectionState === 'connected') return;
              try {
                cur.restartIce();
                if (myConnIdRef.current > targetConnId) {
                  const offer = await cur.createOffer({ iceRestart: true });
                  await cur.setLocalDescription(offer);
                  sendWs({ type: 'rtc_offer', targetConnId, sdp: offer });
                }
              } catch {
                // WS relay continues smoothly
              }
            }, 2200);
            restartTimersRef.current.set(targetConnId, tId);
          }
        }
        if (st === 'closed') {
          detachPeer(targetConnId);
        }
      };

      return pc;
    },
    [attachRemoteAudio, detachPeer, sendWs]
  );

  // Upload current mixed audio buffer segment with ZERO-GAP rollover & immediate Firestore persistence
  const flushAndUploadMixedAudio = useCallback(
    async (meeting: HighCouncilMeeting | null, restartRecorder: boolean): Promise<string[]> => {
      const recorder = mixedRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          const origStop = recorder.onstop;
          recorder.onstop = (ev) => {
            if (typeof origStop === 'function') origStop.call(recorder, ev);
            resolve();
          };
          try {
            recorder.stop();
          } catch {
            resolve();
          }
        });
      }

      const chunks = mixedChunksRef.current.slice();
      const mimeSnapshot = mixedMimeRef.current.mimeType;
      mixedChunksRef.current = [];
      segmentBytesRef.current = 0;

      // CRITICAL: Restart the next MediaRecorder IMMEDIATELY BEFORE uploading the previous segment
      // so zero seconds of speech are lost during Firestore chunk uploads!
      if (restartRecorder && mixDestRef.current && inCallRef.current) {
        const picked = pickAudioMimeType();
        mixedMimeRef.current = picked;
        try {
          const nextRec = picked.mimeType
            ? new MediaRecorder(mixDestRef.current.stream, {
                mimeType: picked.mimeType,
                audioBitsPerSecond: AUDIO_BITRATE,
              })
            : new MediaRecorder(mixDestRef.current.stream, { audioBitsPerSecond: AUDIO_BITRATE });
          nextRec.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              mixedChunksRef.current.push(ev.data);
              segmentBytesRef.current += ev.data.size;
              setRecordingBytes((prev) => prev + ev.data.size);
              if (segmentBytesRef.current >= MAX_AUDIO_SEGMENT_BYTES && !rollingOverRef.current) {
                rollingOverRef.current = true;
                void flushAndUploadMixedAudio(activeMeetingRef.current, true).finally(() => {
                  rollingOverRef.current = false;
                });
              }
            }
          };
          nextRec.start(1000);
          mixedRecorderRef.current = nextRec;
        } catch {
          mixedRecorderRef.current = null;
        }
      } else {
        mixedRecorderRef.current = null;
      }

      // Queue upload & immediate Firestore link update strictly in order
      const enqueueTask = async (): Promise<string[]> => {
        if (chunks.length > 0 && meeting) {
          const { mimeType, ext } = normalizeAudioMime(mimeSnapshot);
          const blob = new Blob(chunks, { type: mimeType });
          if (blob.size > 1500) {
            const segNo = segmentIndexRef.current++;
            const safeTitle = (meeting.title || 'konsey-toplanti')
              .toLowerCase()
              .replace(/[^a-z0-9ğüşıöç]+/gi, '-')
              .replace(/^-|-$/g, '')
              .slice(0, 48);
            const filename = `${safeTitle}-ses-bolum-${String(segNo).padStart(2, '0')}.${ext}`;

            let uploadedId = '';
            let lastErr: unknown = null;
            for (let attempt = 0; attempt < 3; attempt++) {
              try {
                const uploaded = await uploadHcBlob(currentUser, blob, filename, mimeType, 'yuksek_konsey_ses');
                uploadedId = uploaded.id;
                lastErr = null;
                break;
              } catch (err) {
                lastErr = err;
                console.warn(`High council audio segment upload attempt ${attempt + 1} failed:`, err);
                await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
              }
            }

            if (uploadedId) {
              uploadedAudioIdsRef.current = Array.from(new Set([...uploadedAudioIdsRef.current, uploadedId]));
              setRecordingSegmentsSaved(uploadedAudioIdsRef.current.length);
              // Persist segment link to Firestore immediately so long meetings never lose earlier segments!
              const elapsedNow = callStartedAtMsRef.current
                ? Math.floor((Date.now() - callStartedAtMsRef.current) / 1000)
                : 0;
              await updateHcMeeting(meeting.id, {
                audio_attachment_ids: [...uploadedAudioIdsRef.current],
                ...(elapsedNow > 0 ? { duration_sec: Math.max(meeting.duration_sec || 0, elapsedNow) } : {}),
              }).catch((err) => {
                console.warn('Immediate audio_attachment_ids update failed:', err);
              });
            } else if (lastErr) {
              flash('err', `Ses bölümü ${segNo} kaydedilemedi: ${lastErr instanceof Error ? lastErr.message : 'Bağlantı hatası'}`);
            }
          }
        }
        return [...uploadedAudioIdsRef.current];
      };

      const nextPromise = uploadChainRef.current.catch(() => [...uploadedAudioIdsRef.current]).then(enqueueTask);
      uploadChainRef.current = nextPromise;

      // On background rollover, return immediately; on leave/end, wait for ALL queued segments to finish saving!
      if (!restartRecorder) {
        return nextPromise;
      }
      return [...uploadedAudioIdsRef.current];
    },
    [currentUser, flash]
  );

  // Stop VAD & PCM relay cleanly
  const stopVad = useCallback(() => {
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
        processorRef.current.onaudioprocess = null;
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (silentSinkRef.current) {
      try {
        silentSinkRef.current.disconnect();
      } catch {
        // ignore
      }
      silentSinkRef.current = null;
    }
    vadPreRollRef.current = [];
    vadPreRollSamplesRef.current = 0;
    vadTurnChunksRef.current = [];
    vadSpeakingRef.current = false;
    vadLoudStreakRef.current = 0;
    setMicLevel(0);
    sendWs({ type: 'speaking', speaking: false });
  }, [sendWs]);

  // Tear down local call media & peer connections
  const cleanupLocalCall = useCallback(() => {
    stopVad();
    pendingJoinRef.current = null;
    for (const connId of Array.from(peerConnsRef.current.keys())) {
      detachPeer(connId);
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    mixDestRef.current = null;
    localGainRef.current = null;
    mixedRecorderRef.current = null;
    setInCall(false);
    inCallRef.current = false;
    setActiveMeeting(null);
    activeMeetingRef.current = null;
    setIsMuted(false);
    isMutedRef.current = false;
    setAudioBlocked(false);
    setMicLevel(0);
    setPeerAudioModes({});
    setRecordingBytes(0);
    setRecordingSegmentsSaved(0);
  }, [detachPeer, stopVad]);

  // Single 16kHz PCM pipeline for: (1) Live WS audio relay fallback, (2) Mic level meter, (3) Lossless WAV pre-roll verbatim Turkish transcription
  const startAudioEngine = useCallback(
    (ctx: AudioContext, localGain: GainNode) => {
      const submitWavTurn = async (chunks: Int16Array[], tsLabel: string) => {
        const meeting = activeMeetingRef.current;
        if (!meeting || chunks.length === 0) return;
        const wavB64 = encodeWavBase64(chunks, RELAY_SAMPLE_RATE);
        if (!wavB64) return;

        setTranscribingNow(true);
        try {
          const contextHint = [
            meeting.title || '',
            currentUser.full_name || '',
            ...Array.from(seenParticipantNamesRef.current),
          ]
            .filter(Boolean)
            .join(', ');
          const text = await transcribeHcAudioTurn(wavB64, 'audio/wav', contextHint);
          if (!text) return;
          const entry = await addMeetingTranscriptEntry(currentUser, meeting.id, {
            spoken_text: text,
            source: 'auto_stt',
            timestamp_label: tsLabel || formatClockLabel(),
          });
          await updateHcMeeting(meeting.id, { incrementTranscript: 1 }).catch(() => {});
          sendWs({ type: 'transcript_live', entry });
        } catch (err) {
          console.warn('Turn transcription skipped:', err);
        } finally {
          setTranscribingNow(false);
        }
      };

      const finishTurn = () => {
        if (!vadSpeakingRef.current) return;
        vadSpeakingRef.current = false;
        sendWs({ type: 'speaking', speaking: false });
        const copy = vadTurnChunksRef.current.slice();
        const tsLabel = vadTurnStartedLabelRef.current || formatClockLabel();
        vadTurnChunksRef.current = [];
        void submitWavTurn(copy, tsLabel);
      };

      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const silentSink = ctx.createGain();
      silentSink.gain.value = 0;

      localGain.connect(processor);
      processor.connect(silentSink);
      silentSink.connect(ctx.destination);

      processorRef.current = processor;
      silentSinkRef.current = silentSink;

      processor.onaudioprocess = (ev) => {
        if (!inCallRef.current) return;
        const input = ev.inputBuffer.getChannelData(0);

        if (isMutedRef.current) {
          const now = Date.now();
          if (now - lastMicUiMsRef.current > 90) {
            lastMicUiMsRef.current = now;
            setMicLevel(0);
          }
          if (vadSpeakingRef.current) finishTurn();
          return;
        }

        // Compute RMS volume
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          sumSq += input[i] * input[i];
        }
        const rms = Math.sqrt(sumSq / input.length);
        const now = Date.now();
        if (now - lastMicUiMsRef.current > 90) {
          lastMicUiMsRef.current = now;
          setMicLevel(Math.min(100, Math.round(rms * 520)));
        }

        const pcm16 = downsampleTo16kInt16(input, ctx.sampleRate);
        if (pcm16.length === 0) return;

        // 1) Guaranteed live WS audio relay for any peer whose WebRTC connection isn't 'connected' yet
        const relayTargets: string[] = [];
        for (const p of callParticipantsRef.current) {
          if (!p.connId || p.connId === myConnIdRef.current) continue;
          const pc = peerConnsRef.current.get(p.connId);
          if (!pc || pc.connectionState !== 'connected') {
            relayTargets.push(p.connId);
          }
        }
        if (relayTargets.length > 0 && pcm16.length <= 8192) {
          sendWs({
            type: 'audio_pcm',
            pcm: int16ToBase64(pcm16),
            sr: RELAY_SAMPLE_RATE,
            targets: relayTargets,
          });
        }

        // 2) Rolling pre-roll buffer (keeps ~650ms BEFORE speech starts so first words aren't clipped!)
        if (!vadSpeakingRef.current) {
          vadPreRollRef.current.push(pcm16);
          vadPreRollSamplesRef.current += pcm16.length;
          while (vadPreRollSamplesRef.current > VAD_PRE_ROLL_MAX_SAMPLES && vadPreRollRef.current.length > 1) {
            const removed = vadPreRollRef.current.shift()!;
            vadPreRollSamplesRef.current -= removed.length;
          }
        }

        // 3) Voice Activity Detection for verbatim turn capture
        if (rms >= VAD_THRESHOLD) {
          vadLoudStreakRef.current += 1;
          vadLastLoudMsRef.current = now;
          if (!vadSpeakingRef.current && vadLoudStreakRef.current >= 2) {
            vadSpeakingRef.current = true;
            vadSpeechStartMsRef.current = now;
            vadTurnStartedLabelRef.current = formatClockLabel();
            vadTurnChunksRef.current = [...vadPreRollRef.current, pcm16];
            vadPreRollRef.current = [];
            vadPreRollSamplesRef.current = 0;
            sendWs({ type: 'speaking', speaking: true });
            return;
          }
        } else {
          vadLoudStreakRef.current = 0;
        }

        if (vadSpeakingRef.current) {
          vadTurnChunksRef.current.push(pcm16);
          const silentTooLong = now - vadLastLoudMsRef.current > VAD_SILENCE_STOP_MS;
          const tooLong = now - vadSpeechStartMsRef.current > VAD_MAX_TURN_MS;
          if (silentTooLong || tooLong) {
            finishTurn();
          }
        }
      };
    },
    [currentUser, sendWs]
  );

  // Connect WebSocket signaling hub with auto-reconnect
  useEffect(() => {
    unmountedRef.current = false;

    const connect = async () => {
      if (unmountedRef.current) return;
      try {
        const token = await getFreshIdToken();
        if (unmountedRef.current) return;
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${proto}//${window.location.host}/api/high-council/ws`);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'auth',
              token,
              full_name: currentUser.full_name || currentUser.username || 'Konsey Üyesi',
              role_title: currentUser.custom_title || currentUser.role_title || '',
            })
          );
        };

        ws.onmessage = async (ev) => {
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(String(ev.data || '{}')) as Record<string, unknown>;
          } catch {
            return;
          }
          const type = String(msg.type || '');

          if (type === 'authed') {
            myConnIdRef.current = String(msg.connId || '');
            setWsConnected(true);
            // If user clicked Join/Start before WS auth finished, OR WS reconnected mid-call, immediately emit join_call!
            if (pendingJoinRef.current) {
              const pj = pendingJoinRef.current;
              pendingJoinRef.current = null;
              sendWs({ type: 'join_call', meetingId: pj.meetingId, title: pj.title, muted: pj.muted });
            } else if (inCallRef.current && activeMeetingRef.current) {
              sendWs({
                type: 'join_call',
                meetingId: activeMeetingRef.current.id,
                title: activeMeetingRef.current.title,
                muted: isMutedRef.current,
              });
            }
            return;
          }

          if (type === 'room_state') {
            setOnlineUsers((msg.online as OnlinePresenceUser[]) || []);
            setServerActiveMeetingId((msg.activeMeetingId as string) || null);
            setServerActiveMeetingTitle((msg.activeMeetingTitle as string) || null);
            const parts = (msg.callParticipants as CallParticipant[]) || [];
            setCallParticipants(parts);
            parts.forEach((p) => {
              if (p.full_name) seenParticipantNamesRef.current.add(p.full_name);
            });
            return;
          }

          if (type === 'call_joined') {
            const peers = (msg.peers as Array<{ connId: string }>) || [];
            for (const p of peers) {
              if (!p.connId || p.connId === myConnIdRef.current) continue;
              const pc = createPeerConnection(p.connId);
              try {
                const offer = await pc.createOffer();
                await pc.setLocalDescription(offer);
                sendWs({
                  type: 'rtc_offer',
                  targetConnId: p.connId,
                  sdp: offer,
                });
              } catch (err) {
                console.warn('WebRTC offer error:', err);
              }
            }
            return;
          }

          if (type === 'peer_joined') {
            const p = msg.peer as { connId?: string; full_name?: string } | undefined;
            if (p?.full_name) seenParticipantNamesRef.current.add(p.full_name);
            if (p?.connId && p.connId !== myConnIdRef.current && inCallRef.current) {
              createPeerConnection(p.connId);
            }
            return;
          }

          if (type === 'peer_left') {
            const connId = String(msg.connId || '');
            if (connId) detachPeer(connId);
            return;
          }

          if (type === 'rtc_offer') {
            const fromConnId = String(msg.fromConnId || '');
            if (!fromConnId || !inCallRef.current) return;
            const pc = createPeerConnection(fromConnId);
            try {
              // Polite peer glare resolution
              if (pc.signalingState !== 'stable') {
                if (myConnIdRef.current < fromConnId) {
                  await pc.setLocalDescription({ type: 'rollback' });
                } else {
                  return;
                }
              }
              await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
              await flushPendingIce(fromConnId, pc);
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              sendWs({
                type: 'rtc_answer',
                targetConnId: fromConnId,
                sdp: answer,
              });
            } catch (err) {
              console.warn('WebRTC answer error:', err);
            }
            return;
          }

          if (type === 'rtc_answer') {
            const fromConnId = String(msg.fromConnId || '');
            const pc = peerConnsRef.current.get(fromConnId);
            if (!pc) return;
            try {
              if (pc.signalingState === 'have-local-offer') {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
                await flushPendingIce(fromConnId, pc);
              }
            } catch (err) {
              console.warn('WebRTC setRemoteAnswer error:', err);
            }
            return;
          }

          if (type === 'rtc_ice') {
            const fromConnId = String(msg.fromConnId || '');
            const candidate = msg.candidate as RTCIceCandidateInit | undefined;
            if (!fromConnId || !candidate) return;
            const pc = peerConnsRef.current.get(fromConnId);
            if (!pc || !pc.remoteDescription) {
              // Queue candidate until remoteDescription arrives!
              const arr = pendingIceRef.current.get(fromConnId) || [];
              if (arr.length < 40) arr.push(candidate);
              pendingIceRef.current.set(fromConnId, arr);
              return;
            }
            try {
              await pc.addIceCandidate(new RTCIceCandidate(candidate));
            } catch {
              // ignore stale ice
            }
            return;
          }

          if (type === 'audio_pcm') {
            const fromConnId = String(msg.fromConnId || '');
            const pcm = msg.pcm;
            if (!fromConnId || !inCallRef.current || typeof pcm !== 'string') return;
            playRelayedPcmFrame(fromConnId, pcm, Number(msg.sr) || RELAY_SAMPLE_RATE);
            return;
          }

          if (type === 'transcript_live') {
            const entry = msg.entry as HighCouncilTranscriptEntry | undefined;
            if (entry?.id && entry.meeting_id === activeMeetingRef.current?.id) {
              setLiveTranscripts((prev) =>
                prev.some((x) => x.id === entry.id) ? prev : [...prev, entry]
              );
            }
            return;
          }

          if (type === 'meeting_ended') {
            const endedId = String(msg.meetingId || '');
            if (inCallRef.current && (!endedId || endedId === activeMeetingRef.current?.id)) {
              stopVad();
              cleanupLocalCall();
              flash('ok', 'Sesli toplantı sonlandırıldı ve arşive kaydedildi.');
            }
            return;
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (!unmountedRef.current) {
            reconnectTimerRef.current = window.setTimeout(() => {
              void connect();
            }, 2000);
          }
        };

        ws.onerror = () => {
          setWsConnected(false);
        };
      } catch {
        setWsConnected(false);
      }
    };

    void connect();
    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current !== null) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      cleanupLocalCall();
    };
  }, [cleanupLocalCall, createPeerConnection, currentUser.custom_title, currentUser.full_name, currentUser.role_title, currentUser.username, detachPeer, flash, flushPendingIce, playRelayedPcmFrame, sendWs, stopVad]);

  // Keepalive ping
  useEffect(() => {
    const id = window.setInterval(() => {
      sendWs({ type: 'ping' });
    }, 25000);
    return () => window.clearInterval(id);
  }, [sendWs]);

  // Active meeting lookup from Firestore or WS
  const runningMeeting = useMemo(() => {
    if (serverActiveMeetingId) {
      const found = meetings.find((m) => m.id === serverActiveMeetingId);
      if (found) return found;
    }
    return meetings.find((m) => m.status === 'active') || null;
  }, [meetings, serverActiveMeetingId]);

  // Join or Start Voice Meeting
  const enterVoiceCall = useCallback(
    async (meetingToJoin: HighCouncilMeeting, isCreator: boolean) => {
      if (callBusy || inCallRef.current) return;
      setCallBusy(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });

        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        if (ctx.state !== 'running') {
          setAudioBlocked(true);
        }
        const mixDest = ctx.createMediaStreamDestination();
        const localSource = ctx.createMediaStreamSource(stream);
        const localGain = ctx.createGain();
        localGain.gain.value = 1;

        localSource.connect(localGain);
        localGain.connect(mixDest);

        localStreamRef.current = stream;
        localGainRef.current = localGain;
        audioCtxRef.current = ctx;
        mixDestRef.current = mixDest;
        uploadedAudioIdsRef.current = [...(meetingToJoin.audio_attachment_ids || [])];
        segmentIndexRef.current = uploadedAudioIdsRef.current.length + 1;
        segmentBytesRef.current = 0;
        mixedChunksRef.current = [];
        seenParticipantNamesRef.current = new Set([
          ...(meetingToJoin.participant_names || []),
          currentUser.full_name || currentUser.username || 'Yetkili',
        ]);
        callStartedAtMsRef.current = meetingToJoin.started_at
          ? new Date(meetingToJoin.started_at).getTime() || Date.now()
          : Date.now();

        setActiveMeeting(meetingToJoin);
        activeMeetingRef.current = meetingToJoin;
        setInCall(true);
        inCallRef.current = true;
        setIsMuted(false);
        isMutedRef.current = false;
        setRecordingBytes(0);
        setRecordingSegmentsSaved(uploadedAudioIdsRef.current.length);

        // Start mixed audio recorder (captures local mic + WebRTC peers + WS-relayed peers)
        const picked = pickAudioMimeType();
        mixedMimeRef.current = picked;
        try {
          const rec = picked.mimeType
            ? new MediaRecorder(mixDest.stream, {
                mimeType: picked.mimeType,
                audioBitsPerSecond: AUDIO_BITRATE,
              })
            : new MediaRecorder(mixDest.stream, { audioBitsPerSecond: AUDIO_BITRATE });
          rec.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              mixedChunksRef.current.push(ev.data);
              segmentBytesRef.current += ev.data.size;
              setRecordingBytes((prev) => prev + ev.data.size);
              if (segmentBytesRef.current >= MAX_AUDIO_SEGMENT_BYTES && !rollingOverRef.current) {
                rollingOverRef.current = true;
                void flushAndUploadMixedAudio(activeMeetingRef.current, true).finally(() => {
                  rollingOverRef.current = false;
                });
              }
            }
          };
          rec.start(1000);
          mixedRecorderRef.current = rec;
        } catch (err) {
          console.warn('Mixed MediaRecorder unavailable:', err);
        }

        // Update participant names in Firestore
        await updateHcMeeting(meetingToJoin.id, {
          participant_names: Array.from(seenParticipantNamesRef.current),
        }).catch(() => {});

        if (isCreator) {
          await sendHcMessage(currentUser, {
            content_text: `Sesli toplantı başlatıldı: "${meetingToJoin.title}". Tüm konuşmalar ses ve metin olarak kayıt altına alınıyor.`,
            message_type: 'meeting_event',
            meeting_id: meetingToJoin.id,
          }).catch(() => {});
        }

        // Start unified 16kHz PCM audio engine (WS live relay fallback + mic level + lossless WAV verbatim transcription)
        startAudioEngine(ctx, localGain);

        // Announce join to WS hub (queue cleanly if WS is still authenticating)
        const sent = sendWs({
          type: 'join_call',
          meetingId: meetingToJoin.id,
          title: meetingToJoin.title,
          muted: false,
        });
        if (!sent) {
          pendingJoinRef.current = {
            meetingId: meetingToJoin.id,
            title: meetingToJoin.title,
            muted: false,
          };
        }

        flash('ok', isCreator ? 'Sesli toplantı başlatıldı, canlı ses ve kayıt aktif.' : 'Sesli toplantıya katıldınız, canlı ses aktif.');
      } catch (err) {
        cleanupLocalCall();
        const msg = err instanceof Error ? err.message : 'Mikrofon erişimi alınamadı.';
        flash('err', `Mikrofon başlatılamadı: ${msg}`);
      } finally {
        setCallBusy(false);
      }
    },
    [callBusy, cleanupLocalCall, currentUser, flash, flushAndUploadMixedAudio, sendWs, startAudioEngine]
  );

  const handleStartNewMeeting = async () => {
    if (callBusy || inCall) return;
    setCallBusy(true);
    try {
      const created = await createHcMeeting(currentUser, customMeetingTitle, meetings);
      setCustomMeetingTitle('');
      setCallBusy(false);
      await enterVoiceCall(created, true);
    } catch (err) {
      setCallBusy(false);
      flash('err', err instanceof Error ? err.message : 'Toplantı başlatılamadı.');
    }
  };

  const handleJoinRunningMeeting = async () => {
    if (!runningMeeting) return;
    await enterVoiceCall(runningMeeting, false);
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    isMutedRef.current = next;
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume().then(() => setAudioBlocked(false)).catch(() => {});
    }
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
    }
    if (localGainRef.current) {
      localGainRef.current.gain.value = next ? 0 : 1;
    }
    if (next) setMicLevel(0);
    sendWs({ type: 'mute_state', muted: next });
    if (next) sendWs({ type: 'speaking', speaking: false });
  };

  const handleLeaveCallOnly = async () => {
    if (callBusy || !inCall) return;
    setCallBusy(true);
    try {
      const meeting = activeMeetingRef.current;
      stopVad();
      // If leaving as the sole active participant, flush audio while meeting is still 'active'
      if (meeting && callParticipants.length <= 1) {
        const audioIds = await flushAndUploadMixedAudio(meeting, false);
        await updateHcMeeting(meeting.id, {
          audio_attachment_ids: audioIds,
          participant_names: Array.from(seenParticipantNamesRef.current),
          duration_sec: Math.max(meeting.duration_sec, callElapsedSec),
        }).catch(() => {});
      }
      sendWs({ type: 'leave_call' });
      cleanupLocalCall();
      flash('ok', 'Sesli toplantıdan ayrıldınız.');
    } finally {
      setCallBusy(false);
    }
  };

  const handleEndAndArchiveMeeting = async () => {
    if (callBusy || !inCall) return;
    const meeting = activeMeetingRef.current;
    if (!meeting) return;
    setCallBusy(true);
    try {
      stopVad();
      const durationSec = Math.max(
        meeting.duration_sec || 0,
        callStartedAtMsRef.current ? Math.floor((Date.now() - callStartedAtMsRef.current) / 1000) : callElapsedSec
      );
      // Upload audio segment(s) BEFORE setting status = 'ended' so rules allow any active member
      const audioIds = await flushAndUploadMixedAudio(meeting, false);
      await updateHcMeeting(meeting.id, {
        status: 'ended',
        endNow: true,
        duration_sec: durationSec,
        participant_names: Array.from(seenParticipantNamesRef.current),
        audio_attachment_ids: audioIds,
      });
      await sendHcMessage(currentUser, {
        content_text: `Sesli toplantı tamamlandı ve arşive kaydedildi: "${meeting.title}" (${formatDurationClock(durationSec)} · ${audioIds.length} ses kaydı).`,
        message_type: 'meeting_event',
        meeting_id: meeting.id,
      }).catch(() => {});
      sendWs({ type: 'end_meeting', meetingId: meeting.id });
      cleanupLocalCall();
      flash('ok', 'Toplantı ses ve metin kaydıyla arşivlendi.');
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Toplantı arşivlenirken hata oluştu.');
    } finally {
      setCallBusy(false);
    }
  };

  const handleSaveManualNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const meeting = activeMeetingRef.current;
    const text = manualNoteDraft.trim();
    if (!meeting || !text || savingNote) return;
    setSavingNote(true);
    try {
      const entry = await addMeetingTranscriptEntry(currentUser, meeting.id, {
        spoken_text: text,
        source: 'manual_note',
        timestamp_label: formatClockLabel(),
      });
      await updateHcMeeting(meeting.id, { incrementTranscript: 1 }).catch(() => {});
      sendWs({ type: 'transcript_live', entry });
      setManualNoteDraft('');
    } catch {
      flash('err', 'Toplantı notu kaydedilemedi.');
    } finally {
      setSavingNote(false);
    }
  };

  // Send group chat message
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sendingMsg) return;
    const trimmed = draftMsg.trim();
    if (!trimmed && pendingFiles.length === 0) return;

    setSendingMsg(true);
    try {
      let attachmentIds: string[] = [];
      if (pendingFiles.length > 0) {
        const uploaded = await uploadHcFiles(currentUser, pendingFiles, 'yuksek_konsey_sohbet');
        attachmentIds = uploaded.map((f) => f.id);
      }
      await sendHcMessage(currentUser, {
        content_text: trimmed || `${pendingFiles.length} dosya paylaşıldı.`,
        message_type: attachmentIds.length > 0 && !trimmed ? 'attachment' : 'text',
        attachment_ids: attachmentIds,
      });
      setDraftMsg('');
      setPendingFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Mesaj gönderilemedi.');
    } finally {
      setSendingMsg(false);
    }
  };

  // Toggle invited member
  const handleToggleMember = async (target: DirectoryUser, nextActive: boolean) => {
    setMemberBusyUid(target.uid);
    try {
      await upsertHcMember(
        currentUser,
        {
          uid: target.uid,
          full_name: target.full_name || target.username,
          role_title: target.custom_title || target.role_title || '',
        },
        nextActive
      );
      await refreshMembers();
      flash('ok', nextActive ? `${target.full_name} odaya eklendi.` : `${target.full_name} oda erişimi kaldırıldı.`);
    } catch {
      flash('err', 'Üye erişimi güncellenemedi.');
    } finally {
      setMemberBusyUid('');
    }
  };

  // History helpers
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    meetings.forEach((m) => {
      if (m.period_month) set.add(m.period_month);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [meetings]);

  const groupedMeetings = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    const filtered = meetings.filter((m) => {
      if (historyMonth !== 'all' && m.period_month !== historyMonth) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.summary_notes.toLowerCase().includes(q) ||
        m.started_by_name.toLowerCase().includes(q) ||
        m.participant_names.some((p) => p.toLowerCase().includes(q)) ||
        formatTurkishMonthLabel(m.period_month).toLowerCase().includes(q)
      );
    });

    const groups: Array<{ period_month: string; label: string; items: HighCouncilMeeting[] }> = [];
    const byMonth = new Map<string, HighCouncilMeeting[]>();
    filtered.forEach((m) => {
      const list = byMonth.get(m.period_month) || [];
      list.push(m);
      byMonth.set(m.period_month, list);
    });
    Array.from(byMonth.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .forEach(([pm, items]) => {
        groups.push({
          period_month: pm,
          label: formatTurkishMonthLabel(pm),
          items: items.sort((a, b) => b.started_at.localeCompare(a.started_at)),
        });
      });
    return groups;
  }, [historyMonth, historySearch, meetings]);

  const toggleExpandMeeting = async (meeting: HighCouncilMeeting) => {
    if (expandedMeetingId === meeting.id) {
      setExpandedMeetingId('');
      return;
    }
    setExpandedMeetingId(meeting.id);
    if (!historyTranscripts[meeting.id]) {
      setLoadingTranscriptId(meeting.id);
      try {
        const list = await listMeetingTranscripts(meeting.id);
        setHistoryTranscripts((prev) => ({ ...prev, [meeting.id]: list }));
      } finally {
        setLoadingTranscriptId('');
      }
    }
  };

  const handleExportPdf = async (meeting: HighCouncilMeeting) => {
    setExportingPdfId(meeting.id);
    try {
      const list = historyTranscripts[meeting.id] || (await listMeetingTranscripts(meeting.id));
      if (!historyTranscripts[meeting.id]) {
        setHistoryTranscripts((prev) => ({ ...prev, [meeting.id]: list }));
      }
      await exportHcMeetingPdf(meeting, list);
      flash('ok', 'Toplantı PDF tutanağı indirildi.');
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'PDF oluşturulamadı.');
    } finally {
      setExportingPdfId('');
    }
  };

  const handleSaveSummary = async (meeting: HighCouncilMeeting) => {
    setSavingSummary(true);
    try {
      await updateHcMeeting(meeting.id, { summary_notes: summaryDraft.trim() });
      setEditingSummaryId('');
      flash('ok', 'Toplantı özeti kaydedildi.');
    } catch {
      flash('err', 'Özet kaydedilemedi.');
    } finally {
      setSavingSummary(false);
    }
  };

  const getOrCreateFullAudioSession = async (
    meeting: HighCouncilMeeting,
    onProgress?: (msg: string) => void
  ): Promise<FullAudioSessionInfo | null> => {
    const audioAtts = meeting.audio_attachments || [];
    if (audioAtts.length === 0) return null;
    const cacheKey = `${meeting.id}:${audioAtts.map((a) => a.id).join(',')}`;
    const existing = fullAudioSessionRef.current.get(cacheKey);
    if (existing) return existing;

    const ffmpegOk = await checkServerFfmpegAvailable();
    if (!ffmpegOk) return null;

    const info = await prepareFullMeetingAudioSession(audioAtts, onProgress);
    fullAudioSessionRef.current.set(cacheKey, info);

    const segDurMap: Record<string, number> = {};
    info.segmentDurations.forEach((s) => {
      const att = audioAtts[s.index];
      if (att && s.duration_sec > 0) segDurMap[att.id] = s.duration_sec;
    });
    setMergedAudioInfoMap((prev) => ({
      ...prev,
      [meeting.id]: {
        totalDurationSec: info.totalDurationSec,
        mergedSizeBytes: info.mergedSizeBytes,
        segmentDurations: segDurMap,
      },
    }));
    return info;
  };

  const handleLoadFullMergedAudio = async (meeting: HighCouncilMeeting) => {
    const audioAtts = meeting.audio_attachments || [];
    if (audioAtts.length === 0 || mergedAudioBusyMap[meeting.id]) return;
    if (mergedAudioUrlMap[meeting.id]) return;

    setMergedAudioBusyMap((prev) => ({ ...prev, [meeting.id]: 'play' }));
    setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: 'Tam ses kaydı hazırlanıyor...' }));
    try {
      const session = await getOrCreateFullAudioSession(meeting, (msg) =>
        setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: msg }))
      );
      if (session) {
        setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: 'Tam MP3 akışı yükleniyor...' }));
        const { blob } = await fetchMergedSessionAudioBlob(session.sessionId);
        const objUrl = URL.createObjectURL(blob);
        setMergedAudioUrlMap((prev) => ({ ...prev, [meeting.id]: objUrl }));
      } else {
        const merged = await mergeAudioAttachmentsToWavFallback(audioAtts, (msg) =>
          setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: msg }))
        );
        const objUrl = URL.createObjectURL(merged.blob);
        setMergedAudioUrlMap((prev) => ({ ...prev, [meeting.id]: objUrl }));
        setMergedAudioInfoMap((prev) => ({
          ...prev,
          [meeting.id]: {
            totalDurationSec: merged.durationSec,
            mergedSizeBytes: merged.blob.size,
            segmentDurations: prev[meeting.id]?.segmentDurations || {},
          },
        }));
      }
    } catch (err) {
      // Clear stale cache if session expired
      const cacheKey = `${meeting.id}:${audioAtts.map((a) => a.id).join(',')}`;
      fullAudioSessionRef.current.delete(cacheKey);
      flash('err', err instanceof Error ? err.message : 'Tam ses kaydı hazırlanamadı.');
    } finally {
      setMergedAudioBusyMap((prev) => ({ ...prev, [meeting.id]: '' }));
      setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: '' }));
    }
  };

  const handleDownloadFullMergedAudio = async (meeting: HighCouncilMeeting) => {
    const audioAtts = meeting.audio_attachments || [];
    if (audioAtts.length === 0 || mergedAudioBusyMap[meeting.id]) return;

    const safeSlug = (meeting.title || 'yuksek-konsey-tam-kayit')
      .toLowerCase()
      .replace(/[^a-z0-9ğüşıöç]+/gi, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64);

    setMergedAudioBusyMap((prev) => ({ ...prev, [meeting.id]: 'download' }));
    setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: 'Tüm ses kayıtları tek dosyada birleştiriliyor...' }));
    try {
      const session = await getOrCreateFullAudioSession(meeting, (msg) =>
        setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: msg }))
      );
      if (session) {
        const filename = `${safeSlug || 'yuksek-konsey'}-tam-kayit.mp3`;
        setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: 'MP3 indiriliyor...' }));
        const { blob } = await fetchMergedSessionAudioBlob(session.sessionId, filename);
        triggerDownload(blob, filename);
        flash('ok', `Tam ses kaydı indirildi (${formatTimeHMS(session.totalDurationSec)}).`);
      } else {
        const merged = await mergeAudioAttachmentsToWavFallback(audioAtts, (msg) =>
          setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: msg }))
        );
        triggerDownload(merged.blob, `${safeSlug || 'yuksek-konsey'}-tam-kayit.wav`);
        flash('ok', `Tam ses kaydı indirildi (${formatTimeHMS(merged.durationSec)}).`);
      }
    } catch (err) {
      const cacheKey = `${meeting.id}:${audioAtts.map((a) => a.id).join(',')}`;
      fullAudioSessionRef.current.delete(cacheKey);
      flash('err', err instanceof Error ? err.message : 'Tam ses kaydı indirilemedi.');
    } finally {
      setMergedAudioBusyMap((prev) => ({ ...prev, [meeting.id]: '' }));
      setMergedAudioProgressMap((prev) => ({ ...prev, [meeting.id]: '' }));
    }
  };

  const handleTranscribeAndBuildReport = async (
    meeting: HighCouncilMeeting,
    singleAttachment?: FileAttachment
  ) => {
    if (aiBusyMeetingId) return;
    const targets = singleAttachment ? [singleAttachment] : meeting.audio_attachments || [];
    if (targets.length === 0) {
      flash('err', 'Bu toplantıda dönüştürülecek ses kaydı bulunamadı.');
      return;
    }

    setExpandedMeetingId(meeting.id);
    setAiBusyMeetingId(meeting.id);
    setAiProgressText('Tam ses kaydı analiz için hazırlanıyor...');

    try {
      let combinedText = '';
      let usedSession = false;

      // Preferred path: server-side ffmpeg full-duration merge & speech-normalized slicing (zero 20-min cap, zero browser RAM crash!)
      if (!singleAttachment) {
        try {
          const session = await getOrCreateFullAudioSession(meeting, (msg) => setAiProgressText(msg));
          if (session) {
            usedSession = true;
            combinedText = await transcribeFullSessionToText(
              session,
              {
                title: meeting.title,
                participant_names: meeting.participant_names,
              },
              (msg) => setAiProgressText(msg)
            );
          }
        } catch (err) {
          const cacheKey = `${meeting.id}:${targets.map((a) => a.id).join(',')}`;
          fullAudioSessionRef.current.delete(cacheKey);
          console.warn('Full audio session failed, checking fallback:', err);
          if (err instanceof Error && (err.message.includes('kota') || err.message.includes('429'))) {
            throw err;
          }
        }
      }

      // Single-segment OR browser fallback path
      if (!usedSession) {
        const fullParts: string[] = [];
        for (let i = 0; i < targets.length; i++) {
          const att = targets[i];
          setAiProgressText(
            targets.length > 1
              ? `Ses kaydı indiriliyor (${i + 1}/${targets.length}): ${att.original_name}...`
              : `Ses kaydı indiriliyor: ${att.original_name}...`
          );
          const { meta, blob } = await fetchFileBlob(att.id);
          const partText = await transcribeAudioBlobToText(
            blob,
            {
              title: meeting.title,
              participant_names: meeting.participant_names,
              fileLabel: targets.length > 1 ? `Bölüm ${i + 1} (${att.original_name})` : att.original_name,
              mimeType: meta.mime_type,
            },
            (msg) => setAiProgressText(msg)
          );
          if (partText.trim()) {
            fullParts.push(
              targets.length > 1 ? `--- Bölüm ${i + 1}: ${att.original_name} ---\n${partText.trim()}` : partText.trim()
            );
          }
        }
        combinedText = fullParts.join('\n\n').trim();
      }

      if (!combinedText) {
        flash('err', 'Ses kaydında anlaşılır konuşma metni algılanamadı.');
        return;
      }

      setAiTranscriptTexts((prev) => ({ ...prev, [meeting.id]: combinedText }));
      setAiProgressText('Detaylı yapay zeka raporu hazırlanıyor (konular, sayılar, hedefler, görevler)...');

      const report = await generateHcMeetingAiReport(meeting, combinedText);
      setAiReports((prev) => ({ ...prev, [meeting.id]: report }));
      setAiReportHistory((prev) => ({ ...prev, [meeting.id]: [] }));
      setAiTranscriptHistory((prev) => ({ ...prev, [meeting.id]: [] }));
      setAiTranscriptEditNotes((prev) => {
        const next = { ...prev };
        delete next[meeting.id];
        return next;
      });
      setAiShowTranscriptId(meeting.id);
      setAiIncludeTranscriptPdf((prev) => ({
        ...prev,
        [meeting.id]: prev[meeting.id] ?? true,
      }));
      const realDur = mergedAudioInfoMap[meeting.id]?.totalDurationSec;
      flash(
        'ok',
        realDur && !singleAttachment
          ? `Ses kaydının tamamı (${formatTimeHMS(realDur)}) metne çevrildi ve detaylı rapor hazır.`
          : 'Ses kaydı konuşmacı isimleriyle metne çevrildi ve detaylı rapor hazır.'
      );
    } catch (err) {
      flash(
        'err',
        err instanceof Error ? err.message : 'Ses kaydı metne çevrilirken bir hata oluştu.'
      );
    } finally {
      setAiBusyMeetingId('');
      setAiProgressText('');
    }
  };

  const handleBuildReportFromExistingTranscript = async (meeting: HighCouncilMeeting) => {
    if (aiBusyMeetingId) return;
    setExpandedMeetingId(meeting.id);
    setAiBusyMeetingId(meeting.id);
    setAiProgressText('Mevcut döküm okunuyor...');

    try {
      const list = historyTranscripts[meeting.id] || (await listMeetingTranscripts(meeting.id));
      if (!historyTranscripts[meeting.id]) {
        setHistoryTranscripts((prev) => ({ ...prev, [meeting.id]: list }));
      }
      if (list.length === 0) {
        flash('err', 'Bu toplantıya ait yazılı döküm bulunamadı.');
        return;
      }
      const text = list
        .map((row) => `[${row.timestamp_label}] ${row.speaker_name}: ${row.spoken_text}`)
        .join('\n');

      setAiTranscriptTexts((prev) => ({ ...prev, [meeting.id]: text }));
      setAiProgressText('Detaylı yapay zeka raporu hazırlanıyor (konular, sayılar, hedefler, görevler)...');

      const report = await generateHcMeetingAiReport(meeting, text);
      setAiReports((prev) => ({ ...prev, [meeting.id]: report }));
      setAiReportHistory((prev) => ({ ...prev, [meeting.id]: [] }));
      setAiTranscriptHistory((prev) => ({ ...prev, [meeting.id]: [] }));
      setAiTranscriptEditNotes((prev) => {
        const next = { ...prev };
        delete next[meeting.id];
        return next;
      });
      setAiShowTranscriptId(meeting.id);
      setAiIncludeTranscriptPdf((prev) => ({
        ...prev,
        [meeting.id]: prev[meeting.id] ?? true,
      }));
      flash('ok', 'Mevcut dökümden detaylı yapay zeka raporu oluşturuldu.');
    } catch (err) {
      flash(
        'err',
        err instanceof Error ? err.message : 'Yapay zeka toplantı raporu oluşturulamadı.'
      );
    } finally {
      setAiBusyMeetingId('');
      setAiProgressText('');
    }
  };

  const handleExportAiReportPdf = async (meeting: HighCouncilMeeting) => {
    const report = aiReports[meeting.id];
    if (!report) return;
    setAiExportingReportId(meeting.id);
    try {
      const transcriptText = aiTranscriptTexts[meeting.id] || '';
      const includeTranscript = aiIncludeTranscriptPdf[meeting.id] ?? true;
      await exportHcAiReportPdf(meeting, report, transcriptText, includeTranscript);
      flash('ok', 'Yapay zeka toplantı raporu PDF olarak indirildi.');
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'PDF raporu indirilemedi.');
    } finally {
      setAiExportingReportId('');
    }
  };

  const handleSaveAiSummaryToMeeting = async (meeting: HighCouncilMeeting) => {
    const report = aiReports[meeting.id];
    if (!report || !canManageMembers) return;
    setAiSavingReportSummaryId(meeting.id);
    try {
      await updateHcMeeting(meeting.id, {
        summary_notes: (report.formatted_summary_text || report.executive_summary || '').slice(0, 7600),
      });
      flash('ok', 'Rapor özeti toplantı kaydına eklendi.');
    } catch {
      flash('err', 'Özet toplantıya kaydedilemedi.');
    } finally {
      setAiSavingReportSummaryId('');
    }
  };

  const handleCopyAiTranscript = async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      flash('ok', 'Konuşma metni panoya kopyalandı.');
    } catch {
      flash('err', 'Metin kopyalanamadı.');
    }
  };

  const handleReviseAiReport = async (meeting: HighCouncilMeeting, customInstruction?: string) => {
    const current = aiReports[meeting.id];
    if (!current || aiRevisingMeetingId || aiBusyMeetingId) return;
    const instruction = (customInstruction ?? aiEditDrafts[meeting.id] ?? '').trim();
    if (instruction.length < 3) {
      flash('err', 'Lütfen yapay zekaya neyin düzenleneceğini veya ekleneceğini yazın.');
      return;
    }

    setAiRevisingMeetingId(meeting.id);
    try {
      const updated = await reviseHcMeetingAiReport(
        meeting,
        current,
        aiTranscriptTexts[meeting.id] || '',
        instruction
      );
      setAiReportHistory((prev) => ({
        ...prev,
        [meeting.id]: [...(prev[meeting.id] || []), current].slice(-8),
      }));
      setAiReports((prev) => ({ ...prev, [meeting.id]: updated }));
      if (!customInstruction) {
        setAiEditDrafts((prev) => ({ ...prev, [meeting.id]: '' }));
      }
      flash('ok', 'Rapor yapay zeka ile güncellendi.');
    } catch (err) {
      flash(
        'err',
        err instanceof Error ? err.message : 'Rapor düzenlenirken bir hata oluştu.'
      );
    } finally {
      setAiRevisingMeetingId('');
    }
  };

  const handleUndoAiReport = (meetingId: string) => {
    const hist = aiReportHistory[meetingId] || [];
    if (hist.length === 0) return;
    const previous = hist[hist.length - 1];
    setAiReports((prev) => ({ ...prev, [meetingId]: previous }));
    setAiReportHistory((prev) => ({
      ...prev,
      [meetingId]: hist.slice(0, -1),
    }));
    flash('ok', 'Rapor önceki hâline döndürüldü.');
  };

  const stopAiDictation = () => {
    const rec = dictateRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
  };

  const toggleAiDictation = async (meetingId: string) => {
    if (aiDictatingMeetingId === meetingId) {
      stopAiDictation();
      return;
    }
    if (aiDictatingMeetingId) {
      stopAiDictation();
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      flash('err', 'Tarayıcınız mikrofon kaydını desteklemiyor.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      dictateStreamRef.current = stream;
      dictateChunksRef.current = [];
      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
        (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
      );
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      dictateRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) dictateChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        dictateStreamRef.current?.getTracks().forEach((t) => t.stop());
        dictateStreamRef.current = null;
        dictateRecorderRef.current = null;
        setAiDictatingMeetingId('');

        const blob = new Blob(dictateChunksRef.current, {
          type: preferredMime || 'audio/webm',
        });
        dictateChunksRef.current = [];
        if (blob.size < 400) return;

        setAiDictateTranscribingId(meetingId);
        try {
          const { audio_b64, mime_type } = await encodeVoiceInstructionBlobToWav(blob);
          const spoken = (await transcribeHcAudioTurn(audio_b64, mime_type)).trim();
          if (!spoken) {
            flash('err', 'Mikrofondan anlaşılır bir konuşma alınamadı.');
            return;
          }
          setAiTranscriptEditDrafts((prev) => ({
            ...prev,
            [meetingId]: prev[meetingId]?.trim()
              ? `${prev[meetingId].trim()} ${spoken}`
              : spoken,
          }));
          flash('ok', 'Sesli talimatınız yazıya eklendi.');
        } catch (err) {
          flash(
            'err',
            err instanceof Error ? err.message : 'Sesli talimat yazıya çevrilemedi.'
          );
        } finally {
          setAiDictateTranscribingId('');
        }
      };

      recorder.start();
      setAiDictatingMeetingId(meetingId);
    } catch {
      flash('err', 'Mikrofon erişimi alınamadı.');
    }
  };

  const handleOpenAiTranscriptEditor = async (meeting: HighCouncilMeeting) => {
    setExpandedMeetingId(meeting.id);
    const hasReport = Boolean(aiReports[meeting.id]);
    const nextOpen = hasReport ? true : !aiEditorOpenMap[meeting.id];
    setAiEditorOpenMap((prev) => ({ ...prev, [meeting.id]: nextOpen }));
    if (!nextOpen) return;

    // Auto-seed existing live transcript into the AI editor if no full transcript has been loaded yet
    if (!aiTranscriptTexts[meeting.id]) {
      let rows = historyTranscripts[meeting.id] || [];
      if (rows.length === 0 && (meeting.transcript_count || 0) > 0) {
        try {
          rows = await listMeetingTranscripts(meeting.id);
          setHistoryTranscripts((prev) => ({ ...prev, [meeting.id]: rows }));
        } catch {
          // continue cleanly so audio-only editing still works
        }
      }
      if (rows.length > 0) {
        const seeded = rows
          .map((row) => `[${row.timestamp_label}] ${row.speaker_name}: ${row.spoken_text}`)
          .join('\n');
        setAiTranscriptTexts((prev) => ({ ...prev, [meeting.id]: seeded }));
      }
    }
    setAiShowTranscriptId(meeting.id);
    setTimeout(() => {
      document
        .getElementById(`hc-ai-audio-editor-${meeting.id}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  };

  const handleBuildReportFromCurrentAiText = async (meeting: HighCouncilMeeting) => {
    if (aiBusyMeetingId || aiTranscriptBusyId) return;
    const text = (aiTranscriptTexts[meeting.id] || '').trim();
    if (text.length < 15) {
      flash('err', 'Rapor oluşturmak için önce metin dökümü veya ses kaydı düzenlemesi gerekli.');
      return;
    }
    setAiBusyMeetingId(meeting.id);
    setAiProgressText('Düzenlenmiş metinden detaylı yapay zeka raporu hazırlanıyor...');
    try {
      const report = await generateHcMeetingAiReport(meeting, text);
      setAiReports((prev) => ({ ...prev, [meeting.id]: report }));
      setAiReportHistory((prev) => ({ ...prev, [meeting.id]: [] }));
      setAiIncludeTranscriptPdf((prev) => ({
        ...prev,
        [meeting.id]: prev[meeting.id] ?? true,
      }));
      flash('ok', 'Düzenlenmiş metinden detaylı yapay zeka raporu hazır.');
    } catch (err) {
      flash(
        'err',
        err instanceof Error ? err.message : 'Yapay zeka raporu oluşturulamadı.'
      );
    } finally {
      setAiBusyMeetingId('');
      setAiProgressText('');
    }
  };

  const handleReviseTranscriptWithAudio = async (
    meeting: HighCouncilMeeting,
    customInstruction?: string
  ) => {
    if (aiTranscriptBusyId || aiBusyMeetingId || aiRevisingMeetingId) return;
    const instruction = (customInstruction ?? aiTranscriptEditDrafts[meeting.id] ?? '').trim();
    if (instruction.length < 2) {
      flash('err', 'Lütfen yapay zekaya neyin düzenleneceğini yazın veya sesle söyleyin.');
      return;
    }

    let currentText = aiTranscriptTexts[meeting.id] || '';
    if (!currentText) {
      const rows = historyTranscripts[meeting.id] || [];
      if (rows.length > 0) {
        currentText = rows
          .map((row) => `[${row.timestamp_label}] ${row.speaker_name}: ${row.spoken_text}`)
          .join('\n');
      }
    }
    const currentReport = aiReports[meeting.id];
    const audioAtts = meeting.audio_attachments || [];
    const useAudio = (aiTranscriptUseAudio[meeting.id] ?? true) && audioAtts.length > 0;
    const syncReport = (aiTranscriptSyncReport[meeting.id] ?? true) && Boolean(currentReport);
    const selectedAttId = aiTranscriptAudioTarget[meeting.id] || 'all';

    setAiEditorOpenMap((prev) => ({ ...prev, [meeting.id]: true }));
    setAiShowTranscriptId(meeting.id);
    setAiTranscriptBusyId(meeting.id);
    setAiTranscriptProgress(useAudio ? 'Ses kaydı yapay zeka için hazırlanıyor...' : 'Metin düzenleniyor...');

    try {
      const clipsToSend: AiAudioClip[] = [];
      if (useAudio) {
        // When editing across ALL recordings, use compact full-duration MP3 clips from the ffmpeg session
        // so Gemini listens to the ENTIRE 1h 20m+ meeting instead of only the first 15 minutes!
        if (selectedAttId === 'all') {
          const fullCacheKey = `full-session:${meeting.id}:${audioAtts.map((a) => a.id).join(',')}`;
          let cachedFull = audioClipCacheRef.current.get(fullCacheKey);
          if (!cachedFull) {
            try {
              const session = await getOrCreateFullAudioSession(meeting, (msg) => setAiTranscriptProgress(msg));
              if (session) {
                setAiTranscriptProgress(
                  `Tüm ses kaydı (${formatTimeHMS(session.totalDurationSec)}) yapay zeka için sıkıştırılıyor...`
                );
                cachedFull = await exportSessionAiClips(session.sessionId);
                if (cachedFull.length > 0) {
                  audioClipCacheRef.current.set(fullCacheKey, cachedFull);
                }
              }
            } catch (err) {
              console.warn('Full session AI clip export failed, falling back to browser clips:', err);
            }
          }
          if (cachedFull && cachedFull.length > 0) {
            clipsToSend.push(...cachedFull);
          }
        }

        // Single-file or pure-browser fallback
        if (clipsToSend.length === 0) {
          const targets =
            selectedAttId === 'all'
              ? audioAtts
              : audioAtts.filter((a) => a.id === selectedAttId);
          const maxPerFile = targets.length > 1 ? Math.max(2, Math.floor(12 / targets.length)) : 12;
          for (let i = 0; i < targets.length; i++) {
            const att = targets[i];
            const cacheKey = `${att.id}:${maxPerFile}`;
            let cached = audioClipCacheRef.current.get(cacheKey);
            if (!cached) {
              setAiTranscriptProgress(
                targets.length > 1
                  ? `Ses kaydı indiriliyor (${i + 1}/${targets.length}): ${att.original_name}...`
                  : `Ses kaydı indiriliyor: ${att.original_name}...`
              );
              const { meta, blob } = await fetchFileBlob(att.id);
              cached = await encodeBlobToAudioClipsForAi(
                blob,
                targets.length > 1 ? `Bölüm ${i + 1} (${att.original_name})` : att.original_name,
                meta.mime_type,
                maxPerFile
              );
              audioClipCacheRef.current.set(cacheKey, cached);
            }
            clipsToSend.push(...cached);
            if (clipsToSend.length >= 16) break;
          }
        }
      }

      setAiTranscriptProgress(
        clipsToSend.length > 0
          ? syncReport
            ? 'Yapay zeka ses kaydını dinleyip metni ve raporu düzenliyor...'
            : 'Yapay zeka ses kaydını dinleyip metni düzenliyor...'
          : syncReport
            ? 'Yapay zeka metni ve raporu düzenliyor...'
            : 'Yapay zeka metni düzenliyor...'
      );

      const res = await reviseHcTranscriptWithAudio({
        meeting,
        transcriptText: currentText,
        instruction,
        audioClips: clipsToSend,
        currentReport,
        updateReport: syncReport,
      });

      setAiTranscriptHistory((prev) => ({
        ...prev,
        [meeting.id]: [
          ...(prev[meeting.id] || []),
          { text: currentText, report: currentReport },
        ].slice(-8),
      }));
      setAiTranscriptTexts((prev) => ({
        ...prev,
        [meeting.id]: res.updated_transcript,
      }));
      setAiTranscriptEditNotes((prev) => ({
        ...prev,
        [meeting.id]: {
          note: res.ai_note,
          listenedCount: res.listened_audio_count,
        },
      }));
      if (res.updated_report) {
        setAiReportHistory((prev) => ({
          ...prev,
          [meeting.id]: currentReport
            ? [...(prev[meeting.id] || []), currentReport].slice(-8)
            : prev[meeting.id] || [],
        }));
        setAiReports((prev) => ({ ...prev, [meeting.id]: res.updated_report! }));
      }
      if (!customInstruction) {
        setAiTranscriptEditDrafts((prev) => ({ ...prev, [meeting.id]: '' }));
      }
      flash(
        'ok',
        res.listened_audio_count > 0
          ? res.updated_report
            ? 'Ses kaydı dinlendi; metin ve rapor güncellendi.'
            : 'Ses kaydı dinlendi ve metin güncellendi.'
          : res.updated_report
            ? 'Metin ve rapor güncellendi.'
            : 'Metin güncellendi.'
      );
    } catch (err) {
      flash(
        'err',
        err instanceof Error ? err.message : 'Ses kaydı ve metin düzenlenirken bir hata oluştu.'
      );
    } finally {
      setAiTranscriptBusyId('');
      setAiTranscriptProgress('');
    }
  };

  const handleUndoAiTranscript = (meetingId: string) => {
    const hist = aiTranscriptHistory[meetingId] || [];
    if (hist.length === 0) return;
    const prevItem = hist[hist.length - 1];
    setAiTranscriptTexts((prev) => ({ ...prev, [meetingId]: prevItem.text }));
    if (prevItem.report) {
      setAiReports((prev) => ({ ...prev, [meetingId]: prevItem.report! }));
    }
    setAiTranscriptHistory((prev) => ({
      ...prev,
      [meetingId]: hist.slice(0, -1),
    }));
    flash('ok', 'Metin ve rapor önceki hâline döndürüldü.');
  };

  const renderFormattedTranscriptLines = (rawText: string) =>
    rawText.split(/\r?\n/).map((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line) return <div key={idx} className="h-1.5" />;
      if (/^(--+|\[Kayıt |\[Bölüm )/i.test(line)) {
        return (
          <div
            key={idx}
            className="my-1.5 rounded bg-[#46034D]/35 px-2.5 py-1 text-[11px] font-semibold text-[#C4C9D4]"
          >
            {line}
          </div>
        );
      }
      const withTime = line.match(/^\[([^\]]{1,24})\]\s*([^:]{1,60}):\s*(.+)$/);
      const withSpeaker = !withTime ? line.match(/^([^:]{2,55}):\s*(.+)$/) : null;
      if (withTime) {
        return (
          <p key={idx}>
            <span className="font-semibold text-[#C4C9D4]">
              [{withTime[1]}] {withTime[2].trim()}:{' '}
            </span>
            <span>{withTime[3]}</span>
          </p>
        );
      }
      if (withSpeaker) {
        return (
          <p key={idx}>
            <span className="font-semibold text-[#C4C9D4]">
              {withSpeaker[1].trim()}:{' '}
            </span>
            <span>{withSpeaker[2]}</span>
          </p>
        );
      }
      return <p key={idx}>{line}</p>;
    });

  const renderAiAudioEditorBox = (mt: HighCouncilMeeting, audioAtts: FileAttachment[], hasReport: boolean) => {
    const trBusy = aiTranscriptBusyId === mt.id;
    const trDraft = aiTranscriptEditDrafts[mt.id] || '';
    const trUndoCount = (aiTranscriptHistory[mt.id] || []).length;
    const trNote = aiTranscriptEditNotes[mt.id];
    const trUseAudio = (aiTranscriptUseAudio[mt.id] ?? true) && audioAtts.length > 0;
    const trSyncReport = aiTranscriptSyncReport[mt.id] ?? true;
    const trAudioTarget = aiTranscriptAudioTarget[mt.id] || 'all';
    const isDictating = aiDictatingMeetingId === mt.id;
    const isDictateTrans = aiDictateTranscribingId === mt.id;

    return (
      <div
        id={`hc-ai-audio-editor-${mt.id}`}
        className="space-y-2.5 rounded-lg border border-[#C4C9D4]/30 bg-[#46034D]/25 p-3.5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EAECEF]">
              <Headphones className="h-3.5 w-3.5 text-[#C4C9D4]" />
              Yapay Zeka ile Düzenle (Ses Kaydı + Metin)
            </p>
            <p className="mt-0.5 text-[11px] text-[#9A9FA8]">
              {audioAtts.length > 0
                ? 'Yapay zekaya neyin düzeltileceğini yazın veya sesle söyleyin; ses kaydını ve mevcut metni birlikte dinleyip inceleyerek düzenlesin.'
                : 'Bu toplantıda ses kaydı bulunmuyor; yazdığınız veya söylediğiniz talimat mevcut metin üzerinden uygulanır.'}
            </p>
          </div>
          {trUndoCount > 0 && (
            <button
              type="button"
              disabled={trBusy}
              onClick={() => handleUndoAiTranscript(mt.id)}
              className="inline-flex items-center gap-1 rounded border border-[#C4C9D4]/25 bg-[#0E0C12] px-2.5 py-1 text-[11px] font-medium text-[#C4C9D4] transition hover:bg-[#191522] hover:text-white disabled:opacity-50"
            >
              <Undo2 className="h-3 w-3" />
              Metni Geri Al ({trUndoCount})
            </button>
          )}
        </div>

        {trNote && (
          <div className="rounded-md border border-[#C4C9D4]/20 bg-[#070609]/85 px-3 py-2 text-[11px] leading-relaxed text-[#EAECEF]">
            <span className="font-semibold text-[#C4C9D4]">
              Yapay Zeka Notu
              {trNote.listenedCount > 0 ? ` (${trNote.listenedCount} ses bölümü dinlendi)` : ''}:{' '}
            </span>
            {trNote.note}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#C4C9D4]">
          {audioAtts.length > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={trUseAudio}
                onChange={(e) =>
                  setAiTranscriptUseAudio((prev) => ({
                    ...prev,
                    [mt.id]: e.target.checked,
                  }))
                }
                className="h-3.5 w-3.5 rounded border-[#C4C9D4]/40 accent-[#680571]"
              />
              Ses kaydını da dinlesin
            </label>
          )}
          {hasReport && (
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={trSyncReport}
                onChange={(e) =>
                  setAiTranscriptSyncReport((prev) => ({
                    ...prev,
                    [mt.id]: e.target.checked,
                  }))
                }
                className="h-3.5 w-3.5 rounded border-[#C4C9D4]/40 accent-[#680571]"
              />
              Raporu da güncelle
            </label>
          )}
          {audioAtts.length > 1 && trUseAudio && (
            <select
              value={trAudioTarget}
              onChange={(e) =>
                setAiTranscriptAudioTarget((prev) => ({
                  ...prev,
                  [mt.id]: e.target.value,
                }))
              }
              className="rounded border border-[#C4C9D4]/25 bg-[#070609] px-2 py-1 text-[11px] text-[#EAECEF] focus:border-[#C4C9D4] focus:outline-none"
            >
              <option value="all">Tüm ses kayıtları ({audioAtts.length})</option>
              {audioAtts.map((att, idx) => (
                <option key={att.id} value={att.id}>
                  Kayıt {idx + 1}: {att.original_name}
                </option>
              ))}
            </select>
          )}
        </div>

        <textarea
          rows={2}
          value={trDraft}
          onChange={(e) =>
            setAiTranscriptEditDrafts((prev) => ({
              ...prev,
              [mt.id]: e.target.value,
            }))
          }
          placeholder="Örn: '02:15 civarındaki cümleyi ses kaydından tekrar dinleyip düzelt', 'Yanlış yazılan konuşmacı ismini düzelt', 'Eksik kalan görev veya kararları sesten ekle'..."
          className="w-full resize-y rounded-lg border border-[#C4C9D4]/25 bg-[#070609] px-3 py-2 text-xs text-[#EAECEF] placeholder-[#9A9FA8]/65 focus:border-[#C4C9D4] focus:outline-none"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              'Sesi tekrar dinleyip eksikleri ekle',
              'Yanlış kelimeleri ve sayıları düzelt',
              'Konuşmacı isimlerini sesten kontrol et',
            ].map((cmd) => (
              <button
                key={cmd}
                type="button"
                disabled={trBusy || Boolean(aiBusyMeetingId)}
                onClick={() => void handleReviseTranscriptWithAudio(mt, cmd)}
                className="rounded border border-[#C4C9D4]/25 bg-[#0E0C12] px-2.5 py-1 text-[11px] text-[#C4C9D4] transition hover:border-[#C4C9D4]/50 hover:bg-[#191522] hover:text-white disabled:opacity-50"
              >
                {cmd}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={trBusy || isDictateTrans}
              onClick={() => void toggleAiDictation(mt.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                isDictating
                  ? 'border-rose-400/60 bg-rose-950/60 text-rose-100'
                  : 'border-[#C4C9D4]/30 bg-[#0E0C12] text-[#EAECEF] hover:bg-[#191522]'
              }`}
            >
              {isDictateTrans ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : isDictating ? (
                <MicOff className="h-3.5 w-3.5" />
              ) : (
                <Mic className="h-3.5 w-3.5" />
              )}
              {isDictateTrans
                ? 'Yazıya dökülüyor...'
                : isDictating
                  ? 'Kaydı Bitir'
                  : 'Sesle Söyle'}
            </button>
            <button
              type="button"
              disabled={trBusy || Boolean(aiBusyMeetingId) || trDraft.trim().length < 2}
              onClick={() => void handleReviseTranscriptWithAudio(mt)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#EAECEF] px-3 py-1.5 text-xs font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-45"
            >
              {trBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {trBusy
                ? 'Düzenleniyor...'
                : trUseAudio
                  ? 'Sesi Dinle & Düzenle'
                  : 'Metni Düzenle'}
            </button>
          </div>
        </div>

        {trBusy && (
          <div className="flex items-center gap-2 rounded-md border border-[#C4C9D4]/20 bg-[#070609]/80 px-3 py-2 text-xs text-[#EAECEF]">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#C4C9D4]" />
            <span>{aiTranscriptProgress || 'Yapay zeka düzenleme yapıyor...'}</span>
          </div>
        )}
      </div>
    );
  };

  const activeInvitedMap = useMemo(() => {
    const map = new Map<string, HighCouncilRoomMember>();
    members.forEach((m) => map.set(m.uid, m));
    return map;
  }, [members]);

  const candidateDirectory = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return directory
      .filter((u) => u.is_active === 1 && u.is_archived !== 1)
      .filter((u) => {
        if (!q) return true;
        return (
          (u.full_name || '').toLowerCase().includes(q) ||
          (u.username || '').toLowerCase().includes(q) ||
          (u.role_title || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aCore = a.scope === 'top_executive' || a.scope === 'high_council' ? 1 : 0;
        const bCore = b.scope === 'top_executive' || b.scope === 'high_council' ? 1 : 0;
        if (aCore !== bCore) return bCore - aCore;
        const aInv = activeInvitedMap.get(a.uid)?.is_active === 1 ? 1 : 0;
        const bInv = activeInvitedMap.get(b.uid)?.is_active === 1 ? 1 : 0;
        if (aInv !== bInv) return bInv - aInv;
        return (a.full_name || '').localeCompare(b.full_name || '', 'tr');
      });
  }, [activeInvitedMap, directory, memberSearch]);

  const defaultNextMeetingTitle = useMemo(() => {
    const nowPm = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const countThisMonth = meetings.filter((m) => m.period_month === nowPm).length;
    return buildDefaultMeetingTitle(nowPm, countThisMonth);
  }, [meetings]);

  return (
    <div className="space-y-5">
      {/* Notice Toast */}
      {notice && (
        <div
          className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-sm ${
            notice.type === 'ok'
              ? 'border-[#C4C9D4]/30 bg-[#46034D]/60 text-[#EAECEF]'
              : 'border-rose-400/35 bg-rose-950/60 text-rose-100'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ml-3 text-[#C4C9D4] hover:text-white"
            aria-label="Kapat"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Room Header & Controls */}
      <div className="rounded-xl border border-[#C4C9D4]/20 bg-[#0E0C12] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-[#9A9FA8]">
              <Shield className="h-3.5 w-3.5 text-[#C4C9D4]" />
              <span>
                Yüksek Konsey Özel Odası · {onlineUsers.length} çevrimiçi
                {wsConnected ? ' · Canlı bağlantı' : ' · Yeniden bağlanıyor'}
              </span>
            </div>
            <h2 className="font-serif text-xl font-semibold tracking-tight text-[#EAECEF]">
              Gizli Konsey Sohbeti ve Sesli Toplantı Salonu
            </h2>
            <p className="text-xs text-[#9A9FA8]">
              Yalnızca Yüksek Konsey mensupları ve yetkilendirilen üyeler erişebilir. Sesli toplantılar hem ses dosyası hem konuşmacı dökümüyle aylık olarak arşivlenir.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManageMembers && (
              <button
                type="button"
                onClick={() => {
                  void refreshMembers();
                  setShowMemberModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/25 bg-[#161121] px-3.5 py-2 text-xs font-medium text-[#EAECEF] transition hover:bg-[#46034D]/60"
              >
                <Users className="h-3.5 w-3.5" />
                Üye Yönetimi
              </button>
            )}
          </div>
        </div>

        {/* Inner Tabs */}
        {!hideInnerTabs && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-[#C4C9D4]/15 pt-4">
            <button
              type="button"
              onClick={() => setInnerTab('room')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition ${
                innerTab === 'room'
                  ? 'bg-[#EAECEF] text-[#09080C]'
                  : 'border border-[#C4C9D4]/20 text-[#C4C9D4] hover:bg-[#191522] hover:text-white'
              }`}
            >
              <PhoneCall className="h-3.5 w-3.5" />
              Sohbet &amp; Sesli Toplantı
              {runningMeeting && (
                <span className="ml-1 inline-block h-2 w-2 rounded-full bg-emerald-400" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setInnerTab('history')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition ${
                innerTab === 'history'
                  ? 'bg-[#EAECEF] text-[#09080C]'
                  : 'border border-[#C4C9D4]/20 text-[#C4C9D4] hover:bg-[#191522] hover:text-white'
              }`}
            >
              <Archive className="h-3.5 w-3.5" />
              Toplantı Geçmişi &amp; Kayıtlar ({meetings.length})
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: CHAT & LIVE VOICE MEETING */}
      {innerTab === 'room' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Voice Meeting Panel */}
          <div className="space-y-4 xl:col-span-5">
            <div className="rounded-xl border border-[#C4C9D4]/20 bg-[#0E0C12] p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Headphones className="h-4 w-4 text-[#C4C9D4]" />
                  <h3 className="font-serif text-base font-semibold text-[#EAECEF]">
                    Sesli Konsey Toplantısı
                  </h3>
                </div>
                {inCall && (
                  <span className="inline-flex items-center gap-1.5 rounded border border-rose-400/40 bg-rose-950/60 px-2 py-0.5 font-mono text-[11px] font-medium text-rose-200 tabular-nums">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                    KAYITTA · {formatDurationClock(callElapsedSec)}
                  </span>
                )}
              </div>

              {!inCall ? (
                <div className="mt-4 space-y-4">
                  {runningMeeting ? (
                    <div className="rounded-lg border border-emerald-400/30 bg-emerald-950/25 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-emerald-300">
                          Devam Eden Toplantı
                        </span>
                        <span className="font-mono text-[11px] text-[#C4C9D4] tabular-nums">
                          {callParticipants.length} katılımcı
                        </span>
                      </div>
                      <p className="font-serif text-base font-semibold text-[#EAECEF]">
                        {serverActiveMeetingTitle || runningMeeting.title}
                      </p>
                      <p className="text-xs text-[#9A9FA8]">
                        Başlatan: {runningMeeting.started_by_name} · {formatDateTime(runningMeeting.started_at)}
                      </p>
                      <button
                        type="button"
                        disabled={callBusy}
                        onClick={handleJoinRunningMeeting}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#EAECEF] px-4 py-2.5 text-sm font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-50"
                      >
                        <PhoneCall className="h-4 w-4" />
                        {callBusy ? 'Bağlanıyor...' : 'Sesli Toplantıya Katıl'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <label className="block space-y-1.5">
                        <span className="text-xs text-[#9A9FA8]">Toplantı Başlığı (isteğe bağlı)</span>
                        <input
                          type="text"
                          value={customMeetingTitle}
                          onChange={(e) => setCustomMeetingTitle(e.target.value)}
                          placeholder={defaultNextMeetingTitle}
                          className="w-full rounded-lg border border-[#C4C9D4]/25 bg-[#070609] px-3 py-2 text-sm text-[#EAECEF] placeholder-[#9A9FA8]/60 focus:border-[#C4C9D4] focus:outline-none"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={callBusy}
                        onClick={handleStartNewMeeting}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#EAECEF] px-4 py-2.5 text-sm font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-50"
                      >
                        <PhoneCall className="h-4 w-4" />
                        {callBusy ? 'Başlatılıyor...' : 'Sesli Toplantı Başlat'}
                      </button>
                      <p className="text-[11px] leading-relaxed text-[#9A9FA8]">
                        Toplantı başladığında tüm katılımcı sesleri tek bir ses kaydında birleştirilir ve her konuşmacının sözleri kendi adıyla metin dökümüne eklenir.
                      </p>
                    </div>
                  )}

                  {/* Online Roster */}
                  <div className="border-t border-[#C4C9D4]/15 pt-4">
                    <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[#9A9FA8]">
                      Odada Çevrimiçi ({onlineUsers.length})
                    </p>
                    {onlineUsers.length === 0 ? (
                      <p className="text-xs text-[#9A9FA8]">Şu an başka çevrimiçi üye yok.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {onlineUsers.map((u) => (
                          <div
                            key={u.uid}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/20 bg-[#070609] px-2.5 py-1.5 text-xs text-[#EAECEF]"
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                u.inCall ? 'bg-emerald-400' : 'bg-[#C4C9D4]/70'
                              }`}
                            />
                            <span>{u.full_name}</span>
                            {u.inCall && <span className="text-[10px] text-emerald-300">· görüşmede</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  <div className="rounded-lg border border-[#C4C9D4]/20 bg-[#070609]/80 p-3">
                    <p className="font-serif text-sm font-semibold text-[#EAECEF]">
                      {activeMeeting?.title || 'Yüksek Konsey Toplantısı'}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#9A9FA8] tabular-nums">
                      Ses Kaydı: {formatBytesShort(recordingBytes)}
                      {recordingSegmentsSaved > 0 ? ` · ${recordingSegmentsSaved} bölüm kaydedildi` : ''}
                      {transcribingNow ? ' · Konuşma yazıya dökülüyor...' : ''}
                    </p>
                  </div>

                  {audioBlocked && (
                    <button
                      type="button"
                      onClick={() => void unlockSpeakers()}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-amber-400/50 bg-amber-950/50 px-3 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-900/60"
                    >
                      <Volume2 className="h-4 w-4" />
                      Sesleri Duymak İçin Hoparlörleri Aç
                    </button>
                  )}

                  {/* Live Mic Level Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-[#9A9FA8]">
                      <span>{isMuted ? 'Mikrofonunuz kapalı' : 'Mikrofonunuz aktif — ses karşıya gidiyor'}</span>
                      <span className="font-mono tabular-nums">{isMuted ? '0%' : `${micLevel}%`}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#070609]">
                      <div
                        className={`h-full rounded-full transition-all duration-75 ${
                          isMuted ? 'bg-rose-400/40' : micLevel > 12 ? 'bg-emerald-400' : 'bg-[#C4C9D4]/60'
                        }`}
                        style={{ width: `${isMuted ? 0 : Math.max(2, micLevel)}%` }}
                      />
                    </div>
                  </div>

                  {/* Participant Grid */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {callParticipants.map((p) => {
                      const isMe = p.uid === currentUser.uid;
                      const mode = peerAudioModes[p.connId];
                      const statusText = isMe
                        ? 'Mikrofon'
                        : mode === 'p2p'
                          ? 'Doğrudan ses'
                          : mode === 'relay'
                            ? 'Canlı aktarım'
                            : 'Bağlanıyor...';
                      return (
                        <div
                          key={p.connId}
                          className={`flex items-center justify-between rounded-lg border px-3 py-2.5 transition ${
                            p.speaking
                              ? 'border-emerald-400/70 bg-emerald-950/30 shadow-[0_0_16px_rgba(52,211,153,0.18)]'
                              : 'border-[#C4C9D4]/20 bg-[#070609]'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-[#EAECEF]">
                              {p.full_name}
                              {isMe ? ' (Siz)' : ''}
                            </p>
                            <p className="truncate text-[10px] text-[#9A9FA8]">
                              {p.role_title || 'Yüksek Konsey'} ·{' '}
                              <span
                                className={
                                  mode === 'p2p' || mode === 'relay' ? 'text-emerald-300' : 'text-[#9A9FA8]'
                                }
                              >
                                {statusText}
                              </span>
                            </p>
                          </div>
                          <div className="ml-2 shrink-0">
                            {p.muted ? (
                              <MicOff className="h-3.5 w-3.5 text-rose-300" />
                            ) : (
                              <Mic
                                className={`h-3.5 w-3.5 ${
                                  p.speaking ? 'text-emerald-300' : 'text-[#9A9FA8]'
                                }`}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Call Controls */}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                        isMuted
                          ? 'border-rose-400/50 bg-rose-950/50 text-rose-200'
                          : 'border-[#C4C9D4]/25 bg-[#161121] text-[#EAECEF] hover:bg-[#46034D]/60'
                      }`}
                    >
                      {isMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                      {isMuted ? 'Sesi Aç' : 'Sessize Al'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void unlockSpeakers()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#C4C9D4]/25 px-3 py-2 text-xs font-medium text-[#C4C9D4] transition hover:bg-[#191522] hover:text-white"
                      title="Hoparlörleri yeniden başlat"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      Hoparlör
                    </button>
                    <button
                      type="button"
                      disabled={callBusy}
                      onClick={handleLeaveCallOnly}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#C4C9D4]/25 px-3 py-2 text-xs font-medium text-[#C4C9D4] transition hover:bg-[#191522] hover:text-white disabled:opacity-50"
                    >
                      <PhoneOff className="h-3.5 w-3.5" />
                      Ayrıl
                    </button>
                    <button
                      type="button"
                      disabled={callBusy}
                      onClick={handleEndAndArchiveMeeting}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#EAECEF] px-3 py-2.5 text-xs font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-50"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      {callBusy ? 'Kaydediliyor...' : 'Toplantıyı Bitir ve Arşivle'}
                    </button>
                  </div>

                  {/* Live Transcript Stream */}
                  <div className="border-t border-[#C4C9D4]/15 pt-3 space-y-2">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-[#9A9FA8]">
                      Canlı Konuşma Dökümü ({liveTranscripts.length})
                    </p>
                    <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-[#C4C9D4]/15 bg-[#070609]/80 p-3">
                      {liveTranscripts.length === 0 ? (
                        <p className="text-xs text-[#9A9FA8]">
                          Konuşulduğunda her katılımcının sözü kendi adıyla burada otomatik olarak görünür.
                        </p>
                      ) : (
                        liveTranscripts.map((t) => (
                          <div key={t.id} className="text-xs leading-relaxed">
                            <span className="font-mono text-[10px] text-[#9A9FA8] tabular-nums">
                              [{t.timestamp_label}]
                            </span>{' '}
                            <span className="font-semibold text-[#C4C9D4]">{t.speaker_name}:</span>{' '}
                            <span className="text-[#EAECEF]">{t.spoken_text}</span>
                            {t.source === 'manual_note' && (
                              <span className="ml-1 text-[10px] text-[#9A9FA8]">(not)</span>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                    <form onSubmit={handleSaveManualNote} className="flex gap-2">
                      <input
                        type="text"
                        value={manualNoteDraft}
                        onChange={(e) => setManualNoteDraft(e.target.value)}
                        placeholder="Tutanağa hızlı karar / not ekle..."
                        className="flex-1 rounded-lg border border-[#C4C9D4]/20 bg-[#070609] px-3 py-1.5 text-xs text-[#EAECEF] placeholder-[#9A9FA8]/60 focus:border-[#C4C9D4] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={savingNote || !manualNoteDraft.trim()}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#C4C9D4]/25 bg-[#161121] px-3 py-1.5 text-xs font-medium text-[#EAECEF] hover:bg-[#46034D]/60 disabled:opacity-40"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Ekle
                      </button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Group Chat Stream */}
          <div className="flex min-h-[540px] flex-col rounded-xl border border-[#C4C9D4]/20 bg-[#0E0C12] xl:col-span-7">
            <div className="flex items-center justify-between border-b border-[#C4C9D4]/15 px-5 py-3.5">
              <div>
                <h3 className="font-serif text-base font-semibold text-[#EAECEF]">Konsey Yazışma Odası</h3>
                <p className="text-[11px] text-[#9A9FA8]">
                  Mesajlar kalıcı olarak saklanır ve silinemez · {messages.length} kayıt
                </p>
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 max-h-[520px]">
              {messages.length === 0 ? (
                <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center text-xs text-[#9A9FA8]">
                  <Shield className="mb-2 h-6 w-6 opacity-40" />
                  <p>Henüz Yüksek Konsey mesajı bulunmuyor.</p>
                  <p className="mt-1 opacity-75">İlk mesajı veya dosyayı aşağıdan paylaşabilirsiniz.</p>
                </div>
              ) : (
                messages.map((m) => {
                  const isMine = m.sender_uid === currentUser.uid;
                  if (m.message_type === 'meeting_event') {
                    return (
                      <div
                        key={m.id}
                        className="rounded-lg border border-[#C4C9D4]/20 bg-[#46034D]/35 px-4 py-2.5 text-xs text-[#EAECEF]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <PhoneCall className="h-3.5 w-3.5 text-[#C4C9D4]" />
                            {m.content_text}
                          </span>
                          <span className="font-mono text-[10px] text-[#C4C9D4] tabular-nums">
                            {formatDateTime(m.created_at)}
                          </span>
                        </div>
                        {m.meeting_id && (
                          <button
                            type="button"
                            onClick={() => {
                              setInnerTab('history');
                              const found = meetings.find((mt) => mt.id === m.meeting_id);
                              if (found) void toggleExpandMeeting(found);
                            }}
                            className="mt-1.5 text-[11px] font-medium text-[#C4C9D4] underline decoration-[#C4C9D4]/40 underline-offset-2 hover:text-white"
                          >
                            Toplantı kaydına ve döküme git
                          </button>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div className="mb-1 flex items-center gap-1.5 px-1 text-[11px] text-[#9A9FA8]">
                        <span className="font-medium text-[#C4C9D4]">{m.sender_name}</span>
                        {m.sender_title && <span>· {m.sender_title}</span>}
                        <span className="font-mono text-[10px] tabular-nums">
                          · {formatDateTime(m.created_at)}
                        </span>
                      </div>
                      <div
                        className={`max-w-[85%] rounded-xl border px-4 py-2.5 text-sm leading-relaxed ${
                          isMine
                            ? 'border-[#C4C9D4]/30 bg-[#46034D]/65 text-[#EAECEF]'
                            : 'border-[#C4C9D4]/20 bg-[#070609] text-[#EAECEF]'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.content_text}</p>
                        {m.attachments && m.attachments.length > 0 && (
                          <div className="mt-2.5 space-y-1.5">
                            {m.attachments.map((att) => (
                              <button
                                key={att.id}
                                type="button"
                                onClick={async () => {
                                  try {
                                    const { meta, blob } = await fetchFileBlob(att.id);
                                    triggerDownload(blob, meta.original_name || att.original_name);
                                  } catch {
                                    flash('err', 'Ek indirilemedi.');
                                  }
                                }}
                                className="flex w-full items-center justify-between gap-2 rounded border border-[#C4C9D4]/20 bg-[#0E0C12] px-2.5 py-1.5 text-left text-xs text-[#C4C9D4] transition hover:border-[#C4C9D4]/45 hover:text-white"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <Paperclip className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate">{att.original_name}</span>
                                </span>
                                <span className="shrink-0 font-mono text-[10px] tabular-nums">
                                  {formatBytesShort(att.size_bytes)}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Composer */}
            <form onSubmit={handleSendMessage} className="border-t border-[#C4C9D4]/15 p-4 space-y-2.5">
              {pendingFiles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pendingFiles.map((f, idx) => (
                    <span
                      key={`${f.name}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded border border-[#C4C9D4]/25 bg-[#070609] px-2.5 py-1 text-[11px] text-[#C4C9D4]"
                    >
                      <Paperclip className="h-3 w-3" />
                      <span className="max-w-[160px] truncate">{f.name}</span>
                      <button
                        type="button"
                        onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#9A9FA8] hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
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
                    const list = Array.from(e.target.files || []);
                    if (list.length > 0) setPendingFiles((prev) => [...prev, ...list].slice(0, 6));
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#C4C9D4]/25 bg-[#070609] text-[#C4C9D4] transition hover:bg-[#191522] hover:text-white"
                  title="Dosya ekle"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <textarea
                  rows={1}
                  value={draftMsg}
                  onChange={(e) => setDraftMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendMessage(e as unknown as React.FormEvent);
                    }
                  }}
                  placeholder="Yüksek Konsey üyelerine mesaj yazın..."
                  className="max-h-32 min-h-[40px] flex-1 resize-y rounded-lg border border-[#C4C9D4]/25 bg-[#070609] px-3.5 py-2 text-sm text-[#EAECEF] placeholder-[#9A9FA8]/60 focus:border-[#C4C9D4] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sendingMsg || (!draftMsg.trim() && pendingFiles.length === 0)}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#EAECEF] px-4 text-xs font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  {sendingMsg ? 'Gönderiliyor...' : 'Gönder'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 2: MONTHLY-ARCHIVED MEETING HISTORY */}
      {innerTab === 'history' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#C4C9D4]/20 bg-[#0E0C12] p-4">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9A9FA8]" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Toplantı başlığı, katılımcı veya dönem ara..."
                className="w-full rounded-lg border border-[#C4C9D4]/25 bg-[#070609] py-2 pl-9 pr-3 text-sm text-[#EAECEF] placeholder-[#9A9FA8]/60 focus:border-[#C4C9D4] focus:outline-none"
              />
            </div>
            <select
              value={historyMonth}
              onChange={(e) => setHistoryMonth(e.target.value)}
              className="rounded-lg border border-[#C4C9D4]/25 bg-[#070609] px-3 py-2 text-sm text-[#EAECEF] focus:border-[#C4C9D4] focus:outline-none"
            >
              <option value="all">Tüm Aylar ({meetings.length})</option>
              {availableMonths.map((pm) => (
                <option key={pm} value={pm}>
                  {formatTurkishMonthLabel(pm)} ({meetings.filter((m) => m.period_month === pm).length})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={meetingsLoading}
              onClick={() => void refreshMeetingsFallback(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/25 bg-[#070609] px-3 py-2 text-xs font-medium text-[#EAECEF] transition hover:bg-[#191522] disabled:opacity-50"
            >
              {meetingsLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Clock className="h-3.5 w-3.5" />
              )}
              {meetingsLoading ? 'Yükleniyor...' : 'Yenile'}
            </button>
          </div>

          {meetingsError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-400/40 bg-rose-950/45 px-4 py-3 text-xs text-rose-100">
              <span>Toplantı kayıtları yüklenirken hata oluştu: {meetingsError}</span>
              <button
                type="button"
                onClick={() => void refreshMeetingsFallback(true)}
                className="rounded-lg border border-rose-300/40 bg-rose-900/50 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800/60"
              >
                Tekrar Dene
              </button>
            </div>
          )}

          {meetingsLoading && meetings.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-[#C4C9D4]/20 bg-[#0E0C12] p-10 text-sm text-[#C4C9D4]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Toplantı kayıtları yükleniyor...
            </div>
          ) : groupedMeetings.length === 0 ? (
            <div className="rounded-xl border border-[#C4C9D4]/20 bg-[#0E0C12] p-10 text-center text-sm text-[#9A9FA8]">
              {meetingsError
                ? 'Kayıtlara şu anda ulaşılamadı. Lütfen yukarıdaki "Tekrar Dene" düğmesine basın.'
                : 'Arşivlenmiş Yüksek Konsey toplantısı bulunamadı.'}
            </div>
          ) : (
            groupedMeetings.map((group) => (
              <div key={group.period_month} className="space-y-3">
                <h3 className="font-serif text-lg font-semibold text-[#EAECEF]">
                  {group.label} · {group.items.length} toplantı
                </h3>
                <div className="space-y-3">
                  {group.items.map((mt) => {
                    const isOpen = expandedMeetingId === mt.id;
                    const transcripts = historyTranscripts[mt.id] || [];
                    const audioAtts = mt.audio_attachments || [];
                    return (
                      <div
                        key={mt.id}
                        className="rounded-xl border border-[#C4C9D4]/20 bg-[#0E0C12] p-5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="font-serif text-base font-semibold text-[#EAECEF]">
                                {mt.title}
                              </h4>
                              <span
                                className={`rounded border px-2 py-0.5 text-[10px] font-medium ${
                                  mt.status === 'active'
                                    ? 'border-emerald-400/40 bg-emerald-950/40 text-emerald-200'
                                    : 'border-[#C4C9D4]/25 bg-[#070609] text-[#C4C9D4]'
                                }`}
                              >
                                {mt.status === 'active' ? 'Devam Ediyor' : 'Arşivlendi'}
                              </span>
                            </div>
                            <p className="flex flex-wrap items-center gap-2 text-xs text-[#9A9FA8]">
                              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                <Clock className="h-3 w-3" />
                                {formatDateTime(mt.started_at)}
                              </span>
                              <span>· Süre: {formatDurationClock(mt.duration_sec)}</span>
                              <span>· {mt.participant_names.length} katılımcı</span>
                              <span>· {audioAtts.length} ses kaydı</span>
                              <span>· {mt.transcript_count} döküm satırı</span>
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void toggleExpandMeeting(mt)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/25 px-3 py-1.5 text-xs font-medium text-[#EAECEF] transition hover:bg-[#191522]"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              {isOpen ? 'Gizle' : 'Kayıt ve Dökümü Aç'}
                            </button>
                            <button
                              type="button"
                              disabled={exportingPdfId === mt.id}
                              onClick={() => void handleExportPdf(mt)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#EAECEF] px-3 py-1.5 text-xs font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-50"
                            >
                              <Download className="h-3.5 w-3.5" />
                              {exportingPdfId === mt.id ? 'Hazırlanıyor...' : 'PDF Tutanak İndir'}
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="mt-4 space-y-4 border-t border-[#C4C9D4]/15 pt-4">
                            {/* Participants */}
                            <div className="text-xs text-[#9A9FA8]">
                              <span className="font-medium text-[#C4C9D4]">Katılımcılar:</span>{' '}
                              {mt.participant_names.join(', ') || '-'}
                            </div>

                            {/* Audio Recordings */}
                            <div className="space-y-2">
                              <p className="text-xs font-semibold uppercase tracking-wider text-[#9A9FA8]">
                                Ses Kayıtları ({audioAtts.length})
                              </p>
                              {audioAtts.length === 0 ? (
                                <p className="text-xs text-[#9A9FA8]">
                                  Bu toplantıya ait kaydedilmiş ses dosyası bulunmuyor.
                                </p>
                              ) : (
                                <div className="space-y-2.5">
                                  {/* Unified Full-Duration Meeting Audio Card (fixes multi-segment & WebM Infinity duration issues!) */}
                                  {(() => {
                                    const totalSize = audioAtts.reduce((s, a) => s + (a.size_bytes || 0), 0);
                                    const mInfo = mergedAudioInfoMap[mt.id];
                                    const mUrl = mergedAudioUrlMap[mt.id];
                                    const mBusy = mergedAudioBusyMap[mt.id] || '';
                                    const mProg = mergedAudioProgressMap[mt.id] || '';
                                    const hasRealGap =
                                      mInfo &&
                                      mt.duration_sec > 180 &&
                                      mInfo.totalDurationSec > 0 &&
                                      mInfo.totalDurationSec + 120 < mt.duration_sec;

                                    return (
                                      <div className="rounded-lg border border-[#C4C9D4]/30 bg-[#46034D]/20 px-3.5 py-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2.5">
                                          <div className="min-w-0">
                                            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EAECEF]">
                                              <Headphones className="h-3.5 w-3.5 text-[#C4C9D4]" />
                                              Tam Toplantı Ses Kaydı
                                              {audioAtts.length > 1 ? ` (${audioAtts.length} bölüm birleşik)` : ''}
                                            </p>
                                            <p className="mt-0.5 font-mono text-[11px] text-[#C4C9D4]/90 tabular-nums">
                                              Toplantı süresi: {formatDurationClock(mt.duration_sec)}
                                              {mInfo
                                                ? ` · Gerçek ses: ${formatTimeHMS(mInfo.totalDurationSec)}`
                                                : ''}
                                              {` · Toplam: ${formatBytesShort(totalSize)}`}
                                            </p>
                                          </div>
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {!mUrl && (
                                              <button
                                                type="button"
                                                disabled={Boolean(mBusy)}
                                                onClick={() => void handleLoadFullMergedAudio(mt)}
                                                className="inline-flex items-center gap-1.5 rounded border border-[#C4C9D4]/35 bg-[#0E0C12] px-2.5 py-1.5 text-[11px] font-semibold text-[#EAECEF] transition hover:bg-[#46034D]/70 disabled:opacity-50"
                                              >
                                                {mBusy === 'play' ? (
                                                  <Loader2 className="h-3 w-3 animate-spin" />
                                                ) : (
                                                  <Volume2 className="h-3 w-3" />
                                                )}
                                                {mBusy === 'play' ? 'Hazırlanıyor...' : 'Tamamını Dinle'}
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              disabled={Boolean(mBusy)}
                                              onClick={() => void handleDownloadFullMergedAudio(mt)}
                                              className="inline-flex items-center gap-1.5 rounded bg-[#EAECEF] px-2.5 py-1.5 text-[11px] font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-50"
                                            >
                                              {mBusy === 'download' ? (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                              ) : (
                                                <Download className="h-3 w-3" />
                                              )}
                                              {mBusy === 'download' ? 'Birleştiriliyor...' : 'Tüm Kaydı İndir (MP3)'}
                                            </button>
                                          </div>
                                        </div>

                                        {mProg && (
                                          <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-[#C4C9D4]">
                                            <Loader2 className="h-3 w-3 animate-spin" />
                                            {mProg}
                                          </p>
                                        )}

                                        {hasRealGap && (
                                          <div className="mt-2 rounded border border-amber-400/40 bg-amber-950/35 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-100">
                                            Arşivde kayıtlı ses dosyalarının toplam gerçek süresi{' '}
                                            <span className="font-mono font-semibold">{formatTimeHMS(mInfo.totalDurationSec)}</span>
                                            {' '}olarak görünüyor (toplantı süresi:{' '}
                                            <span className="font-mono font-semibold">{formatDurationClock(mt.duration_sec)}</span>
                                            ). Önceki kayıtta eksik bölüm kaydedilmemiş olabilir; bundan sonraki toplantılarda kesintisiz bölüm kaydı ve anlık arşivleme aktiftir.
                                          </div>
                                        )}

                                        {mUrl && (
                                          <audio
                                            controls
                                            preload="metadata"
                                            src={mUrl}
                                            className="mt-2.5 h-9 w-full accent-[#680571]"
                                          />
                                        )}
                                      </div>
                                    );
                                  })()}

                                  {audioAtts.length > 1 && (
                                    <p className="pt-1 text-[11px] font-medium text-[#9A9FA8]">
                                      Ayrı ses bölümleri (tek tek incelemek için):
                                    </p>
                                  )}
                                  {audioAtts.map((att, idx) => (
                                    <HcAudioPlayer
                                      key={att.id}
                                      attachment={att}
                                      segmentIndex={idx}
                                      segmentTotal={audioAtts.length}
                                      probedDurationSec={mergedAudioInfoMap[mt.id]?.segmentDurations?.[att.id]}
                                      onTranscribeAndReport={() =>
                                        void handleTranscribeAndBuildReport(mt, att)
                                      }
                                      aiBusy={aiBusyMeetingId === mt.id}
                                      aiDisabled={Boolean(aiBusyMeetingId)}
                                    />
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* One-Click AI Reporting Bar */}
                            <div className="rounded-lg border border-[#C4C9D4]/25 bg-[#46034D]/25 p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2.5">
                                <div className="min-w-0">
                                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EAECEF]">
                                    <Sparkles className="h-3.5 w-3.5 text-[#C4C9D4]" />
                                    Yapay Zeka Raporlama
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-[#9A9FA8]">
                                    Tek tuşla ses kaydını birebir metne çevirip hedef listesi, yapılacaklar ve kişi görevleriyle PDF raporu oluşturun.
                                  </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  {audioAtts.length > 0 && (
                                    <button
                                      type="button"
                                      disabled={Boolean(aiBusyMeetingId)}
                                      onClick={() => void handleTranscribeAndBuildReport(mt)}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#EAECEF] px-3 py-1.5 text-xs font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-50"
                                    >
                                      {aiBusyMeetingId === mt.id ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Sparkles className="h-3.5 w-3.5" />
                                      )}
                                      {audioAtts.length > 1
                                        ? 'Tüm Ses Kayıtlarını Metne Çevir & Rapor Oluştur'
                                        : 'Ses Kaydını Metne Çevir & Rapor Oluştur'}
                                    </button>
                                  )}
                                  {(audioAtts.length > 0 || transcripts.length > 0 || mt.transcript_count > 0 || Boolean(aiTranscriptTexts[mt.id])) && (
                                    <button
                                      type="button"
                                      disabled={Boolean(aiBusyMeetingId)}
                                      onClick={() => void handleOpenAiTranscriptEditor(mt)}
                                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                                        aiEditorOpenMap[mt.id]
                                          ? 'border-[#C4C9D4]/60 bg-[#680571] text-white'
                                          : 'border-[#C4C9D4]/35 bg-[#46034D]/70 text-[#EAECEF] hover:bg-[#680571]'
                                      }`}
                                    >
                                      <Headphones className="h-3.5 w-3.5" />
                                      Yapay Zeka ile Düzenle (Ses + Metin)
                                    </button>
                                  )}
                                  {(transcripts.length > 0 || mt.transcript_count > 0) && (
                                    <button
                                      type="button"
                                      disabled={Boolean(aiBusyMeetingId)}
                                      onClick={() => void handleBuildReportFromExistingTranscript(mt)}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] px-3 py-1.5 text-xs font-medium text-[#EAECEF] transition hover:bg-[#191522] disabled:opacity-50"
                                    >
                                      <ClipboardList className="h-3.5 w-3.5" />
                                      Mevcut Dökümden AI Rapor Oluştur
                                    </button>
                                  )}
                                </div>
                              </div>

                              {aiBusyMeetingId === mt.id && (
                                <div className="mt-2.5 flex items-center gap-2 rounded-md border border-[#C4C9D4]/20 bg-[#070609]/80 px-3 py-2 text-xs text-[#EAECEF]">
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#C4C9D4]" />
                                  <span>{aiProgressText || 'Yapay zeka işlemi sürüyor...'}</span>
                                </div>
                              )}
                            </div>

                            {/* Standalone Audio + Text AI Editor (works even before generating a report!) */}
                            {!aiReports[mt.id] && aiEditorOpenMap[mt.id] && (
                              <div className="space-y-3 rounded-xl border border-[#C4C9D4]/30 bg-[#070609]/95 p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-xs font-semibold text-[#EAECEF]">
                                    Düzenlenen Konuşma Metni
                                  </p>
                                  <div className="flex flex-wrap items-center gap-2">
                                    {aiTranscriptTexts[mt.id] && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleCopyAiTranscript(aiTranscriptTexts[mt.id])
                                          }
                                          className="inline-flex items-center gap-1 rounded border border-[#C4C9D4]/25 px-2.5 py-1 text-[11px] font-medium text-[#C4C9D4] transition hover:bg-[#191522] hover:text-white"
                                        >
                                          <Copy className="h-3 w-3" />
                                          Metni Kopyala
                                        </button>
                                        <button
                                          type="button"
                                          disabled={Boolean(aiBusyMeetingId) || aiTranscriptBusyId === mt.id}
                                          onClick={() => void handleBuildReportFromCurrentAiText(mt)}
                                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#EAECEF] px-2.5 py-1 text-[11px] font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-50"
                                        >
                                          <FileText className="h-3 w-3" />
                                          Bu Metinden Detaylı PDF Rapor Oluştur
                                        </button>
                                      </>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setAiEditorOpenMap((prev) => ({
                                          ...prev,
                                          [mt.id]: false,
                                        }))
                                      }
                                      className="rounded border border-[#C4C9D4]/20 p-1 text-[#9A9FA8] hover:text-white"
                                      title="Paneli kapat"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                                {aiTranscriptTexts[mt.id] ? (
                                  <div className="max-h-72 overflow-y-auto space-y-1 rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] p-3 text-xs leading-relaxed text-[#EAECEF]">
                                    {renderFormattedTranscriptLines(aiTranscriptTexts[mt.id])}
                                  </div>
                                ) : (
                                  <p className="rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] px-3 py-2.5 text-xs text-[#9A9FA8]">
                                    Henüz metin dökümü yüklenmedi. Aşağıya bir talimat yazıp veya sesle söyleyip <strong className="text-[#EAECEF]">Sesi Dinle & Düzenle</strong> butonuna bastığınızda yapay zeka ses kaydını dinleyerek metni doğrudan oluşturup düzenler.
                                  </p>
                                )}
                                {renderAiAudioEditorBox(mt, audioAtts, false)}
                              </div>
                            )}

                            {/* Structured AI Meeting Report Panel */}
                            {aiReports[mt.id] && (() => {
                              const report = aiReports[mt.id];
                              const fullText = aiTranscriptTexts[mt.id] || '';
                              const includeTr = aiIncludeTranscriptPdf[mt.id] ?? true;
                              const showFullText = aiShowTranscriptId === mt.id;
                              const isRevising = aiRevisingMeetingId === mt.id;
                              const editDraft = aiEditDrafts[mt.id] || '';
                              const undoCount = (aiReportHistory[mt.id] || []).length;
                              const topics = report.topic_summaries || [];
                              const numericTargets = report.numeric_targets || [];
                              const deadlines = report.deadlines_and_followups || [];
                              return (
                                <div className="space-y-4 rounded-xl border border-[#C4C9D4]/30 bg-[#070609]/95 p-4">
                                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#C4C9D4]/15 pb-3">
                                    <div>
                                      <h4 className="font-serif text-base font-semibold text-[#EAECEF]">
                                        Yapay Zeka Toplantı Raporu
                                      </h4>
                                      <p className="mt-0.5 text-[11px] text-[#9A9FA8] font-mono tabular-nums">
                                        {topics.length} konu · {(report.key_decisions || []).length} karar · {numericTargets.length} sayısal hedef · {(report.goals || []).length} hedef · {(report.todos || []).length} yapılacak · {(report.assigned_tasks || []).length} kişi görevi · {deadlines.length} termin
                                      </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#C4C9D4]/20 bg-[#0E0C12] px-2.5 py-1.5 text-[11px] text-[#C4C9D4]">
                                        <input
                                          type="checkbox"
                                          checked={includeTr}
                                          onChange={(e) =>
                                            setAiIncludeTranscriptPdf((prev) => ({
                                              ...prev,
                                              [mt.id]: e.target.checked,
                                            }))
                                          }
                                          className="h-3.5 w-3.5 rounded border-[#C4C9D4]/40 accent-[#680571]"
                                        />
                                        Konuşmacı isimli dökümü PDF sonuna ekle
                                      </label>
                                      <button
                                        type="button"
                                        disabled={aiExportingReportId === mt.id}
                                        onClick={() => void handleExportAiReportPdf(mt)}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#EAECEF] px-3 py-1.5 text-xs font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-50"
                                      >
                                        {aiExportingReportId === mt.id ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <Download className="h-3.5 w-3.5" />
                                        )}
                                        {aiExportingReportId === mt.id
                                          ? 'PDF Hazırlanıyor...'
                                          : 'Detaylı PDF İndir'}
                                      </button>
                                      {canManageMembers && (
                                        <button
                                          type="button"
                                          disabled={aiSavingReportSummaryId === mt.id}
                                          onClick={() => void handleSaveAiSummaryToMeeting(mt)}
                                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/30 bg-[#46034D]/60 px-3 py-1.5 text-xs font-medium text-[#EAECEF] transition hover:bg-[#680571] disabled:opacity-50"
                                        >
                                          <Check className="h-3.5 w-3.5" />
                                          {aiSavingReportSummaryId === mt.id
                                            ? 'Kaydediliyor...'
                                            : 'Özeti Toplantıya Kaydet'}
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {/* AI Edit / Enrichment Box ("Yapay Zeka ile Düzenle") */}
                                  <div className="space-y-2.5 rounded-lg border border-[#C4C9D4]/25 bg-[#46034D]/20 p-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EAECEF]">
                                        <Pencil className="h-3.5 w-3.5 text-[#C4C9D4]" />
                                        Yapay Zeka ile Düzenle
                                      </p>
                                      {undoCount > 0 && (
                                        <button
                                          type="button"
                                          disabled={isRevising}
                                          onClick={() => handleUndoAiReport(mt.id)}
                                          className="inline-flex items-center gap-1 rounded border border-[#C4C9D4]/25 bg-[#0E0C12] px-2.5 py-1 text-[11px] font-medium text-[#C4C9D4] transition hover:bg-[#191522] hover:text-white disabled:opacity-50"
                                        >
                                          <Undo2 className="h-3 w-3" />
                                          Önceki Hâle Dön ({undoCount})
                                        </button>
                                      )}
                                    </div>
                                    <textarea
                                      rows={2}
                                      value={editDraft}
                                      onChange={(e) =>
                                        setAiEditDrafts((prev) => ({
                                          ...prev,
                                          [mt.id]: e.target.value,
                                        }))
                                      }
                                      placeholder="Eksik bir hedef, görev, karar, sayı veya düzeltme varsa yazın (ör: 'Eksik kalan hedefleri dökümden ekle', 'Kişilere verilen görevleri ayır')..."
                                      className="w-full resize-y rounded-lg border border-[#C4C9D4]/25 bg-[#070609] px-3 py-2 text-xs text-[#EAECEF] placeholder-[#9A9FA8]/65 focus:border-[#C4C9D4] focus:outline-none"
                                    />
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        {[
                                          'Eksik görevleri tekrar tara',
                                          'Sayısal hedefleri detaylandır',
                                          'Kişi dağılımını netleştir',
                                        ].map((quickCmd) => (
                                          <button
                                            key={quickCmd}
                                            type="button"
                                            disabled={isRevising || Boolean(aiBusyMeetingId)}
                                            onClick={() => void handleReviseAiReport(mt, quickCmd)}
                                            className="rounded border border-[#C4C9D4]/25 bg-[#0E0C12] px-2.5 py-1 text-[11px] text-[#C4C9D4] transition hover:border-[#C4C9D4]/50 hover:bg-[#191522] hover:text-white disabled:opacity-50"
                                          >
                                            {quickCmd}
                                          </button>
                                        ))}
                                      </div>
                                      <button
                                        type="button"
                                        disabled={
                                          isRevising ||
                                          Boolean(aiBusyMeetingId) ||
                                          editDraft.trim().length < 3
                                        }
                                        onClick={() => void handleReviseAiReport(mt)}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#EAECEF] px-3 py-1.5 text-xs font-semibold text-[#09080C] transition hover:bg-white disabled:opacity-45"
                                      >
                                        {isRevising ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <Sparkles className="h-3.5 w-3.5" />
                                        )}
                                        {isRevising ? 'Güncelleniyor...' : 'Yapay Zeka ile Güncelle'}
                                      </button>
                                    </div>
                                  </div>

                                  {/* 1. Executive Summary */}
                                  <div className="space-y-1.5">
                                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#C4C9D4]">
                                      1. Genel Özet
                                    </p>
                                    <p className="rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] px-3 py-2.5 text-xs leading-relaxed text-[#EAECEF] whitespace-pre-wrap">
                                      {report.executive_summary || 'Özet metni üretilmedi.'}
                                    </p>
                                  </div>

                                  {/* 2. Topic Summaries */}
                                  {topics.length > 0 && (
                                    <div className="space-y-1.5">
                                      <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#C4C9D4]">
                                        <MessageSquareText className="h-3.5 w-3.5" />
                                        2. Konu Başlıklarına Göre Toplantı Özeti ({topics.length})
                                      </p>
                                      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                                        {topics.map((tp, idx) => (
                                          <div
                                            key={idx}
                                            className="rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] p-3 space-y-1.5"
                                          >
                                            <p className="text-xs font-semibold text-[#EAECEF]">
                                              {tp.heading}
                                            </p>
                                            {tp.summary && (
                                              <p className="text-xs leading-relaxed text-[#C4C9D4]">
                                                {tp.summary}
                                              </p>
                                            )}
                                            {(tp.key_points || []).length > 0 && (
                                              <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-[#9A9FA8]">
                                                {tp.key_points.map((pt, pIdx) => (
                                                  <li key={pIdx}>{pt}</li>
                                                ))}
                                              </ul>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {/* 3. Key Decisions */}
                                  {(report.key_decisions || []).length > 0 && (
                                    <div className="space-y-1.5">
                                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#C4C9D4]">
                                        3. Alınan Kararlar ({report.key_decisions.length})
                                      </p>
                                      <ol className="space-y-1.5 rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] p-3 text-xs text-[#EAECEF]">
                                        {report.key_decisions.map((dec, idx) => (
                                          <li key={idx} className="flex gap-2">
                                            <span className="font-mono text-[11px] font-semibold text-[#C4C9D4] tabular-nums">
                                              {idx + 1}.
                                            </span>
                                            <span className="leading-relaxed">{dec}</span>
                                          </li>
                                        ))}
                                      </ol>
                                    </div>
                                  )}

                                  {/* 4. Numeric Targets & Quotas */}
                                  {numericTargets.length > 0 && (
                                    <div className="space-y-1.5">
                                      <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#C4C9D4]">
                                        <BarChart3 className="h-3.5 w-3.5" />
                                        4. Sayısal Hedefler ve Kotalar ({numericTargets.length})
                                      </p>
                                      <div className="overflow-x-auto rounded-lg border border-[#C4C9D4]/20 bg-[#0E0C12]">
                                        <table className="w-full text-left text-xs">
                                          <thead className="border-b border-[#C4C9D4]/15 bg-[#46034D]/45 text-[11px] text-[#EAECEF]">
                                            <tr>
                                              <th className="px-3 py-2 font-medium">Metrik / Konu</th>
                                              <th className="px-3 py-2 font-medium">Sayı / Hedef</th>
                                              <th className="px-3 py-2 font-medium">Sorumlu</th>
                                              <th className="px-3 py-2 font-medium">Süre</th>
                                              <th className="px-3 py-2 font-medium">Bağlam</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-[#C4C9D4]/10 text-[#EAECEF]">
                                            {numericTargets.map((nt, idx) => (
                                              <tr key={idx}>
                                                <td className="px-3 py-2 font-medium text-[#EAECEF]">
                                                  {nt.metric}
                                                </td>
                                                <td className="px-3 py-2 font-mono font-semibold text-[#C4C9D4] tabular-nums whitespace-nowrap">
                                                  {nt.target_value}
                                                </td>
                                                <td className="px-3 py-2 text-[#C4C9D4] whitespace-nowrap">
                                                  {nt.owner || '-'}
                                                </td>
                                                <td className="px-3 py-2 font-mono text-[11px] text-[#9A9FA8] whitespace-nowrap">
                                                  {nt.timeframe || '-'}
                                                </td>
                                                <td className="px-3 py-2 text-[#9A9FA8]">
                                                  {nt.context || '-'}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    </div>
                                  )}

                                  {/* 5. Goals */}
                                  <div className="space-y-1.5">
                                    <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#C4C9D4]">
                                      <Target className="h-3.5 w-3.5" />
                                      5. Hedef Listesi ({(report.goals || []).length})
                                    </p>
                                    {(report.goals || []).length === 0 ? (
                                      <p className="rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] px-3 py-2 text-xs text-[#9A9FA8]">
                                        Toplantıda açıkça belirtilen bir hedef tespit edilmedi.
                                      </p>
                                    ) : (
                                      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                                        {report.goals.map((g, idx) => (
                                          <div
                                            key={idx}
                                            className="rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] p-3"
                                          >
                                            <div className="flex items-start justify-between gap-2">
                                              <p className="text-xs font-semibold text-[#EAECEF]">
                                                {g.title}
                                              </p>
                                              {g.target_date && (
                                                <span className="shrink-0 font-mono text-[11px] text-[#9A9FA8]">
                                                  {g.target_date}
                                                </span>
                                              )}
                                            </div>
                                            {g.owner && (
                                              <p className="mt-1 text-[11px] font-medium text-[#C4C9D4]">
                                                Sorumlu: {g.owner}
                                              </p>
                                            )}
                                            {g.detail && (
                                              <p className="mt-1 text-xs leading-relaxed text-[#9A9FA8]">
                                                {g.detail}
                                              </p>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>

                                  {/* 6. Todos */}
                                  <div className="space-y-1.5">
                                    <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#C4C9D4]">
                                      <ListChecks className="h-3.5 w-3.5" />
                                      6. Yapılacaklar Listesi ({(report.todos || []).length})
                                    </p>
                                    {(report.todos || []).length === 0 ? (
                                      <p className="rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] px-3 py-2 text-xs text-[#9A9FA8]">
                                        Yapılacaklar maddesi tespit edilmedi.
                                      </p>
                                    ) : (
                                      <div className="space-y-1.5 rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] p-3">
                                        {report.todos.map((td, idx) => {
                                          const prClass =
                                            td.priority === 'Yüksek'
                                              ? 'border-rose-400/35 bg-rose-950/50 text-rose-200'
                                              : td.priority === 'Düşük'
                                                ? 'border-[#C4C9D4]/20 bg-[#191522] text-[#9A9FA8]'
                                                : 'border-amber-400/30 bg-amber-950/40 text-amber-200';
                                          return (
                                            <div
                                              key={idx}
                                              className="flex flex-wrap items-start justify-between gap-2 border-b border-[#C4C9D4]/10 pb-1.5 text-xs last:border-b-0 last:pb-0"
                                            >
                                              <div className="flex min-w-0 flex-1 items-start gap-2">
                                                <CheckSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A9FA8]" />
                                                <div className="min-w-0">
                                                  <span className="leading-relaxed text-[#EAECEF]">
                                                    {td.item}
                                                  </span>
                                                  {td.owner && (
                                                    <span className="ml-2 text-[11px] font-medium text-[#C4C9D4]">
                                                      ({td.owner})
                                                    </span>
                                                  )}
                                                </div>
                                              </div>
                                              <div className="flex shrink-0 items-center gap-2">
                                                {td.due_date && (
                                                  <span className="font-mono text-[11px] text-[#9A9FA8]">
                                                    {td.due_date}
                                                  </span>
                                                )}
                                                <span
                                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${prClass}`}
                                                >
                                                  {td.priority || 'Orta'}
                                                </span>
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>

                                  {/* 7. Assigned Tasks */}
                                  <div className="space-y-1.5">
                                    <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#C4C9D4]">
                                      <Users className="h-3.5 w-3.5" />
                                      7. Kişilere Verilen Görevler ve Görev Dağılımı ({(report.assigned_tasks || []).length})
                                    </p>
                                    {(report.assigned_tasks || []).length === 0 ? (
                                      <p className="rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] px-3 py-2 text-xs text-[#9A9FA8]">
                                        Belirli bir kişiye atanmış görev tespit edilmedi.
                                      </p>
                                    ) : (
                                      <div className="overflow-x-auto rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12]">
                                        <table className="w-full text-left text-xs">
                                          <thead className="border-b border-[#C4C9D4]/15 bg-[#191522]/70 text-[11px] text-[#9A9FA8]">
                                            <tr>
                                              <th className="px-3 py-2 font-medium">Kişi</th>
                                              <th className="px-3 py-2 font-medium">Görev</th>
                                              <th className="px-3 py-2 font-medium">Son Tarih</th>
                                              <th className="px-3 py-2 font-medium">Not</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-[#C4C9D4]/10 text-[#EAECEF]">
                                            {report.assigned_tasks.map((tk, idx) => (
                                              <tr key={idx}>
                                                <td className="px-3 py-2 font-semibold text-[#C4C9D4] whitespace-nowrap">
                                                  {tk.assignee || '-'}
                                                </td>
                                                <td className="px-3 py-2 leading-relaxed">
                                                  {tk.task}
                                                </td>
                                                <td className="px-3 py-2 font-mono text-[11px] text-[#9A9FA8] whitespace-nowrap">
                                                  {tk.due_date || '-'}
                                                </td>
                                                <td className="px-3 py-2 text-[#9A9FA8]">
                                                  {tk.note || '-'}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>

                                  {/* 8. Deadlines & Follow-ups */}
                                  {deadlines.length > 0 && (
                                    <div className="space-y-1.5">
                                      <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#C4C9D4]">
                                        <Calendar className="h-3.5 w-3.5" />
                                        8. Tarihler, Terminler ve Takip Planı ({deadlines.length})
                                      </p>
                                      <div className="overflow-x-auto rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12]">
                                        <table className="w-full text-left text-xs">
                                          <thead className="border-b border-[#C4C9D4]/15 bg-[#191522]/70 text-[11px] text-[#9A9FA8]">
                                            <tr>
                                              <th className="px-3 py-2 font-medium">Tarih / Dönem</th>
                                              <th className="px-3 py-2 font-medium">İş / Kontrol / Teslimat</th>
                                              <th className="px-3 py-2 font-medium">Sorumlu</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-[#C4C9D4]/10 text-[#EAECEF]">
                                            {deadlines.map((dl, idx) => (
                                              <tr key={idx}>
                                                <td className="px-3 py-2 font-mono font-semibold text-[#C4C9D4] whitespace-nowrap">
                                                  {dl.date_or_period || '-'}
                                                </td>
                                                <td className="px-3 py-2 leading-relaxed">
                                                  {dl.event || '-'}
                                                </td>
                                                <td className="px-3 py-2 text-[#9A9FA8] whitespace-nowrap">
                                                  {dl.responsible || '-'}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    </div>
                                  )}

                                  {/* 9. Open Questions */}
                                  {(report.open_questions || []).length > 0 && (
                                    <div className="space-y-1.5">
                                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#C4C9D4]">
                                        9. Açık Kalan Konular ve Bekleyen Maddeler
                                      </p>
                                      <ul className="list-disc space-y-1 rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] py-2.5 pl-7 pr-3 text-xs text-[#EAECEF]">
                                        {report.open_questions.map((q, idx) => (
                                          <li key={idx} className="leading-relaxed">
                                            {q}
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  )}

                                  {/* Collapsible Speaker-Attributed Verbatim Transcript + Multimodal Audio/Text AI Edit */}
                                  <div className="space-y-3 border-t border-[#C4C9D4]/15 pt-3">
                                    {fullText && (
                                      <>
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setAiShowTranscriptId(showFullText ? '' : mt.id)
                                            }
                                            className="text-xs font-medium text-[#C4C9D4] hover:text-white"
                                          >
                                            {showFullText
                                              ? 'Tam Konuşma Metnini Gizle'
                                              : 'Tam Konuşma Metnini Göster (Konuşmacı İsimli)'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => void handleCopyAiTranscript(fullText)}
                                            className="inline-flex items-center gap-1 rounded border border-[#C4C9D4]/25 px-2.5 py-1 text-[11px] font-medium text-[#C4C9D4] transition hover:bg-[#191522] hover:text-white"
                                          >
                                            <Copy className="h-3 w-3" />
                                            Metni Kopyala
                                          </button>
                                        </div>
                                        {showFullText && (
                                          <div className="max-h-96 overflow-y-auto space-y-1 rounded-lg border border-[#C4C9D4]/15 bg-[#0E0C12] p-3 text-xs leading-relaxed text-[#EAECEF]">
                                            {renderFormattedTranscriptLines(fullText)}
                                          </div>
                                        )}
                                      </>
                                    )}
                                    {renderAiAudioEditorBox(mt, audioAtts, true)}
                                  </div>
                                </div>
                              );
                            })()}

                            {/* Summary Notes */}
                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <p className="text-xs font-semibold uppercase tracking-wider text-[#9A9FA8]">
                                  Toplantı Özeti / Alınan Kararlar
                                </p>
                                {canManageMembers && editingSummaryId !== mt.id && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingSummaryId(mt.id);
                                      setSummaryDraft(mt.summary_notes || '');
                                    }}
                                    className="text-[11px] font-medium text-[#C4C9D4] hover:text-white"
                                  >
                                    Özeti Düzenle
                                  </button>
                                )}
                              </div>
                              {editingSummaryId === mt.id ? (
                                <div className="space-y-2">
                                  <textarea
                                    rows={3}
                                    value={summaryDraft}
                                    onChange={(e) => setSummaryDraft(e.target.value)}
                                    placeholder="Önemli kararları ve özet notları yazın..."
                                    className="w-full rounded-lg border border-[#C4C9D4]/25 bg-[#070609] px-3 py-2 text-xs text-[#EAECEF] focus:border-[#C4C9D4] focus:outline-none"
                                  />
                                  <div className="flex gap-2">
                                    <button
                                      type="button"
                                      disabled={savingSummary}
                                      onClick={() => void handleSaveSummary(mt)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-[#EAECEF] px-3 py-1.5 text-xs font-semibold text-[#09080C] disabled:opacity-50"
                                    >
                                      <Check className="h-3.5 w-3.5" />
                                      Kaydet
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingSummaryId('')}
                                      className="rounded-lg border border-[#C4C9D4]/25 px-3 py-1.5 text-xs text-[#C4C9D4]"
                                    >
                                      Vazgeç
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <p className="rounded-lg border border-[#C4C9D4]/15 bg-[#070609]/70 px-3 py-2 text-xs text-[#EAECEF] whitespace-pre-wrap">
                                  {mt.summary_notes || 'Henüz toplantı özeti eklenmedi.'}
                                </p>
                              )}
                            </div>

                            {/* Speaker-Attributed Transcript */}
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs font-semibold uppercase tracking-wider text-[#9A9FA8]">
                                  Konuşma Dökümü (Kim Ne Dedi)
                                </p>
                                {(audioAtts.length > 0 || transcripts.length > 0 || mt.transcript_count > 0) && (
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenAiTranscriptEditor(mt)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/30 bg-[#46034D]/60 px-2.5 py-1 text-[11px] font-semibold text-[#EAECEF] transition hover:bg-[#680571]"
                                  >
                                    <Headphones className="h-3 w-3" />
                                    Yapay Zeka ile Düzenle (Ses + Metin)
                                  </button>
                                )}
                              </div>
                              {loadingTranscriptId === mt.id ? (
                                <p className="text-xs text-[#9A9FA8]">Döküm yükleniyor...</p>
                              ) : transcripts.length === 0 ? (
                                <p className="text-xs text-[#9A9FA8]">
                                  Bu toplantı için kaydedilmiş metin dökümü bulunmuyor.
                                </p>
                              ) : (
                                <div className="max-h-96 space-y-1.5 overflow-y-auto rounded-lg border border-[#C4C9D4]/15 bg-[#070609]/80 p-3">
                                  {transcripts.map((row) => (
                                    <div
                                      key={row.id}
                                      className="grid grid-cols-1 gap-1 border-b border-[#C4C9D4]/10 pb-1.5 text-xs last:border-b-0 last:pb-0 sm:grid-cols-[54px_150px_1fr]"
                                    >
                                      <span className="font-mono text-[11px] text-[#9A9FA8] tabular-nums">
                                        {row.timestamp_label}
                                      </span>
                                      <span className="font-semibold text-[#C4C9D4]">
                                        {row.speaker_name}
                                        {row.source === 'manual_note' && (
                                          <span className="ml-1 font-normal text-[#9A9FA8]">(not)</span>
                                        )}
                                      </span>
                                      <span className="text-[#EAECEF] leading-relaxed">
                                        {row.spoken_text}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Member Allowlist Management Modal (FullViewers Only) */}
      {showMemberModal && canManageMembers && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12]">
            <div className="flex items-center justify-between border-b border-[#C4C9D4]/15 px-5 py-4">
              <div>
                <h3 className="font-serif text-lg font-semibold text-[#EAECEF]">
                  Yüksek Konsey Odası Üye Yönetimi
                </h3>
                <p className="text-xs text-[#9A9FA8]">
                  Yüksek Konsey mensupları ve en üst yönetim otomatik erişime sahiptir. Aşağıdan başka yetkilileri özel odaya ekleyip çıkarabilirsiniz.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMemberModal(false)}
                className="rounded-lg p-1.5 text-[#9A9FA8] hover:bg-[#191522] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="border-b border-[#C4C9D4]/15 px-5 py-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9A9FA8]" />
                <input
                  type="text"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Yetkili adı veya unvan ara..."
                  className="w-full rounded-lg border border-[#C4C9D4]/25 bg-[#070609] py-2 pl-9 pr-3 text-sm text-[#EAECEF] placeholder-[#9A9FA8]/60 focus:border-[#C4C9D4] focus:outline-none"
                />
              </div>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-5">
              {candidateDirectory.map((u) => {
                const isCore = u.scope === 'top_executive' || u.scope === 'high_council';
                const inv = activeInvitedMap.get(u.uid);
                const isInvitedActive = inv?.is_active === 1;
                const busy = memberBusyUid === u.uid;
                return (
                  <div
                    key={u.uid}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#C4C9D4]/15 bg-[#070609] px-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#EAECEF]">
                        {u.full_name || u.username}
                      </p>
                      <p className="truncate text-xs text-[#9A9FA8]">
                        {u.custom_title || u.role_title || u.scope}
                      </p>
                    </div>
                    {isCore ? (
                      <span className="shrink-0 rounded border border-[#C4C9D4]/25 bg-[#46034D]/40 px-2.5 py-1 text-[11px] font-medium text-[#EAECEF]">
                        Asli Üye
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleMember(u, !isInvitedActive)}
                        className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                          isInvitedActive
                            ? 'border border-rose-400/40 bg-rose-950/40 text-rose-200 hover:bg-rose-950/70'
                            : 'bg-[#EAECEF] text-[#09080C] hover:bg-white'
                        }`}
                      >
                        {busy ? '...' : isInvitedActive ? 'Erişimi Kaldır' : 'Odaya Ekle'}
                      </button>
                    )}
                  </div>
                );
              })}
              {candidateDirectory.length === 0 && (
                <p className="py-6 text-center text-xs text-[#9A9FA8]">Eşleşen yetkili bulunamadı.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
