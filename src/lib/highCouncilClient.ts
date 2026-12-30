import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  FileAttachment,
  HighCouncilMeeting,
  HighCouncilRoomMember,
  HighCouncilRoomMessage,
  HighCouncilTranscriptEntry,
  MeetingAiReport,
  PortalUser,
} from '../types/portal';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  fetchFileBlob,
  generateDocId,
  getFreshIdToken,
  hydrateAttachments,
  isFullViewerUser,
  tsToIso,
  uploadFilesToFirestore,
} from './portalStore';

export const TURKISH_MONTHS: Record<string, string> = {
  '01': 'Ocak',
  '02': 'Şubat',
  '03': 'Mart',
  '04': 'Nisan',
  '05': 'Mayıs',
  '06': 'Haziran',
  '07': 'Temmuz',
  '08': 'Ağustos',
  '09': 'Eylül',
  '10': 'Ekim',
  '11': 'Kasım',
  '12': 'Aralık',
};

export function getCurrentPeriodMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatTurkishMonthLabel(periodMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec((periodMonth || '').trim());
  if (!match) return periodMonth || '-';
  const [, year, month] = match;
  return `${TURKISH_MONTHS[month] || month} ${year}`;
}

export function buildDefaultMeetingTitle(periodMonth?: string, existingCountForMonth = 0): string {
  const pm = periodMonth && /^\d{4}-\d{2}$/.test(periodMonth) ? periodMonth : getCurrentPeriodMonth();
  const label = formatTurkishMonthLabel(pm);
  if (existingCountForMonth > 0) {
    return `${label} Yüksek Konsey Toplantısı (${existingCountForMonth + 1})`;
  }
  return `${label} Yüksek Konsey Toplantısı`;
}

export function formatDurationClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(Number(totalSec || 0)));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatClockLabel(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function mapHcMember(raw: Record<string, unknown>): HighCouncilRoomMember {
  return {
    uid: String(raw.uid || ''),
    full_name: String(raw.full_name || ''),
    role_title: String(raw.role_title || ''),
    added_by_uid: String(raw.added_by_uid || ''),
    added_by_name: String(raw.added_by_name || ''),
    is_active: Number(raw.is_active || 0),
    created_at: tsToIso(raw.created_at),
    updated_at: tsToIso(raw.updated_at),
  };
}

function mapHcMessage(raw: Record<string, unknown>, attachments: FileAttachment[] = []): HighCouncilRoomMessage {
  const mt = String(raw.message_type || 'text');
  const message_type: HighCouncilRoomMessage['message_type'] =
    mt === 'meeting_event' || mt === 'attachment' ? mt : 'text';
  return {
    id: String(raw.id || ''),
    sender_uid: String(raw.sender_uid || ''),
    sender_name: String(raw.sender_name || ''),
    sender_title: String(raw.sender_title || ''),
    content_text: String(raw.content_text || ''),
    message_type,
    meeting_id: raw.meeting_id ? String(raw.meeting_id) : '',
    attachment_ids: Array.isArray(raw.attachment_ids) ? raw.attachment_ids.map(String) : [],
    attachments,
    created_at: tsToIso(raw.created_at),
  };
}

function mapHcMeeting(raw: Record<string, unknown>, audioAttachments?: FileAttachment[]): HighCouncilMeeting {
  return {
    id: String(raw.id || ''),
    title: String(raw.title || ''),
    period_month: String(raw.period_month || getCurrentPeriodMonth()),
    status: raw.status === 'ended' ? 'ended' : 'active',
    started_by_uid: String(raw.started_by_uid || ''),
    started_by_name: String(raw.started_by_name || ''),
    started_at: tsToIso(raw.started_at),
    ended_at: raw.ended_at ? tsToIso(raw.ended_at) : '',
    duration_sec: Number(raw.duration_sec || 0),
    participant_names: Array.isArray(raw.participant_names) ? raw.participant_names.map(String) : [],
    audio_attachment_ids: Array.isArray(raw.audio_attachment_ids) ? raw.audio_attachment_ids.map(String) : [],
    audio_attachments: audioAttachments,
    transcript_count: Number(raw.transcript_count || 0),
    summary_notes: String(raw.summary_notes || ''),
    created_at: tsToIso(raw.created_at),
    updated_at: tsToIso(raw.updated_at),
  };
}

function mapHcTranscript(raw: Record<string, unknown>): HighCouncilTranscriptEntry {
  return {
    id: String(raw.id || ''),
    meeting_id: String(raw.meeting_id || ''),
    speaker_uid: String(raw.speaker_uid || ''),
    speaker_name: String(raw.speaker_name || ''),
    speaker_title: String(raw.speaker_title || ''),
    spoken_text: String(raw.spoken_text || ''),
    source: raw.source === 'manual_note' ? 'manual_note' : 'auto_stt',
    timestamp_label: String(raw.timestamp_label || '00:00'),
    created_at: tsToIso(raw.created_at),
  };
}

export async function checkMyHighCouncilMembership(user: PortalUser): Promise<boolean> {
  if (isFullViewerUser(user)) return true;
  if (!user.uid) return false;
  try {
    const snap = await getDoc(doc(db, 'hc_members', user.uid));
    if (!snap.exists()) return false;
    return Number((snap.data() as Record<string, unknown>).is_active || 0) === 1;
  } catch {
    return false;
  }
}

export async function listHcMembers(): Promise<HighCouncilRoomMember[]> {
  try {
    const snap = await getDocs(query(collection(db, 'hc_members'), limit(200)));
    return snap.docs
      .map((d) => mapHcMember(d.data() as Record<string, unknown>))
      .sort((a, b) => (b.is_active - a.is_active) || a.full_name.localeCompare(b.full_name, 'tr'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'hc_members');
    return [];
  }
}

export async function upsertHcMember(
  actor: PortalUser,
  target: { uid: string; full_name: string; role_title?: string },
  isActive: boolean
): Promise<void> {
  const ref = doc(db, 'hc_members', target.uid);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        full_name: (target.full_name || 'Yetkili').slice(0, 150),
        role_title: (target.role_title || '').slice(0, 150),
        added_by_uid: actor.uid,
        added_by_name: (actor.full_name || actor.username || 'Yetkili').slice(0, 150),
        is_active: isActive ? 1 : 0,
        updated_at: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: target.uid,
        full_name: (target.full_name || 'Yetkili').slice(0, 150),
        role_title: (target.role_title || '').slice(0, 150),
        added_by_uid: actor.uid,
        added_by_name: (actor.full_name || actor.username || 'Yetkili').slice(0, 150),
        is_active: isActive ? 1 : 0,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `hc_members/${target.uid}`);
  }
}

export function subscribeHcMessages(
  onData: (messages: HighCouncilRoomMessage[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let cancelled = false;
  const q = query(collection(db, 'hc_messages'), limit(300));
  const unsub = onSnapshot(
    q,
    (snap) => {
      void (async () => {
        try {
          const rows = snap.docs.map((d) => d.data() as Record<string, unknown>);
          rows.sort((a, b) => tsToIso(a.created_at).localeCompare(tsToIso(b.created_at)));
          const sliced = rows.slice(-250);
          // Emit immediately so chat never blocks on attachment metadata fetches
          if (!cancelled) {
            onData(sliced.map((raw) => mapHcMessage(raw, [])));
          }
          const needsHydrate = sliced.some((r) => Array.isArray(r.attachment_ids) && r.attachment_ids.length > 0);
          if (needsHydrate) {
            const hydrated = await Promise.all(
              sliced.map(async (raw) => {
                try {
                  const ids = Array.isArray(raw.attachment_ids) ? raw.attachment_ids : [];
                  const attachments = ids.length > 0 ? await hydrateAttachments(ids) : [];
                  return mapHcMessage(raw, attachments);
                } catch {
                  return mapHcMessage(raw, []);
                }
              })
            );
            if (!cancelled) onData(hydrated);
          }
        } catch (err) {
          console.error('subscribeHcMessages processing failed:', err);
          if (onError) onError(err instanceof Error ? err : new Error(String(err)));
        }
      })();
    },
    (err) => {
      console.error('subscribeHcMessages snapshot error:', err);
      if (onError) onError(err);
    }
  );
  return () => {
    cancelled = true;
    unsub();
  };
}

export async function sendHcMessage(
  user: PortalUser,
  payload: {
    content_text: string;
    message_type?: 'text' | 'meeting_event' | 'attachment';
    meeting_id?: string;
    attachment_ids?: string[];
  }
): Promise<string> {
  const msgId = generateDocId('hcmsg');
  const content = (payload.content_text || '').trim().slice(0, 10000);
  if (!content) {
    throw new Error('Mesaj metni boş olamaz.');
  }
  const docData: Record<string, unknown> = {
    id: msgId,
    sender_uid: user.uid,
    sender_name: (user.full_name || user.username || 'Yetkili').slice(0, 150),
    sender_title: (user.custom_title || user.role_title || '').slice(0, 150),
    content_text: content,
    message_type: payload.message_type || 'text',
    attachment_ids: (payload.attachment_ids || []).slice(0, 10),
    created_at: serverTimestamp(),
  };
  if (payload.meeting_id) {
    docData.meeting_id = payload.meeting_id.slice(0, 128);
  }
  try {
    await setDoc(doc(db, 'hc_messages', msgId), docData);
    return msgId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `hc_messages/${msgId}`);
    throw err;
  }
}

export async function uploadHcBlob(
  user: PortalUser,
  blob: Blob,
  filename: string,
  mimeType: string,
  category = 'yuksek_konsey_kayit'
): Promise<FileAttachment> {
  const file = new File([blob], filename, { type: mimeType || blob.type || 'application/octet-stream' });
  const uploaded = await uploadFilesToFirestore(
    [file],
    {
      category,
      visibility: 'high_council_room',
      council_id: '',
      unit_id: '',
    },
    user
  );
  if (!uploaded[0]) {
    throw new Error('Dosya yüklenemedi.');
  }
  return uploaded[0];
}

export async function uploadHcFiles(
  user: PortalUser,
  files: FileList | File[],
  category = 'yuksek_konsey_ek'
): Promise<FileAttachment[]> {
  return uploadFilesToFirestore(
    files,
    {
      category,
      visibility: 'high_council_room',
      council_id: '',
      unit_id: '',
    },
    user
  );
}

export async function listHcMeetings(): Promise<HighCouncilMeeting[]> {
  try {
    const q = query(collection(db, 'hc_meetings'), limit(200));
    const snap = await getDocs(q);
    const rawList = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return data.id ? data : { ...data, id: d.id };
    });
    rawList.sort((a, b) => tsToIso(b.started_at).localeCompare(tsToIso(a.started_at)));
    return Promise.all(
      rawList.map(async (raw) => {
        try {
          const audioIds = Array.isArray(raw.audio_attachment_ids) ? raw.audio_attachment_ids : [];
          const audioAtts = audioIds.length > 0 ? await hydrateAttachments(audioIds) : [];
          return mapHcMeeting(raw, audioAtts);
        } catch {
          return mapHcMeeting(raw, []);
        }
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'hc_meetings');
    return [];
  }
}

export function subscribeHcMeetings(
  onData: (meetings: HighCouncilMeeting[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let active = true;
  const q = query(collection(db, 'hc_meetings'), limit(200));
  const unsub = onSnapshot(
    q,
    (snap) => {
      void (async () => {
        try {
          const rawList = snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            return data.id ? data : { ...data, id: d.id };
          });
          rawList.sort((a, b) => tsToIso(b.started_at).localeCompare(tsToIso(a.started_at)));
          // 1) Emit meetings IMMEDIATELY so history never sits empty while file metadata hydrates
          if (active) {
            onData(rawList.map((raw) => mapHcMeeting(raw, [])));
          }
          // 2) Hydrate audio attachment metadata safely per meeting (never blocks or drops meetings!)
          const needsHydrate = rawList.some(
            (r) => Array.isArray(r.audio_attachment_ids) && r.audio_attachment_ids.length > 0
          );
          if (needsHydrate) {
            const hydrated = await Promise.all(
              rawList.map(async (raw) => {
                try {
                  const audioIds = Array.isArray(raw.audio_attachment_ids) ? raw.audio_attachment_ids : [];
                  const audioAtts = audioIds.length > 0 ? await hydrateAttachments(audioIds) : [];
                  return mapHcMeeting(raw, audioAtts);
                } catch {
                  return mapHcMeeting(raw, []);
                }
              })
            );
            if (active) onData(hydrated);
          }
        } catch (err) {
          console.error('subscribeHcMeetings processing failed:', err);
          if (onError) onError(err instanceof Error ? err : new Error(String(err)));
        }
      })();
    },
    (err) => {
      console.error('subscribeHcMeetings snapshot error:', err);
      if (onError) onError(err);
    }
  );
  return () => {
    active = false;
    unsub();
  };
}

export async function createHcMeeting(
  user: PortalUser,
  customTitle?: string,
  existingMeetings: HighCouncilMeeting[] = []
): Promise<HighCouncilMeeting> {
  const meetingId = generateDocId('hcmt');
  const periodMonth = getCurrentPeriodMonth();
  const countThisMonth = existingMeetings.filter((m) => m.period_month === periodMonth).length;
  const title = ((customTitle || '').trim() || buildDefaultMeetingTitle(periodMonth, countThisMonth)).slice(0, 200);
  const starterName = (user.full_name || user.username || 'Yetkili').slice(0, 150);

  const payload = {
    id: meetingId,
    title,
    period_month: periodMonth,
    status: 'active' as const,
    started_by_uid: user.uid,
    started_by_name: starterName,
    started_at: serverTimestamp(),
    ended_at: null,
    duration_sec: 0,
    participant_names: [starterName],
    audio_attachment_ids: [] as string[],
    transcript_count: 0,
    summary_notes: '',
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'hc_meetings', meetingId), payload);
    const nowIso = new Date().toISOString();
    return {
      id: meetingId,
      title,
      period_month: periodMonth,
      status: 'active',
      started_by_uid: user.uid,
      started_by_name: starterName,
      started_at: nowIso,
      ended_at: '',
      duration_sec: 0,
      participant_names: [starterName],
      audio_attachment_ids: [],
      audio_attachments: [],
      transcript_count: 0,
      summary_notes: '',
      created_at: nowIso,
      updated_at: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `hc_meetings/${meetingId}`);
    throw err;
  }
}

export async function updateHcMeeting(
  meetingId: string,
  patch: {
    title?: string;
    status?: 'active' | 'ended';
    endNow?: boolean;
    duration_sec?: number;
    participant_names?: string[];
    audio_attachment_ids?: string[];
    incrementTranscript?: number;
    summary_notes?: string;
  }
): Promise<void> {
  const data: Record<string, unknown> = {
    updated_at: serverTimestamp(),
  };
  if (patch.title !== undefined) data.title = patch.title.trim().slice(0, 200) || 'Yüksek Konsey Toplantısı';
  if (patch.status !== undefined) data.status = patch.status;
  if (patch.endNow) data.ended_at = serverTimestamp();
  if (patch.duration_sec !== undefined) {
    data.duration_sec = Math.min(86400, Math.max(0, Math.floor(patch.duration_sec)));
  }
  if (patch.participant_names !== undefined) {
    const uniq = Array.from(new Set(patch.participant_names.map((n) => n.trim()).filter(Boolean))).slice(0, 40);
    data.participant_names = uniq;
  }
  if (patch.audio_attachment_ids !== undefined) {
    data.audio_attachment_ids = Array.from(new Set(patch.audio_attachment_ids.filter(Boolean))).slice(0, 20);
  }
  if (patch.incrementTranscript && patch.incrementTranscript > 0) {
    data.transcript_count = increment(patch.incrementTranscript);
  }
  if (patch.summary_notes !== undefined) {
    data.summary_notes = patch.summary_notes.slice(0, 8000);
  }
  try {
    await updateDoc(doc(db, 'hc_meetings', meetingId), data);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `hc_meetings/${meetingId}`);
    throw err;
  }
}

export function subscribeMeetingTranscripts(
  meetingId: string,
  onData: (entries: HighCouncilTranscriptEntry[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, 'hc_meeting_transcripts'),
    where('meeting_id', '==', meetingId),
    limit(600)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapHcTranscript(d.data() as Record<string, unknown>))
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function listMeetingTranscripts(meetingId: string): Promise<HighCouncilTranscriptEntry[]> {
  try {
    const q = query(
      collection(db, 'hc_meeting_transcripts'),
      where('meeting_id', '==', meetingId),
      limit(600)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapHcTranscript(d.data() as Record<string, unknown>))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'hc_meeting_transcripts');
    return [];
  }
}

export async function addMeetingTranscriptEntry(
  user: PortalUser,
  meetingId: string,
  payload: {
    spoken_text: string;
    source: 'auto_stt' | 'manual_note';
    timestamp_label?: string;
  }
): Promise<HighCouncilTranscriptEntry> {
  const entryId = generateDocId('hctr');
  const text = (payload.spoken_text || '').trim().slice(0, 4000);
  if (!text) {
    throw new Error('Kayıt metni boş.');
  }
  const speakerName = (user.full_name || user.username || 'Yetkili').slice(0, 150);
  const speakerTitle = (user.custom_title || user.role_title || '').slice(0, 150);
  const tsLabel = (payload.timestamp_label || formatClockLabel()).slice(0, 20);
  try {
    await setDoc(doc(db, 'hc_meeting_transcripts', entryId), {
      id: entryId,
      meeting_id: meetingId,
      speaker_uid: user.uid,
      speaker_name: speakerName,
      speaker_title: speakerTitle,
      spoken_text: text,
      source: payload.source,
      timestamp_label: tsLabel,
      created_at: serverTimestamp(),
    });
    return {
      id: entryId,
      meeting_id: meetingId,
      speaker_uid: user.uid,
      speaker_name: speakerName,
      speaker_title: speakerTitle,
      spoken_text: text,
      source: payload.source,
      timestamp_label: tsLabel,
      created_at: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `hc_meeting_transcripts/${entryId}`);
    throw err;
  }
}

export async function transcribeHcAudioTurn(
  audioBase64: string,
  mimeType: string,
  contextHint?: string
): Promise<string> {
  const token = await getFreshIdToken();
  const res = await fetch('/api/high-council/transcribe-turn', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      audio_b64: audioBase64,
      mime_type: mimeType,
      context_hint: contextHint || '',
    }),
  });
  if (!res.ok) return '';
  const data = (await res.json().catch(() => ({}))) as { text?: string };
  return (data.text || '').trim();
}

export async function exportHcMeetingPdf(
  meeting: HighCouncilMeeting,
  transcripts: HighCouncilTranscriptEntry[]
): Promise<void> {
  const token = await getFreshIdToken();
  const res = await fetch('/api/export/high-council-meeting-pdf', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      meeting: {
        title: meeting.title,
        period_month: formatTurkishMonthLabel(meeting.period_month),
        started_by_name: meeting.started_by_name,
        started_at: meeting.started_at ? meeting.started_at.replace('T', ' ').slice(0, 16) : '-',
        ended_at: meeting.ended_at ? meeting.ended_at.replace('T', ' ').slice(0, 16) : 'Devam ediyor',
        duration_sec: meeting.duration_sec,
        participant_names: meeting.participant_names,
        audio_file_names: (meeting.audio_attachments || []).map((a) => a.original_name),
        summary_notes: meeting.summary_notes,
        transcripts: transcripts.map((t) => ({
          timestamp_label: t.timestamp_label,
          speaker_name: t.speaker_name,
          speaker_title: t.speaker_title,
          spoken_text: t.spoken_text,
          source: t.source,
        })),
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || 'PDF tutanak oluşturulamadı.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const safeSlug = (meeting.title || 'yuksek-konsey-tutanak')
    .toLowerCase()
    .replace(/[^a-z0-9ğüşıöç]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeSlug || 'yuksek-konsey-tutanak'}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function computeAudioSegmentStats(
  channelData: Float32Array,
  startSample: number,
  endSample: number
): { rms: number; peak: number } {
  const len = Math.max(0, endSample - startSample);
  if (len === 0) return { rms: 0, peak: 0 };
  let sumSq = 0;
  let peak = 0;
  for (let i = startSample; i < endSample; i++) {
    const s = channelData[i] || 0;
    sumSq += s * s;
    const a = Math.abs(s);
    if (a > peak) peak = a;
  }
  return { rms: Math.sqrt(sumSq / len), peak };
}

function encodeFloat32SegmentToWavBase64(
  channelData: Float32Array,
  inputSampleRate: number,
  startSample: number,
  endSample: number,
  targetRate = 16000
): string {
  const len = Math.max(0, endSample - startSample);
  if (len === 0) return '';

  // Gentle auto-gain for quiet WebRTC mixed recordings without amplifying pure hiss or clipping loud peaks
  const { rms, peak } = computeAudioSegmentStats(channelData, startSample, endSample);
  let gain = 1;
  if (rms >= 0.002 && peak > 0.005 && peak < 0.72) {
    gain = Math.min(8, 0.78 / peak);
  }

  const ratio = inputSampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(len / ratio));
  const dataByteLen = outLen * 2;
  const buffer = new ArrayBuffer(44 + dataByteLen);
  const view = new DataView(buffer);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLen, true);

  let offset = 44;
  if (ratio > 1.05) {
    // Box-filter anti-aliased downsampling for crisp Turkish consonants (s, ş, ç, f, t, k)
    for (let i = 0; i < outLen; i++) {
      const sStart = startSample + Math.floor(i * ratio);
      const sEnd = Math.min(endSample, Math.max(sStart + 1, startSample + Math.floor((i + 1) * ratio)));
      let acc = 0;
      for (let j = sStart; j < sEnd; j++) acc += channelData[j] || 0;
      const sample = (acc / (sEnd - sStart)) * gain;
      const val = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, val < 0 ? val * 0x8000 : val * 0x7fff, true);
      offset += 2;
    }
  } else {
    for (let i = 0; i < outLen; i++) {
      const srcPos = startSample + i * ratio;
      const idx = Math.min(endSample - 1, Math.floor(srcPos));
      const frac = srcPos - idx;
      const s0 = channelData[idx] || 0;
      const s1 = channelData[Math.min(endSample - 1, idx + 1)] || s0;
      const val = Math.max(-1, Math.min(1, (s0 + (s1 - s0) * frac) * gain));
      view.setInt16(offset, val < 0 ? val * 0x8000 : val * 0x7fff, true);
      offset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

async function blobToRawBase64(blob: Blob): Promise<string> {
  const arr = await blob.arrayBuffer();
  const bytes = new Uint8Array(arr);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export async function transcribeAudioBlobToText(
  blob: Blob,
  meta: {
    title: string;
    participant_names?: string[];
    fileLabel?: string;
    mimeType?: string;
    liveSpeakerHints?: string;
  },
  onProgress?: (msg: string) => void
): Promise<string> {
  const token = await getFreshIdToken();
  const CHUNK_SECONDS = 60;
  const OVERLAP_SECONDS = 2;
  const SILENCE_RMS_THRESHOLD = 0.0018;

  let chunksToSend: Array<{ b64: string; mime: string; label: string; hasSpeech: boolean }> = [];
  let decodedOk = false;
  let skippedSilentChunks = 0;

  // Decode and slice into crisp anti-aliased 60-second 16kHz mono WAV chunks with 2s overlap
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const arrayBuf = await blob.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
    await ctx.close().catch(() => {});
    decodedOk = true;

    // Downmix to mono Float32Array
    const totalLen = audioBuf.length;
    const mono = new Float32Array(totalLen);
    const chCount = audioBuf.numberOfChannels;
    for (let c = 0; c < chCount; c++) {
      const data = audioBuf.getChannelData(c);
      for (let i = 0; i < totalLen; i++) {
        mono[i] += data[i] / chCount;
      }
    }

    const sr = audioBuf.sampleRate;
    const chunkLen = Math.floor(sr * CHUNK_SECONDS);
    const overlapLen = Math.floor(sr * OVERLAP_SECONDS);
    const totalChunks = Math.max(1, Math.ceil(totalLen / chunkLen));

    for (let i = 0; i < totalChunks; i++) {
      const baseStart = i * chunkLen;
      const start = Math.max(0, baseStart - (i > 0 ? overlapLen : 0));
      const end = Math.min(totalLen, baseStart + chunkLen);
      const { rms, peak } = computeAudioSegmentStats(mono, start, end);
      if (rms < SILENCE_RMS_THRESHOLD && peak < 0.01) {
        skippedSilentChunks++;
        continue;
      }
      const b64 = encodeFloat32SegmentToWavBase64(mono, sr, start, end, 16000);
      if (b64) {
        const rangeLabel = `${formatTimeHMS(baseStart / sr)} - ${formatTimeHMS(end / sr)}`;
        chunksToSend.push({
          b64,
          mime: 'audio/wav',
          label: `${meta.fileLabel ? `${meta.fileLabel} · ` : ''}Bölüm ${i + 1}/${totalChunks} (${rangeLabel})`,
          hasSpeech: rms >= 0.004 || peak >= 0.04,
        });
      }
    }
  } catch {
    // Fallback: send original audio file directly
    const rawMime = (meta.mimeType || blob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    const b64 = await blobToRawBase64(blob);
    chunksToSend = [
      {
        b64,
        mime: rawMime,
        label: meta.fileLabel || 'Tam Kayıt',
        hasSpeech: true,
      },
    ];
  }

  if (decodedOk && chunksToSend.length === 0 && skippedSilentChunks > 0) {
    throw new Error('Bu ses kaydı tamamen sessiz veya mikrofon sesi kaydedilmemiş görünüyor.');
  }

  const transcriptParts: string[] = [];
  for (let i = 0; i < chunksToSend.length; i++) {
    const ch = chunksToSend[i];
    if (onProgress) {
      onProgress(
        chunksToSend.length > 1
          ? `Ses kaydı metne çevriliyor (${i + 1}/${chunksToSend.length} bölüm)...`
          : 'Ses kaydı metne çevriliyor...'
      );
    }
    const res = await fetch('/api/high-council/transcribe-recording', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        audio_b64: ch.b64,
        mime_type: ch.mime,
        title: meta.title,
        participant_names: meta.participant_names || [],
        chunk_label: ch.label,
        has_speech: ch.hasSpeech,
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Ses kaydı metne çevrilemedi (bölüm ${i + 1}).`);
    }
    const data = (await res.json().catch(() => ({}))) as { text?: string };
    const text = (data.text || '').trim();
    if (text) {
      transcriptParts.push(
        chunksToSend.length > 1 ? `[${ch.label}]\n${text}` : text
      );
    }
  }

  return transcriptParts.join('\n\n').trim();
}

export async function generateHcMeetingAiReport(
  meeting: HighCouncilMeeting,
  transcriptText: string
): Promise<MeetingAiReport> {
  const token = await getFreshIdToken();
  const res = await fetch('/api/high-council/generate-meeting-report', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      meeting: {
        title: meeting.title,
        period_month: formatTurkishMonthLabel(meeting.period_month),
        started_by_name: meeting.started_by_name,
        started_at: meeting.started_at ? meeting.started_at.replace('T', ' ').slice(0, 16) : '-',
        ended_at: meeting.ended_at ? meeting.ended_at.replace('T', ' ').slice(0, 16) : 'Arşivlendi',
        duration_sec: meeting.duration_sec,
        participant_names: meeting.participant_names,
        audio_file_names: (meeting.audio_attachments || []).map((a) => a.original_name),
      },
      transcript_text: transcriptText,
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Yapay zeka toplantı raporu oluşturulamadı.');
  }
  const data = (await res.json()) as { report: MeetingAiReport };
  return data.report;
}

export async function reviseHcMeetingAiReport(
  meeting: HighCouncilMeeting,
  currentReport: MeetingAiReport,
  transcriptText: string,
  instruction: string
): Promise<MeetingAiReport> {
  const token = await getFreshIdToken();
  const res = await fetch('/api/high-council/revise-meeting-report', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      meeting: {
        title: meeting.title,
        period_month: formatTurkishMonthLabel(meeting.period_month),
        started_by_name: meeting.started_by_name,
        started_at: meeting.started_at ? meeting.started_at.replace('T', ' ').slice(0, 16) : '-',
        ended_at: meeting.ended_at ? meeting.ended_at.replace('T', ' ').slice(0, 16) : 'Arşivlendi',
        duration_sec: meeting.duration_sec,
        participant_names: meeting.participant_names,
        audio_file_names: (meeting.audio_attachments || []).map((a) => a.original_name),
      },
      current_report: currentReport,
      transcript_text: transcriptText,
      instruction,
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Yapay zeka raporu güncellenemedi.');
  }
  const data = (await res.json()) as { report: MeetingAiReport };
  return data.report;
}

export interface AiAudioClip {
  audio_b64: string;
  mime_type: string;
  label: string;
}

export interface ReviseTranscriptWithAudioResult {
  updated_transcript: string;
  ai_note: string;
  listened_audio_count: number;
  updated_report?: MeetingAiReport;
}

/**
 * Decodes an audio recording Blob into compact 12 kHz mono WAV clip(s)
 * so Gemini can actually listen to the meeting audio alongside the transcript
 * without hitting HTTP payload limits.
 */
export async function encodeBlobToAudioClipsForAi(
  blob: Blob,
  fileLabel: string,
  mimeType?: string,
  maxClips = 6
): Promise<AiAudioClip[]> {
  const TARGET_RATE = 12000;
  const CLIP_SECONDS = 150; // 2.5 min per clip (~4.8 MB base64 each)
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const arrayBuf = await blob.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
    await ctx.close().catch(() => {});

    const totalLen = audioBuf.length;
    const mono = new Float32Array(totalLen);
    const chCount = audioBuf.numberOfChannels;
    for (let c = 0; c < chCount; c++) {
      const data = audioBuf.getChannelData(c);
      for (let i = 0; i < totalLen; i++) {
        mono[i] += data[i] / chCount;
      }
    }

    const sr = audioBuf.sampleRate;
    const clipLen = Math.floor(sr * CLIP_SECONDS);
    const totalClips = Math.min(maxClips, Math.max(1, Math.ceil(totalLen / clipLen)));
    const clips: AiAudioClip[] = [];
    for (let i = 0; i < totalClips; i++) {
      const start = i * clipLen;
      const end = Math.min(totalLen, start + clipLen);
      const b64 = encodeFloat32SegmentToWavBase64(mono, sr, start, end, TARGET_RATE);
      if (b64) {
        const startMin = Math.floor(start / sr / 60);
        const startSec = Math.floor((start / sr) % 60);
        const endMin = Math.floor(end / sr / 60);
        const endSec = Math.floor((end / sr) % 60);
        const rangeLabel = `${String(startMin).padStart(2, '0')}:${String(startSec).padStart(2, '0')}-${String(endMin).padStart(2, '0')}:${String(endSec).padStart(2, '0')}`;
        clips.push({
          audio_b64: b64,
          mime_type: 'audio/wav',
          label: totalClips > 1 ? `${fileLabel} (${rangeLabel})` : `${fileLabel} (${rangeLabel})`,
        });
      }
    }
    return clips;
  } catch {
    const rawMime = (mimeType || blob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    const b64 = await blobToRawBase64(blob);
    if (!b64) return [];
    return [{ audio_b64: b64, mime_type: rawMime, label: fileLabel }];
  }
}

export async function encodeVoiceInstructionBlobToWav(
  blob: Blob
): Promise<{ audio_b64: string; mime_type: string }> {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const arrayBuf = await blob.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
    await ctx.close().catch(() => {});

    const totalLen = audioBuf.length;
    const mono = new Float32Array(totalLen);
    const chCount = audioBuf.numberOfChannels;
    for (let c = 0; c < chCount; c++) {
      const data = audioBuf.getChannelData(c);
      for (let i = 0; i < totalLen; i++) {
        mono[i] += data[i] / chCount;
      }
    }
    const b64 = encodeFloat32SegmentToWavBase64(mono, audioBuf.sampleRate, 0, totalLen, 16000);
    return { audio_b64: b64, mime_type: 'audio/wav' };
  } catch {
    const rawMime = (blob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    const b64 = await blobToRawBase64(blob);
    return { audio_b64: b64, mime_type: rawMime };
  }
}

export async function reviseHcTranscriptWithAudio(params: {
  meeting: HighCouncilMeeting;
  transcriptText: string;
  instruction: string;
  audioClips?: AiAudioClip[];
  currentReport?: MeetingAiReport;
  updateReport?: boolean;
}): Promise<ReviseTranscriptWithAudioResult> {
  const token = await getFreshIdToken();
  const { meeting, transcriptText, instruction, audioClips, currentReport, updateReport } = params;
  const res = await fetch('/api/high-council/revise-transcript-with-audio', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      meeting: {
        title: meeting.title,
        period_month: formatTurkishMonthLabel(meeting.period_month),
        started_by_name: meeting.started_by_name,
        started_at: meeting.started_at ? meeting.started_at.replace('T', ' ').slice(0, 16) : '-',
        ended_at: meeting.ended_at ? meeting.ended_at.replace('T', ' ').slice(0, 16) : 'Arşivlendi',
        duration_sec: meeting.duration_sec,
        participant_names: meeting.participant_names,
        audio_file_names: (meeting.audio_attachments || []).map((a) => a.original_name),
      },
      transcript_text: transcriptText,
      instruction,
      audio_clips: audioClips || [],
      current_report: currentReport,
      update_report: Boolean(updateReport && currentReport),
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Ses kaydı ve metin düzenlenemedi.');
  }
  return (await res.json()) as ReviseTranscriptWithAudioResult;
}

export async function exportHcAiReportPdf(
  meeting: HighCouncilMeeting,
  report: MeetingAiReport,
  transcriptText: string,
  includeTranscript: boolean
): Promise<void> {
  const token = await getFreshIdToken();
  const res = await fetch('/api/export/high-council-report-pdf', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      meeting: {
        title: meeting.title,
        period_month: formatTurkishMonthLabel(meeting.period_month),
        started_by_name: meeting.started_by_name,
        started_at: meeting.started_at ? meeting.started_at.replace('T', ' ').slice(0, 16) : '-',
        ended_at: meeting.ended_at ? meeting.ended_at.replace('T', ' ').slice(0, 16) : 'Arşivlendi',
        duration_sec: meeting.duration_sec,
        participant_names: meeting.participant_names,
        audio_file_names: (meeting.audio_attachments || []).map((a) => a.original_name),
      },
      report,
      transcript_text: transcriptText,
      include_transcript: includeTranscript,
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'PDF toplantı raporu indirilemedi.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const safeSlug = (meeting.title || 'yuksek-konsey-rapor')
    .toLowerCase()
    .replace(/[^a-z0-9ğüşıöç]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeSlug || 'yuksek-konsey-rapor'}-ai-rapor.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// =========================================================================
// FULL-DURATION MULTI-SEGMENT AUDIO SESSION (NO 15-20 MINUTE TRUNCATION)
// =========================================================================

export function formatTimeHMS(totalSec: number): string {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export interface FullAudioSessionInfo {
  sessionId: string;
  totalDurationSec: number;
  mergedSizeBytes: number;
  segmentDurations: Array<{ index: number; duration_sec: number; size_bytes: number }>;
}

function guessExtFromAttachment(att: FileAttachment, mimeType?: string): string {
  const nameExt = (att.original_name || '').split('.').pop()?.toLowerCase() || '';
  if (['webm', 'm4a', 'mp4', 'ogg', 'wav', 'mp3', 'aac'].includes(nameExt)) return nameExt;
  const m = (mimeType || att.mime_type || '').toLowerCase();
  if (m.includes('mp4') || m.includes('m4a')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('wav')) return 'wav';
  if (m.includes('mp3') || m.includes('mpeg')) return 'mp3';
  return 'webm';
}

export async function checkServerFfmpegAvailable(): Promise<boolean> {
  try {
    const token = await getFreshIdToken();
    const res = await fetch('/api/high-council/audio-session/status', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ffmpeg?: boolean };
    return Boolean(data.ffmpeg);
  } catch {
    return false;
  }
}

export async function prepareFullMeetingAudioSession(
  attachments: FileAttachment[],
  onProgress?: (msg: string) => void
): Promise<FullAudioSessionInfo> {
  if (!attachments.length) {
    throw new Error('İşlenecek ses kaydı bulunamadı.');
  }
  const token = await getFreshIdToken();

  const createRes = await fetch('/api/high-council/audio-session/create', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!createRes.ok) {
    const errBody = (await createRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Ses işleme oturumu başlatılamadı.');
  }
  const { session_id: sessionId } = (await createRes.json()) as { session_id: string };

  for (let i = 0; i < attachments.length; i++) {
    const att = attachments[i];
    if (onProgress) {
      onProgress(
        attachments.length > 1
          ? `Ses kaydı indiriliyor (${i + 1}/${attachments.length}): ${att.original_name}...`
          : `Ses kaydı hazırlanıyor: ${att.original_name}...`
      );
    }
    const { meta, blob } = await fetchFileBlob(att.id);
    const ext = guessExtFromAttachment(att, meta.mime_type);

    if (onProgress) {
      onProgress(
        attachments.length > 1
          ? `Ses bölümü sunucuya aktarılıyor (${i + 1}/${attachments.length})...`
          : 'Ses kaydı tam süre analizi için sunucuya aktarılıyor...'
      );
    }
    const freshToken = await getFreshIdToken();
    const upRes = await fetch(
      `/api/high-council/audio-session/upload?sessionId=${encodeURIComponent(sessionId)}&index=${i}&ext=${encodeURIComponent(ext)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          Authorization: `Bearer ${freshToken}`,
        },
        body: blob,
      }
    );
    if (!upRes.ok) {
      const errBody = (await upRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Ses bölümü yüklenemedi (${i + 1}/${attachments.length}).`);
    }
  }

  if (onProgress) {
    onProgress(
      attachments.length > 1
        ? `Tüm ses bölümleri (${attachments.length} parça) tek bir kayıtta birleştiriliyor...`
        : 'Ses kaydı tam süresi doğrulanıp seekable MP3 olarak hazırlanıyor...'
    );
  }
  const freshToken = await getFreshIdToken();
  const finRes = await fetch('/api/high-council/audio-session/finalize', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${freshToken}`,
    },
    body: JSON.stringify({ session_id: sessionId }),
  });
  if (!finRes.ok) {
    const errBody = (await finRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Ses kayıtları birleştirilemedi.');
  }
  const finData = (await finRes.json()) as {
    session_id: string;
    total_duration_sec: number;
    merged_size_bytes: number;
    segment_durations: Array<{ index: number; duration_sec: number; size_bytes: number }>;
  };

  return {
    sessionId: finData.session_id,
    totalDurationSec: finData.total_duration_sec,
    mergedSizeBytes: finData.merged_size_bytes,
    segmentDurations: finData.segment_durations || [],
  };
}

export async function fetchMergedSessionAudioBlob(
  sessionId: string,
  filename?: string
): Promise<{ blob: Blob; durationSec: number }> {
  const token = await getFreshIdToken();
  const qs = filename ? `?download=1&filename=${encodeURIComponent(filename)}` : '';
  const res = await fetch(
    `/api/high-council/audio-session/${encodeURIComponent(sessionId)}/merged${qs}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Birleştirilmiş ses dosyası alınamadı.');
  }
  const durHeader = Number.parseFloat(res.headers.get('X-Audio-Duration-Sec') || '0');
  const blob = await res.blob();
  return { blob, durationSec: Number.isFinite(durHeader) ? durHeader : 0 };
}

export async function transcribeFullSessionToText(
  session: FullAudioSessionInfo,
  meta: { title: string; participant_names?: string[] },
  onProgress?: (msg: string) => void
): Promise<string> {
  const SLICE_SECONDS = 60;
  const OVERLAP_SECONDS = 2;
  const totalSec = Math.max(1, session.totalDurationSec);

  const slices: Array<{ index: number; startSec: number; durationSec: number; label: string }> = [];
  let cursor = 0;
  let idx = 0;
  while (cursor < totalSec - 0.3) {
    const actualStart = idx > 0 ? Math.max(0, cursor - OVERLAP_SECONDS) : 0;
    const end = Math.min(totalSec, cursor + SLICE_SECONDS);
    const dur = Math.max(0.5, end - actualStart);
    slices.push({
      index: idx,
      startSec: actualStart,
      durationSec: dur,
      label: `${formatTimeHMS(cursor)} - ${formatTimeHMS(end)}`,
    });
    cursor += SLICE_SECONDS;
    idx++;
  }

  const results: string[] = new Array(slices.length).fill('');
  let completed = 0;
  let nextIdx = 0;
  const CONCURRENCY = Math.min(3, Math.max(1, slices.length));

  const runWorker = async () => {
    while (true) {
      const current = nextIdx++;
      if (current >= slices.length) break;
      const slice = slices[current];
      let text = '';
      let lastErr: unknown = null;

      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const token = await getFreshIdToken();
          const res = await fetch('/api/high-council/audio-session/transcribe-slice', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              session_id: session.sessionId,
              start_sec: slice.startSec,
              duration_sec: slice.durationSec,
              title: meta.title,
              participant_names: meta.participant_names || [],
              chunk_label: `Bölüm ${slice.index + 1}/${slices.length} (${slice.label})`,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { text?: string };
            text = (data.text || '').trim();
            lastErr = null;
            break;
          }
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          lastErr = new Error(errBody.error || `Bölüm ${slice.index + 1} dönüştürülemedi.`);
          const waitMs = res.status === 429 ? 3500 * (attempt + 1) : 1500 * (attempt + 1);
          await new Promise((r) => setTimeout(r, waitMs));
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }

      if (lastErr) {
        throw lastErr;
      }

      if (text) {
        results[slice.index] =
          slices.length > 1 ? `[${slice.label}]\n${text}` : text;
      }

      completed++;
      if (onProgress) {
        const pct = Math.min(100, Math.round((completed / slices.length) * 100));
        onProgress(
          `Tam ses kaydı metne çevriliyor: ${completed}/${slices.length} bölüm (%${pct} · Toplam ${formatTimeHMS(totalSec)})...`
        );
      }
    }
  };

  if (onProgress) {
    onProgress(
      `Tam ses kaydı metne çevriliyor: 0/${slices.length} bölüm (Toplam ${formatTimeHMS(totalSec)})...`
    );
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => runWorker()));
  return results.filter(Boolean).join('\n\n').trim();
}

export async function exportSessionAiClips(
  sessionId: string,
  opts?: { startSec?: number; endSec?: number; clipSeconds?: number }
): Promise<AiAudioClip[]> {
  const token = await getFreshIdToken();
  const res = await fetch('/api/high-council/audio-session/export-ai-clips', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      session_id: sessionId,
      start_sec: opts?.startSec,
      end_sec: opts?.endSec,
      clip_seconds: opts?.clipSeconds,
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Yapay zeka için tam ses klipleri hazırlanamadı.');
  }
  const data = (await res.json()) as { clips?: AiAudioClip[] };
  return Array.isArray(data.clips) ? data.clips : [];
}

export async function cleanupAudioSession(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    const token = await getFreshIdToken();
    await fetch('/api/high-council/audio-session/cleanup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ session_id: sessionId }),
    });
  } catch {
    // ignore cleanup failure
  }
}

/**
 * Pure browser fallback: merges multiple audio blobs into a single playable RIFF/WAVE blob
 * using chunked Int16Arrays (never concatenates incompatible WebM headers).
 */
export async function mergeAudioAttachmentsToWavFallback(
  attachments: FileAttachment[],
  onProgress?: (msg: string) => void
): Promise<{ blob: Blob; durationSec: number }> {
  const TARGET_RATE = 16000;
  const pcmParts: ArrayBuffer[] = [];
  let totalSamples = 0;

  for (let i = 0; i < attachments.length; i++) {
    const att = attachments[i];
    if (onProgress) {
      onProgress(`Ses birleştiriliyor (${i + 1}/${attachments.length}): ${att.original_name}...`);
    }
    const { blob } = await fetchFileBlob(att.id);
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const arrBuf = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
    await ctx.close().catch(() => {});

    const inLen = decoded.length;
    const chCount = decoded.numberOfChannels;
    const mono = new Float32Array(inLen);
    for (let c = 0; c < chCount; c++) {
      const ch = decoded.getChannelData(c);
      for (let s = 0; s < inLen; s++) {
        mono[s] += ch[s] / chCount;
      }
    }

    const ratio = decoded.sampleRate / TARGET_RATE;
    const outLen = Math.max(1, Math.floor(inLen / ratio));
    const int16 = new Int16Array(outLen);
    for (let s = 0; s < outLen; s++) {
      const startIdx = Math.floor(s * ratio);
      const endIdx = Math.min(inLen, Math.max(startIdx + 1, Math.floor((s + 1) * ratio)));
      let sum = 0;
      for (let k = startIdx; k < endIdx; k++) sum += mono[k] || 0;
      const sample = Math.max(-1, Math.min(1, sum / (endIdx - startIdx)));
      int16[s] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    pcmParts.push(int16.buffer);
    totalSamples += outLen;
  }

  const dataByteLen = totalSamples * 2;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, TARGET_RATE, true);
  view.setUint32(28, TARGET_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLen, true);

  return {
    blob: new Blob([header, ...pcmParts], { type: 'audio/wav' }),
    durationSec: totalSamples / TARGET_RATE,
  };
}


