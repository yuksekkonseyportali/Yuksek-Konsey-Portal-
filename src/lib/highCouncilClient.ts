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
  PortalUser,
} from '../types/portal';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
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
  const q = query(collection(db, 'hc_messages'), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      void (async () => {
        const rows = snap.docs.map((d) => d.data() as Record<string, unknown>);
        rows.sort((a, b) => tsToIso(a.created_at).localeCompare(tsToIso(b.created_at)));
        const sliced = rows.slice(-250);
        const mapped = await Promise.all(
          sliced.map(async (raw) => {
            const ids = Array.isArray(raw.attachment_ids) ? raw.attachment_ids : [];
            const attachments = ids.length > 0 ? await hydrateAttachments(ids) : [];
            return mapHcMessage(raw, attachments);
          })
        );
        onData(mapped);
      })();
    },
    (err) => {
      if (onError) onError(err);
    }
  );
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

export function subscribeHcMeetings(
  onData: (meetings: HighCouncilMeeting[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'hc_meetings'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      void (async () => {
        const rawList = snap.docs.map((d) => d.data() as Record<string, unknown>);
        rawList.sort((a, b) => tsToIso(b.started_at).localeCompare(tsToIso(a.started_at)));
        const mapped = await Promise.all(
          rawList.map(async (raw) => {
            const audioIds = Array.isArray(raw.audio_attachment_ids) ? raw.audio_attachment_ids : [];
            const audioAtts = audioIds.length > 0 ? await hydrateAttachments(audioIds) : [];
            return mapHcMeeting(raw, audioAtts);
          })
        );
        onData(mapped);
      })();
    },
    (err) => {
      if (onError) onError(err);
    }
  );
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
