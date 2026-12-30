import { GoogleGenAI } from '@google/genai';
import type { Express, NextFunction, Request, Response } from 'express';
import type { App as AdminApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import type http from 'http';
import PDFDocument from 'pdfkit';
import { WebSocketServer, type WebSocket } from 'ws';
import { registerHighCouncilAudioSessionRoutes } from './highCouncilAudioSession.ts';

const GEMINI_HEADERS = { 'User-Agent': 'aistudio-build' };

const textAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: GEMINI_HEADERS },
});

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: GEMINI_HEADERS },
});

// Circuit breaker: gemini-3.5-transcribe has a tight Free Tier daily cap (25 req/day).
// When it returns 429/quota, seamlessly fall back to gemini-3.5-flash-lite / gemini-helium audio.
let transcribePrimaryDisabledUntil = 0;
const TRANSCRIBE_COOLDOWN_MS = 30 * 60 * 1000;
const TRANSCRIBE_DAILY_COOLDOWN_MS = 12 * 60 * 60 * 1000;

function extractInteractionText(interaction: { output_text?: string; steps?: unknown[] }): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const parts: string[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i] as {
      type?: string;
      content?: Array<{ type?: string; text?: string }>;
    };
    if (!s || s.type !== 'model_output' || !Array.isArray(s.content)) {
      if (parts.length > 0) break;
      continue;
    }
    const textChunk = s.content
      .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text!)
      .join('')
      .trim();
    if (textChunk) parts.unshift(textChunk);
  }
  return parts.join('\n').trim();
}

function isRateLimitOrQuotaError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return msg.includes('429') || msg.includes('rate limit') || msg.includes('quota') || msg.includes('resource_exhausted');
}

function isDailyQuotaError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return isRateLimitOrQuotaError(err) && (msg.includes('per day') || msg.includes('daily'));
}

function parseJsonObjectSafe(raw: string): Record<string, unknown> | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(unfenced);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(unfenced.slice(start, end + 1));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function transcribeAudioWithFallback(
  audio_b64: string,
  mime_type: string,
  instruction: string,
  options?: { allowHeliumRetry?: boolean; hasSpeech?: boolean }
): Promise<string> {
  const attempts: Array<{
    client: GoogleGenAI;
    model: string;
    primary: boolean;
    thinkingLow?: boolean;
  }> = [];

  if (Date.now() >= transcribePrimaryDisabledUntil) {
    attempts.push({ client: audioAi, model: 'gemini-3.5-transcribe', primary: true });
  }
  attempts.push({ client: textAi, model: 'gemini-3.5-flash-lite', primary: false });
  if (options?.allowHeliumRetry) {
    attempts.push({ client: textAi, model: 'gemini-helium', primary: false, thinkingLow: true });
  }

  let lastErr: unknown = null;
  for (const attempt of attempts) {
    try {
      const interaction = await attempt.client.interactions.create({
        model: attempt.model,
        input: [
          {
            type: 'audio',
            data: audio_b64,
            mime_type,
          },
          {
            type: 'text',
            text: instruction,
          },
        ],
        generation_config: attempt.thinkingLow ? { thinking_level: 'low' } : undefined,
        store: false,
      });
      const text = extractInteractionText(interaction as { output_text?: string; steps?: unknown[] });
      // If flash-lite returned empty/SESSIZ on a chunk that client RMS verified has real speech,
      // retry once with gemini-helium so no spoken content is ever dropped.
      if (
        !attempt.thinkingLow &&
        options?.allowHeliumRetry &&
        options?.hasSpeech &&
        (!text || isNoiseTranscript(text))
      ) {
        console.warn(`Audio transcription (${attempt.model}) returned empty on speech chunk; retrying with gemini-helium.`);
        continue;
      }
      return text;
    } catch (err) {
      lastErr = err;
      if (attempt.primary && isRateLimitOrQuotaError(err)) {
        const cooldown = isDailyQuotaError(err) ? TRANSCRIBE_DAILY_COOLDOWN_MS : TRANSCRIBE_COOLDOWN_MS;
        transcribePrimaryDisabledUntil = Date.now() + cooldown;
        console.warn(
          `gemini-3.5-transcribe quota hit; disabling primary for ${Math.round(cooldown / 60000)}m and using fallback.`
        );
        continue;
      }
      console.warn(
        `High council audio transcription (${attempt.model}) failed:`,
        err instanceof Error ? err.message.slice(0, 200) : err
      );
    }
  }
  throw lastErr || new Error('Ses yazıya döküm servisi yanıt vermedi.');
}

interface VerifiedRequest extends Request {
  uid?: string;
  email?: string;
}

interface RoomPeer {
  connId: string;
  uid: string;
  full_name: string;
  role_title: string;
  ws: WebSocket;
  inCall: boolean;
  muted: boolean;
  speaking: boolean;
  meetingId: string | null;
}

interface TranscriptExportRow {
  timestamp_label?: string;
  speaker_name?: string;
  speaker_title?: string;
  spoken_text?: string;
  source?: string;
}

interface MeetingPdfPayload {
  title?: string;
  period_month?: string;
  started_by_name?: string;
  started_at?: string;
  ended_at?: string;
  duration_sec?: number;
  participant_names?: string[];
  audio_file_names?: string[];
  summary_notes?: string;
  transcripts?: TranscriptExportRow[];
}

interface AiReportNumericTarget {
  metric: string;
  target_value: string;
  owner: string;
  timeframe: string;
  context: string;
}

interface AiReportTopic {
  heading: string;
  summary: string;
  key_points: string[];
}

interface AiReportDeadline {
  date_or_period: string;
  event: string;
  responsible: string;
}

interface AiReportGoal {
  title: string;
  detail: string;
  target_date: string;
  owner: string;
}

interface AiReportTodo {
  item: string;
  priority: 'Yüksek' | 'Orta' | 'Düşük';
  due_date: string;
  owner: string;
}

interface AiReportTask {
  assignee: string;
  task: string;
  due_date: string;
  note: string;
}

interface AiMeetingReport {
  executive_summary: string;
  topic_summaries: AiReportTopic[];
  key_decisions: string[];
  numeric_targets: AiReportNumericTarget[];
  goals: AiReportGoal[];
  todos: AiReportTodo[];
  assigned_tasks: AiReportTask[];
  deadlines_and_followups: AiReportDeadline[];
  open_questions: string[];
  formatted_summary_text: string;
}

const MEETING_REPORT_SCHEMA = {
  type: 'object',
  properties: {
    executive_summary: {
      type: 'string',
      description: 'Toplantının kapsamlı, net ve resmi Türkçe genel özeti (3-7 cümle).',
    },
    topic_summaries: {
      type: 'array',
      description: 'Toplantıda konuşulan her konu başlığının ayrıntılı özeti ve önemli noktaları.',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string', description: 'Konu başlığı.' },
          summary: { type: 'string', description: 'Bu konuda konuşulanların net özeti.' },
          key_points: {
            type: 'array',
            items: { type: 'string' },
            description: 'Konuya dair öne çıkan maddeler, fikirler, sayılar ve detaylar.',
          },
        },
        required: ['heading', 'summary', 'key_points'],
      },
    },
    key_decisions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Toplantıda alınan net veya örtük tüm kararların maddeli listesi.',
    },
    numeric_targets: {
      type: 'array',
      description:
        'Konuşmada GERÇEKTEN geçen tüm sayısal hedefler, adetler, yüzdeler, bütçe veya süre değerleri. Metinde yoksa boş dizi döndür.',
      items: {
        type: 'object',
        properties: {
          metric: { type: 'string', description: 'Konuşmada geçen ölçüt veya konu adı.' },
          target_value: { type: 'string', description: 'Konuşmada geçen tam sayısal değer ve birimi.' },
          owner: { type: 'string', description: 'Varsa sorumlu kişi veya birim; yoksa boş bırak.' },
          timeframe: { type: 'string', description: 'Varsa süre/dönem; yoksa boş bırak.' },
          context: { type: 'string', description: 'Konuşmada bu sayının geçtiği gerçek bağlam.' },
        },
        required: ['metric', 'target_value', 'owner', 'timeframe', 'context'],
      },
    },
    goals: {
      type: 'array',
      description: 'Konuşmada GERÇEKTEN dile getirilen tüm büyük veya küçük hedefler. Metinde yoksa boş dizi döndür.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Kısa ve net hedef başlığı.' },
          detail: { type: 'string', description: 'Konuşmada geçen hedef açıklaması.' },
          target_date: { type: 'string', description: 'Varsa konuşmada geçen hedef tarih/dönem; yoksa boş bırak.' },
          owner: { type: 'string', description: 'Varsa konuşmada adı geçen sorumlu; yoksa boş bırak.' },
        },
        required: ['title', 'detail', 'target_date', 'owner'],
      },
    },
    todos: {
      type: 'array',
      description: 'Konuşmada GERÇEKTEN geçen tüm yapılacak işler ve aksiyon maddeleri. Metinde yoksa boş dizi döndür.',
      items: {
        type: 'object',
        properties: {
          item: { type: 'string', description: 'Yapılacak somut iş.' },
          priority: {
            type: 'string',
            enum: ['Yüksek', 'Orta', 'Düşük'],
            description: 'Öncelik düzeyi.',
          },
          due_date: { type: 'string', description: 'Varsa konuşmada geçen tarih; yoksa boş bırak.' },
          owner: { type: 'string', description: 'Varsa konuşmada geçen ilgili kişi/birim; yoksa boş bırak.' },
        },
        required: ['item', 'priority', 'due_date', 'owner'],
      },
    },
    assigned_tasks: {
      type: 'array',
      description:
        'Konuşmada belirli kişilere veya birimlere gerçekten verilen ya da kişilerin kendilerinin üstlendiği tüm görevler. Metinde yoksa boş dizi döndür.',
      items: {
        type: 'object',
        properties: {
          assignee: { type: 'string', description: 'Görevi alan veya üstlenen gerçek kişi/birim adı.' },
          task: { type: 'string', description: 'Konuşmada verilen veya üstlenilen görev detayı.' },
          due_date: { type: 'string', description: 'Varsa konuşmada geçen son tarih; yoksa boş bırak.' },
          note: { type: 'string', description: 'Varsa konuşmadaki ek not veya koşul; yoksa boş bırak.' },
        },
        required: ['assignee', 'task', 'due_date', 'note'],
      },
    },
    deadlines_and_followups: {
      type: 'array',
      description: 'Konuşmada GERÇEKTEN geçen tarihler, günler, terminler veya takip buluşmaları. Metinde yoksa boş dizi döndür.',
      items: {
        type: 'object',
        properties: {
          date_or_period: { type: 'string', description: 'Konuşmada geçen tarih, gün veya zaman ifadesi.' },
          event: { type: 'string', description: 'O tarihte yapılacak iş/teslim/kontrol.' },
          responsible: { type: 'string', description: 'Varsa sorumlu kişi veya birim; yoksa boş bırak.' },
        },
        required: ['date_or_period', 'event', 'responsible'],
      },
    },
    open_questions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Konuşmada kararsız kalan, sonraki görüşmeye bırakılan veya netleştirilecek gerçek konular. Metinde yoksa boş dizi döndür.',
    },
  },
  required: [
    'executive_summary',
    'topic_summaries',
    'key_decisions',
    'numeric_targets',
    'goals',
    'todos',
    'assigned_tasks',
    'deadlines_and_followups',
    'open_questions',
  ],
};

function formatReportSummaryText(report: Omit<AiMeetingReport, 'formatted_summary_text'>): string {
  const parts: string[] = [];
  if (report.executive_summary) {
    parts.push(`GENEL ÖZET\n${report.executive_summary}`);
  }
  if (report.key_decisions.length > 0) {
    parts.push(`ALINAN KARARLAR\n${report.key_decisions.map((d, i) => `${i + 1}. ${d}`).join('\n')}`);
  }
  if (report.numeric_targets.length > 0) {
    parts.push(
      `SAYISAL HEDEFLER VE KOTALAR\n${report.numeric_targets
        .map(
          (n) =>
            `• ${n.metric}: ${n.target_value}${n.owner ? ` (${n.owner})` : ''}${n.timeframe ? ` [${n.timeframe}]` : ''}`
        )
        .join('\n')}`
    );
  }
  if (report.goals.length > 0) {
    parts.push(
      `HEDEF LİSTESİ\n${report.goals
        .map(
          (g, i) =>
            `${i + 1}. ${g.title}${g.detail ? ` — ${g.detail}` : ''}${g.owner ? ` [${g.owner}]` : ''}${g.target_date ? ` (${g.target_date})` : ''}`
        )
        .join('\n')}`
    );
  }
  if (report.todos.length > 0) {
    parts.push(
      `YAPILACAKLAR\n${report.todos
        .map(
          (t) =>
            `[ ] ${t.item} [${t.priority}]${t.owner ? ` · ${t.owner}` : ''}${t.due_date ? ` (${t.due_date})` : ''}`
        )
        .join('\n')}`
    );
  }
  if (report.assigned_tasks.length > 0) {
    parts.push(
      `KİŞİLERE VERİLEN GÖREVLER\n${report.assigned_tasks
        .map((a) => `• ${a.assignee}: ${a.task}${a.due_date ? ` (Son tarih: ${a.due_date})` : ''}`)
        .join('\n')}`
    );
  }
  if (report.deadlines_and_followups.length > 0) {
    parts.push(
      `TARİH VE TAKİP PLANI\n${report.deadlines_and_followups
        .map((d) => `• ${d.date_or_period}: ${d.event}${d.responsible ? ` (${d.responsible})` : ''}`)
        .join('\n')}`
    );
  }
  if (report.open_questions.length > 0) {
    parts.push(`AÇIK KONULAR\n${report.open_questions.map((q) => `• ${q}`).join('\n')}`);
  }
  return parts.join('\n\n').slice(0, 7600);
}

function normalizeAiReport(raw: Record<string, unknown>): AiMeetingReport {
  const strList = (v: unknown, max = 50): string[] =>
    Array.isArray(v)
      ? v.map((x) => String(x || '').trim()).filter(Boolean).slice(0, max)
      : [];

  const topic_summaries: AiReportTopic[] = Array.isArray(raw.topic_summaries)
    ? raw.topic_summaries
        .map((t) => {
          const obj = (t || {}) as Record<string, unknown>;
          return {
            heading: String(obj.heading || '').trim(),
            summary: String(obj.summary || '').trim(),
            key_points: strList(obj.key_points, 25),
          };
        })
        .filter((t) => t.heading || t.summary)
        .slice(0, 30)
    : [];

  const numeric_targets: AiReportNumericTarget[] = Array.isArray(raw.numeric_targets)
    ? raw.numeric_targets
        .map((n) => {
          const obj = (n || {}) as Record<string, unknown>;
          return {
            metric: String(obj.metric || '').trim(),
            target_value: String(obj.target_value || '').trim(),
            owner: String(obj.owner || '').trim(),
            timeframe: String(obj.timeframe || '').trim(),
            context: String(obj.context || '').trim(),
          };
        })
        .filter((n) => n.metric || n.target_value)
        .slice(0, 60)
    : [];

  const goals: AiReportGoal[] = Array.isArray(raw.goals)
    ? raw.goals
        .map((g) => {
          const obj = (g || {}) as Record<string, unknown>;
          return {
            title: String(obj.title || '').trim(),
            detail: String(obj.detail || '').trim(),
            target_date: String(obj.target_date || '').trim(),
            owner: String(obj.owner || '').trim(),
          };
        })
        .filter((g) => g.title)
        .slice(0, 60)
    : [];

  const todos: AiReportTodo[] = Array.isArray(raw.todos)
    ? raw.todos
        .map((t) => {
          const obj = (t || {}) as Record<string, unknown>;
          const p = String(obj.priority || 'Orta');
          const priority: AiReportTodo['priority'] =
            p === 'Yüksek' || p === 'Düşük' ? p : 'Orta';
          return {
            item: String(obj.item || '').trim(),
            priority,
            due_date: String(obj.due_date || '').trim(),
            owner: String(obj.owner || '').trim(),
          };
        })
        .filter((t) => t.item)
        .slice(0, 80)
    : [];

  const assigned_tasks: AiReportTask[] = Array.isArray(raw.assigned_tasks)
    ? raw.assigned_tasks
        .map((a) => {
          const obj = (a || {}) as Record<string, unknown>;
          return {
            assignee: String(obj.assignee || 'Belirtilmedi').trim(),
            task: String(obj.task || '').trim(),
            due_date: String(obj.due_date || '').trim(),
            note: String(obj.note || '').trim(),
          };
        })
        .filter((a) => a.task)
        .slice(0, 80)
    : [];

  const deadlines_and_followups: AiReportDeadline[] = Array.isArray(raw.deadlines_and_followups)
    ? raw.deadlines_and_followups
        .map((d) => {
          const obj = (d || {}) as Record<string, unknown>;
          return {
            date_or_period: String(obj.date_or_period || '').trim(),
            event: String(obj.event || '').trim(),
            responsible: String(obj.responsible || '').trim(),
          };
        })
        .filter((d) => d.event || d.date_or_period)
        .slice(0, 50)
    : [];

  const base = {
    executive_summary: String(raw.executive_summary || '').trim(),
    topic_summaries,
    key_decisions: strList(raw.key_decisions, 60),
    numeric_targets,
    goals,
    todos,
    assigned_tasks,
    deadlines_and_followups,
    open_questions: strList(raw.open_questions, 50),
  };

  return {
    ...base,
    formatted_summary_text: formatReportSummaryText(base),
  };
}

function buildHighCouncilAiReportPdfBuffer(payload: {
  meeting: MeetingPdfPayload;
  report: AiMeetingReport;
  transcript_text?: string;
  include_transcript?: boolean;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 44, bottom: 52, left: 44, right: 44 },
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fonts = getTurkishFonts();
    if (fonts.regular.endsWith('.ttf')) doc.registerFont('Regular', fonts.regular);
    if (fonts.bold.endsWith('.ttf')) doc.registerFont('Bold', fonts.bold);
    if (fonts.serif.endsWith('.ttf')) doc.registerFont('Serif', fonts.serif);

    const useRegular = fonts.regular.endsWith('.ttf') ? 'Regular' : 'Helvetica';
    const useBold = fonts.bold.endsWith('.ttf') ? 'Bold' : 'Helvetica-Bold';
    const useSerif = fonts.serif.endsWith('.ttf') ? 'Serif' : 'Times-Bold';

    const left = 44;
    const width = doc.page.width - left * 2;
    const bottom = doc.page.height - 60;
    const { meeting, report } = payload;

    const ensureSpace = (needed: number) => {
      if (doc.y + needed > bottom) {
        doc.addPage();
        doc.y = 44;
      }
    };

    const drawSectionHeading = (title: string) => {
      ensureSpace(34);
      const y = doc.y;
      doc.rect(left, y, 4, 15).fill('#680571');
      doc.font(useBold).fontSize(11.5).fillColor('#46034D').text(title, left + 12, y + 1, { width: width - 12 });
      doc.y = y + 23;
    };

    // Cover Banner Header
    const topY = doc.y;
    doc.roundedRect(left, topY, width, 96, 8).fill('#46034D');
    doc.rect(left + 18, topY + 26, 48, 1.5).fill('#C4C9D4');
    doc
      .font(useSerif)
      .fontSize(9.5)
      .fillColor('#D1D5DB')
      .text('THE WITCHES COMMUNITY PORTAL  ·  YÜKSEK KONSEY  ·  TOPLANTI RAPORU', left + 18, topY + 12, {
        width: width - 36,
      });
    doc
      .font(useBold)
      .fontSize(16)
      .fillColor('#FFFFFF')
      .text(String(meeting.title || 'Yüksek Konsey Toplantı Raporu').slice(0, 140), left + 18, topY + 36, {
        width: width - 36,
      });
    doc
      .font(useRegular)
      .fontSize(8.5)
      .fillColor('#E5E7EB')
      .text(
        `Dönem: ${meeting.period_month || '-'}   ·   Süre: ${formatDurationTurkish(Number(meeting.duration_sec || 0))}   ·   Başlatan: ${meeting.started_by_name || '-'}`,
        left + 18,
        topY + 70,
        { width: width - 36 }
      );
    doc.y = topY + 112;

    // Metadata Card
    const participants = Array.isArray(meeting.participant_names) ? meeting.participant_names.filter(Boolean) : [];
    const metaLines = [
      `Başlangıç: ${meeting.started_at || '-'}   |   Bitiş: ${meeting.ended_at || 'Arşivlendi'}`,
      `Katılımcılar (${participants.length}): ${participants.join(', ') || '-'}`,
    ];
    if (Array.isArray(meeting.audio_file_names) && meeting.audio_file_names.length > 0) {
      metaLines.push(`Kaynak Ses Kayıtları: ${meeting.audio_file_names.join(', ')}`);
    }
    doc.font(useRegular).fontSize(8.7);
    let metaH = 16;
    for (const l of metaLines) metaH += doc.heightOfString(l, { width: width - 24 }) + 4;
    ensureSpace(metaH + 10);
    const my = doc.y;
    doc.roundedRect(left, my, width, metaH, 6).fillAndStroke('#F4F2F7', '#D1D5DB');
    let curY = my + 8;
    for (const l of metaLines) {
      doc.font(useRegular).fontSize(8.7).fillColor('#1F2937').text(l, left + 12, curY, { width: width - 24 });
      curY = doc.y + 4;
    }
    doc.y = my + metaH + 16;

    // 1) Executive Summary
    if (report.executive_summary) {
      drawSectionHeading('1. Genel Özet');
      doc.font(useRegular).fontSize(9.3);
      const h = doc.heightOfString(report.executive_summary, { width: width - 24, lineGap: 3 }) + 20;
      ensureSpace(h + 8);
      const ey = doc.y;
      doc.roundedRect(left, ey, width, h, 6).fillAndStroke('#FAFAFC', '#D8D3E0');
      doc.font(useRegular).fontSize(9.3).fillColor('#111827').text(report.executive_summary, left + 12, ey + 10, {
        width: width - 24,
        lineGap: 3,
      });
      doc.y = ey + h + 12;
    }

    // Compact KPI Summary Strip
    {
      const stats = [
        { label: 'KONU BAŞLIĞI', val: String(report.topic_summaries.length) },
        { label: 'ALINAN KARAR', val: String(report.key_decisions.length) },
        { label: 'SAYISAL HEDEF', val: String(report.numeric_targets.length) },
        { label: 'HEDEF', val: String(report.goals.length) },
        { label: 'YAPILACAK', val: String(report.todos.length) },
        { label: 'KİŞİ GÖREVİ', val: String(report.assigned_tasks.length) },
      ];
      ensureSpace(44);
      const sy = doc.y;
      const gap = 6;
      const cw = (width - gap * (stats.length - 1)) / stats.length;
      stats.forEach((st, idx) => {
        const cx = left + idx * (cw + gap);
        doc.roundedRect(cx, sy, cw, 34, 4).fillAndStroke('#F4F2F7', '#D8D3E0');
        doc.font(useBold).fontSize(12).fillColor('#46034D').text(st.val, cx + 4, sy + 5, {
          width: cw - 8,
          align: 'center',
        });
        doc.font(useBold).fontSize(5.8).fillColor('#6B7280').text(st.label, cx + 2, sy + 21, {
          width: cw - 4,
          align: 'center',
        });
      });
      doc.y = sy + 46;
    }

    let secNum = 2;

    // 2) Topic Summaries
    if (report.topic_summaries.length > 0) {
      drawSectionHeading(`${secNum++}. Konu Başlıklarına Göre Toplantı Özeti (${report.topic_summaries.length})`);
      report.topic_summaries.forEach((tp) => {
        doc.font(useBold).fontSize(9.6);
        const hHead = doc.heightOfString(tp.heading || 'Konu', { width: width - 22 });
        doc.font(useRegular).fontSize(8.7);
        const hSum = tp.summary ? doc.heightOfString(tp.summary, { width: width - 22, lineGap: 2 }) : 0;
        const kpHeights = tp.key_points.map((kp) =>
          doc.heightOfString(`• ${kp}`, { width: width - 32, lineGap: 1.5 })
        );
        const hPts = kpHeights.reduce((a, b) => a + b + 2.5, 0);
        const cardH = Math.max(30, hHead + (hSum ? hSum + 4 : 0) + (hPts ? hPts + 4 : 0) + 16);
        ensureSpace(Math.min(cardH + 6, 180));
        const cy = doc.y;
        doc.roundedRect(left, cy, width, cardH, 5).fillAndStroke('#FAFAFC', '#D8D3E0');
        doc.font(useBold).fontSize(9.6).fillColor('#46034D').text(tp.heading || 'Konu', left + 11, cy + 7, {
          width: width - 22,
        });
        let py = doc.y + 3;
        if (tp.summary) {
          doc.font(useRegular).fontSize(8.7).fillColor('#111827').text(tp.summary, left + 11, py, {
            width: width - 22,
            lineGap: 2,
          });
          py = doc.y + 4;
        }
        tp.key_points.forEach((kp) => {
          doc.font(useRegular).fontSize(8.4).fillColor('#374151').text(`• ${kp}`, left + 18, py, {
            width: width - 29,
            lineGap: 1.5,
          });
          py = doc.y + 2.5;
        });
        doc.y = cy + cardH + 6;
      });
      doc.moveDown(0.4);
    }

    // 3) Key Decisions
    if (report.key_decisions.length > 0) {
      drawSectionHeading(`${secNum++}. Alınan Kararlar (${report.key_decisions.length})`);
      report.key_decisions.forEach((dec, idx) => {
        doc.font(useRegular).fontSize(9);
        const th = doc.heightOfString(dec, { width: width - 40, lineGap: 2 });
        const rh = Math.max(24, th + 12);
        ensureSpace(rh + 4);
        const ry = doc.y;
        doc.roundedRect(left, ry, width, rh, 4).fillAndStroke(idx % 2 === 0 ? '#F9F7FB' : '#FFFFFF', '#E5E7EB');
        doc.roundedRect(left + 6, ry + 6, 18, 16, 3).fill('#46034D');
        doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text(String(idx + 1), left + 6, ry + 9.5, {
          width: 18,
          align: 'center',
        });
        doc.font(useRegular).fontSize(9).fillColor('#111827').text(dec, left + 32, ry + 6, {
          width: width - 40,
          lineGap: 2,
        });
        doc.y = ry + rh + 4;
      });
      doc.moveDown(0.6);
    }

    // 4) Numeric Targets & Quotas Table
    if (report.numeric_targets.length > 0) {
      drawSectionHeading(`${secNum++}. Sayısal Hedefler ve Kotalar (${report.numeric_targets.length})`);
      const wM = 122;
      const wV = 78;
      const wO = 92;
      const wT = 68;
      const wC = width - wM - wV - wO - wT;
      ensureSpace(24);
      const hy = doc.y;
      doc.rect(left, hy, width, 22).fill('#46034D');
      doc.font(useBold).fontSize(7.9).fillColor('#FFFFFF').text('Metrik / Konu', left + 6, hy + 6, { width: wM - 8 });
      doc.font(useBold).fontSize(7.9).fillColor('#FFFFFF').text('Sayı / Hedef', left + wM + 5, hy + 6, { width: wV - 8 });
      doc.font(useBold).fontSize(7.9).fillColor('#FFFFFF').text('Sorumlu', left + wM + wV + 5, hy + 6, { width: wO - 8 });
      doc.font(useBold).fontSize(7.9).fillColor('#FFFFFF').text('Süre / Dönem', left + wM + wV + wO + 5, hy + 6, { width: wT - 8 });
      doc.font(useBold).fontSize(7.9).fillColor('#FFFFFF').text('Bağlam / Not', left + wM + wV + wO + wT + 5, hy + 6, { width: wC - 8 });
      doc.y = hy + 22;

      report.numeric_targets.forEach((n, idx) => {
        doc.font(useBold).fontSize(8.3);
        const h1 = doc.heightOfString(n.metric || '-', { width: wM - 10 });
        const h2 = doc.heightOfString(n.target_value || '-', { width: wV - 8 });
        doc.font(useRegular).fontSize(8.1);
        const h3 = doc.heightOfString(n.owner || '-', { width: wO - 8 });
        const h4 = doc.heightOfString(n.timeframe || '-', { width: wT - 8 });
        const h5 = doc.heightOfString(n.context || '-', { width: wC - 8, lineGap: 1.5 });
        const rh = Math.max(24, Math.max(h1, h2, h3, h4, h5) + 11);
        ensureSpace(rh + 3);
        const ry = doc.y;
        doc.rect(left, ry, width, rh).fillAndStroke(idx % 2 === 0 ? '#FAF5FB' : '#FFFFFF', '#E5E7EB');
        doc.font(useBold).fontSize(8.2).fillColor('#111827').text(n.metric || '-', left + 6, ry + 5.5, { width: wM - 10 });
        doc.font(useBold).fontSize(8.4).fillColor('#680571').text(n.target_value || '-', left + wM + 5, ry + 5.5, { width: wV - 8 });
        doc.font(useRegular).fontSize(8).fillColor('#374151').text(n.owner || '-', left + wM + wV + 5, ry + 5.5, { width: wO - 8 });
        doc.font(useRegular).fontSize(7.9).fillColor('#4B5563').text(n.timeframe || '-', left + wM + wV + wO + 5, ry + 5.5, { width: wT - 8 });
        doc.font(useRegular).fontSize(7.9).fillColor('#4B5563').text(n.context || '-', left + wM + wV + wO + wT + 5, ry + 5.5, { width: wC - 8, lineGap: 1.5 });
        doc.y = ry + rh;
      });
      doc.moveDown(0.9);
    }

    // 5) Goals Table
    if (report.goals.length > 0) {
      drawSectionHeading(`${secNum++}. Hedef Listesi (${report.goals.length})`);
      const w1 = 136;
      const wOwner = 96;
      const w3 = 74;
      const w2 = width - w1 - wOwner - w3;
      ensureSpace(24);
      const hy = doc.y;
      doc.rect(left, hy, width, 22).fill('#0E0C12');
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Hedef', left + 7, hy + 6, { width: w1 - 10 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Açıklama / Kapsam', left + w1 + 6, hy + 6, { width: w2 - 10 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Sorumlu', left + w1 + w2 + 6, hy + 6, { width: wOwner - 10 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Tarih', left + w1 + w2 + wOwner + 6, hy + 6, { width: w3 - 10 });
      doc.y = hy + 22;

      report.goals.forEach((g, idx) => {
        doc.font(useBold).fontSize(8.4);
        const h1 = doc.heightOfString(g.title, { width: w1 - 12 });
        doc.font(useRegular).fontSize(8.3);
        const h2 = doc.heightOfString(g.detail || '-', { width: w2 - 12, lineGap: 1.5 });
        const hO = doc.heightOfString(g.owner || '-', { width: wOwner - 10 });
        const h3 = doc.heightOfString(g.target_date || '-', { width: w3 - 10 });
        const rh = Math.max(24, Math.max(h1, h2, hO, h3) + 11);
        ensureSpace(rh + 3);
        const ry = doc.y;
        doc.rect(left, ry, width, rh).fillAndStroke(idx % 2 === 0 ? '#FAFAFC' : '#F3F4F6', '#E5E7EB');
        doc.font(useBold).fontSize(8.4).fillColor('#46034D').text(g.title, left + 7, ry + 5.5, { width: w1 - 12 });
        doc.font(useRegular).fontSize(8.3).fillColor('#111827').text(g.detail || '-', left + w1 + 6, ry + 5.5, {
          width: w2 - 12,
          lineGap: 1.5,
        });
        doc.font(useRegular).fontSize(8.1).fillColor('#374151').text(g.owner || '-', left + w1 + w2 + 6, ry + 5.5, {
          width: wOwner - 10,
        });
        doc.font(useRegular).fontSize(8).fillColor('#4B5563').text(g.target_date || '-', left + w1 + w2 + wOwner + 6, ry + 5.5, {
          width: w3 - 10,
        });
        doc.y = ry + rh;
      });
      doc.moveDown(0.9);
    }

    // 6) To-Do List Table
    if (report.todos.length > 0) {
      drawSectionHeading(`${secNum++}. Yapılacaklar Listesi (${report.todos.length})`);
      const wCheck = 24;
      const wOwner = 92;
      const wPrio = 58;
      const wDue = 68;
      const wItem = width - wCheck - wOwner - wPrio - wDue;
      ensureSpace(24);
      const hy = doc.y;
      doc.rect(left, hy, width, 22).fill('#0E0C12');
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('✓', left + 8, hy + 6, { width: wCheck - 8 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Yapılacak İş', left + wCheck + 5, hy + 6, { width: wItem - 8 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('İlgili / Kişi', left + wCheck + wItem + 5, hy + 6, { width: wOwner - 8 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Öncelik', left + wCheck + wItem + wOwner + 5, hy + 6, { width: wPrio - 8 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Tarih', left + wCheck + wItem + wOwner + wPrio + 5, hy + 6, { width: wDue - 8 });
      doc.y = hy + 22;

      report.todos.forEach((t, idx) => {
        doc.font(useRegular).fontSize(8.4);
        const hText = doc.heightOfString(t.item, { width: wItem - 10, lineGap: 1.5 });
        const hOwn = doc.heightOfString(t.owner || '-', { width: wOwner - 8 });
        const hDue = doc.heightOfString(t.due_date || '-', { width: wDue - 8 });
        const rh = Math.max(24, Math.max(hText, hOwn, hDue) + 11);
        ensureSpace(rh + 3);
        const ry = doc.y;
        doc.rect(left, ry, width, rh).fillAndStroke(idx % 2 === 0 ? '#FAFAFC' : '#F3F4F6', '#E5E7EB');
        doc.rect(left + 7, ry + 7, 10, 10).strokeColor('#680571').lineWidth(1).stroke();
        doc.font(useRegular).fontSize(8.4).fillColor('#111827').text(t.item, left + wCheck + 5, ry + 5.5, {
          width: wItem - 10,
          lineGap: 1.5,
        });
        doc.font(useRegular).fontSize(8).fillColor('#374151').text(t.owner || '-', left + wCheck + wItem + 5, ry + 5.5, {
          width: wOwner - 8,
        });
        const prioColor = t.priority === 'Yüksek' ? '#991B1B' : t.priority === 'Düşük' ? '#065F46' : '#6B21A8';
        doc.font(useBold).fontSize(7.9).fillColor(prioColor).text(t.priority, left + wCheck + wItem + wOwner + 5, ry + 5.5, {
          width: wPrio - 8,
        });
        doc.font(useRegular).fontSize(7.9).fillColor('#4B5563').text(t.due_date || '-', left + wCheck + wItem + wOwner + wPrio + 5, ry + 5.5, {
          width: wDue - 8,
        });
        doc.y = ry + rh;
      });
      doc.moveDown(0.9);
    }

    // 7) Assigned Tasks Table
    if (report.assigned_tasks.length > 0) {
      drawSectionHeading(`${secNum++}. Kişilere Verilen Görevler ve Görev Dağılımı (${report.assigned_tasks.length})`);
      const wWho = 122;
      const wDue = 72;
      const wNote = 104;
      const wTask = width - wWho - wDue - wNote;
      ensureSpace(24);
      const hy = doc.y;
      doc.rect(left, hy, width, 22).fill('#0E0C12');
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Sorumlu Kişi / Birim', left + 7, hy + 6, { width: wWho - 10 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Verilen / Üstlenilen Görev', left + wWho + 6, hy + 6, { width: wTask - 10 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Son Tarih', left + wWho + wTask + 6, hy + 6, { width: wDue - 10 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Bağlam / Not', left + wWho + wTask + wDue + 6, hy + 6, { width: wNote - 10 });
      doc.y = hy + 22;

      report.assigned_tasks.forEach((a, idx) => {
        doc.font(useBold).fontSize(8.4);
        const h1 = doc.heightOfString(a.assignee, { width: wWho - 12 });
        doc.font(useRegular).fontSize(8.4);
        const h2 = doc.heightOfString(a.task, { width: wTask - 12, lineGap: 1.5 });
        const h3 = doc.heightOfString(a.due_date || '-', { width: wDue - 10 });
        const h4 = doc.heightOfString(a.note || '-', { width: wNote - 10 });
        const rh = Math.max(24, Math.max(h1, h2, h3, h4) + 11);
        ensureSpace(rh + 3);
        const ry = doc.y;
        doc.rect(left, ry, width, rh).fillAndStroke(idx % 2 === 0 ? '#FAFAFC' : '#F3F4F6', '#E5E7EB');
        doc.font(useBold).fontSize(8.4).fillColor('#46034D').text(a.assignee, left + 7, ry + 5.5, { width: wWho - 12 });
        doc.font(useRegular).fontSize(8.4).fillColor('#111827').text(a.task, left + wWho + 6, ry + 5.5, {
          width: wTask - 12,
          lineGap: 1.5,
        });
        doc.font(useRegular).fontSize(8).fillColor('#4B5563').text(a.due_date || '-', left + wWho + wTask + 6, ry + 5.5, {
          width: wDue - 10,
        });
        doc.font(useRegular).fontSize(7.9).fillColor('#4B5563').text(a.note || '-', left + wWho + wTask + wDue + 6, ry + 5.5, {
          width: wNote - 10,
        });
        doc.y = ry + rh;
      });
      doc.moveDown(0.9);
    }

    // 8) Deadlines & Follow-up Calendar Table
    if (report.deadlines_and_followups.length > 0) {
      drawSectionHeading(`${secNum++}. Tarihler, Terminler ve Takip Planı (${report.deadlines_and_followups.length})`);
      const wDate = 112;
      const wResp = 118;
      const wEvent = width - wDate - wResp;
      ensureSpace(24);
      const hy = doc.y;
      doc.rect(left, hy, width, 22).fill('#0E0C12');
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Tarih / Dönem', left + 7, hy + 6, { width: wDate - 10 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('İş / Kontrol / Teslimat', left + wDate + 6, hy + 6, { width: wEvent - 10 });
      doc.font(useBold).fontSize(8).fillColor('#FFFFFF').text('Sorumlu', left + wDate + wEvent + 6, hy + 6, { width: wResp - 10 });
      doc.y = hy + 22;

      report.deadlines_and_followups.forEach((d, idx) => {
        doc.font(useBold).fontSize(8.2);
        const h1 = doc.heightOfString(d.date_or_period || '-', { width: wDate - 10 });
        doc.font(useRegular).fontSize(8.3);
        const h2 = doc.heightOfString(d.event || '-', { width: wEvent - 10, lineGap: 1.5 });
        const h3 = doc.heightOfString(d.responsible || '-', { width: wResp - 10 });
        const rh = Math.max(22, Math.max(h1, h2, h3) + 10);
        ensureSpace(rh + 3);
        const ry = doc.y;
        doc.rect(left, ry, width, rh).fillAndStroke(idx % 2 === 0 ? '#FAFAFC' : '#F3F4F6', '#E5E7EB');
        doc.font(useBold).fontSize(8.2).fillColor('#46034D').text(d.date_or_period || '-', left + 7, ry + 5, { width: wDate - 10 });
        doc.font(useRegular).fontSize(8.3).fillColor('#111827').text(d.event || '-', left + wDate + 6, ry + 5, {
          width: wEvent - 10,
          lineGap: 1.5,
        });
        doc.font(useRegular).fontSize(8.1).fillColor('#374151').text(d.responsible || '-', left + wDate + wEvent + 6, ry + 5, {
          width: wResp - 10,
        });
        doc.y = ry + rh;
      });
      doc.moveDown(0.9);
    }

    // 9) Open Questions
    if (report.open_questions.length > 0) {
      drawSectionHeading(`${secNum++}. Açık Kalan Konular ve Bekleyen Maddeler`);
      report.open_questions.forEach((q) => {
        doc.font(useRegular).fontSize(8.9);
        const qh = doc.heightOfString(`• ${q}`, { width: width - 16, lineGap: 2 });
        ensureSpace(qh + 6);
        doc.font(useRegular).fontSize(8.9).fillColor('#1F2937').text(`• ${q}`, left + 8, doc.y, {
          width: width - 16,
          lineGap: 2,
        });
        doc.moveDown(0.32);
      });
      doc.moveDown(0.6);
    }

    // 10) Full Speaker-Attributed Transcript Appendix
    if (payload.include_transcript !== false && payload.transcript_text && payload.transcript_text.trim()) {
      doc.addPage();
      doc.y = 44;
      drawSectionHeading('Ek: Ses Kaydı Tam Konuşma Dökümü (Konuşmacı İsimli Birebir Metin)');
      const lines = payload.transcript_text.trim().split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
          doc.moveDown(0.28);
          continue;
        }
        // Section divider lines like "--- Kayıt 1: ... ---" or "[Bölüm 1/3 ...]"
        if (/^(--+|\[Kayıt |\[Bölüm )/i.test(line)) {
          ensureSpace(24);
          const sy = doc.y;
          doc.roundedRect(left, sy, width, 18, 3).fill('#EFEAF3');
          doc.font(useBold).fontSize(8).fillColor('#46034D').text(line, left + 8, sy + 5, { width: width - 16 });
          doc.y = sy + 22;
          continue;
        }
        // Match "[12:34] Speaker Name: spoken text" or "Speaker Name: spoken text"
        const matchWithTime = line.match(/^\[([^\]]{1,24})\]\s*([^:]{1,60}):\s*(.+)$/);
        const matchSpeaker = !matchWithTime ? line.match(/^([^:]{2,55}):\s*(.+)$/) : null;
        if (matchWithTime) {
          const [, ts, speaker, text] = matchWithTime;
          const prefix = `[${ts}] ${speaker.trim()}: `;
          doc.font(useRegular).fontSize(8.5);
          const h = doc.heightOfString(prefix + text, { width: width - 12, lineGap: 2 });
          ensureSpace(Math.min(h + 5, 160));
          doc
            .font(useBold)
            .fontSize(8.3)
            .fillColor('#46034D')
            .text(prefix, left + 6, doc.y, { width: width - 12, continued: true, lineGap: 2 })
            .font(useRegular)
            .fontSize(8.5)
            .fillColor('#1F2937')
            .text(text, { lineGap: 2 });
          doc.moveDown(0.22);
        } else if (matchSpeaker) {
          const [, speaker, text] = matchSpeaker;
          const prefix = `${speaker.trim()}: `;
          doc.font(useRegular).fontSize(8.5);
          const h = doc.heightOfString(prefix + text, { width: width - 12, lineGap: 2 });
          ensureSpace(Math.min(h + 5, 160));
          doc
            .font(useBold)
            .fontSize(8.3)
            .fillColor('#46034D')
            .text(prefix, left + 6, doc.y, { width: width - 12, continued: true, lineGap: 2 })
            .font(useRegular)
            .fontSize(8.5)
            .fillColor('#1F2937')
            .text(text, { lineGap: 2 });
          doc.moveDown(0.22);
        } else {
          doc.font(useRegular).fontSize(8.5);
          const h = doc.heightOfString(line, { width: width - 12, lineGap: 2 });
          ensureSpace(Math.min(h + 4, 160));
          doc.font(useRegular).fontSize(8.5).fillColor('#1F2937').text(line, left + 6, doc.y, {
            width: width - 12,
            lineGap: 2,
          });
          doc.moveDown(0.18);
        }
      }
    }

    // Footer with page numbers across all buffered pages
    const range = doc.bufferedPageRange();
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const fy = doc.page.height - 34;
      doc.moveTo(left, fy - 6).lineTo(left + width, fy - 6).strokeColor('#D1D5DB').lineWidth(0.5).stroke();
      doc
        .font(useRegular)
        .fontSize(7.5)
        .fillColor('#6B7280')
        .text(
          `THE WITCHES COMMUNITY PORTAL · Gizli Yüksek Konsey Raporu · ${stamp} · Sayfa ${i + 1} / ${range.count}`,
          left,
          fy,
          { width, align: 'center' }
        );
    }

    doc.end();
  });
}

function getTurkishFonts() {
  const regular = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  const bold = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
  const serif = '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf';
  return {
    regular: fs.existsSync(regular) ? regular : 'Helvetica',
    bold: fs.existsSync(bold) ? bold : 'Helvetica-Bold',
    serif: fs.existsSync(serif) ? serif : 'Times-Bold',
  };
}

function formatDurationTurkish(sec: number): string {
  const total = Math.max(0, Math.round(sec || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const rem = total % 60;
  if (hrs > 0) return `${hrs} sa ${mins} dk ${rem} sn`;
  if (mins > 0) return `${mins} dk ${rem} sn`;
  return `${rem} sn`;
}

function safeSlug(raw: string): string {
  const cleaned = String(raw || 'Yuksek_Konsey_Toplanti')
    .replace(/[^a-zA-Z0-9ğüşıöçĞÜŞİÖÇ_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 72);
  return cleaned || 'Yuksek_Konsey_Toplanti';
}

function buildHighCouncilMeetingPdfBuffer(data: MeetingPdfPayload): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 44, bottom: 48, left: 44, right: 44 },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fonts = getTurkishFonts();
    if (fonts.regular.endsWith('.ttf')) doc.registerFont('Regular', fonts.regular);
    if (fonts.bold.endsWith('.ttf')) doc.registerFont('Bold', fonts.bold);
    if (fonts.serif.endsWith('.ttf')) doc.registerFont('Serif', fonts.serif);

    const useRegular = fonts.regular.endsWith('.ttf') ? 'Regular' : 'Helvetica';
    const useBold = fonts.bold.endsWith('.ttf') ? 'Bold' : 'Helvetica-Bold';
    const useSerif = fonts.serif.endsWith('.ttf') ? 'Serif' : 'Times-Bold';

    const left = 44;
    const width = doc.page.width - left * 2;
    const bottom = doc.page.height - 54;

    const ensureSpace = (needed: number) => {
      if (doc.y + needed > bottom) {
        doc.addPage();
        doc.y = 44;
      }
    };

    // Header Banner
    const topY = doc.y;
    doc.roundedRect(left, topY, width, 86, 8).fill('#46034D');
    doc
      .font(useSerif)
      .fontSize(10.5)
      .fillColor('#D1D5DB')
      .text('THE WITCHES COMMUNITY PORTAL  ·  YÜKSEK KONSEY', left + 18, topY + 14, {
        width: width - 36,
      });
    doc
      .font(useBold)
      .fontSize(15.5)
      .fillColor('#FFFFFF')
      .text(String(data.title || 'Yüksek Konsey Toplantı Tutanağı').slice(0, 140), left + 18, topY + 32, {
        width: width - 36,
      });
    doc
      .font(useRegular)
      .fontSize(8.5)
      .fillColor('#E5E7EB')
      .text(
        `Dönem: ${data.period_month || '-'}  ·  Süre: ${formatDurationTurkish(Number(data.duration_sec || 0))}  ·  Başlatan: ${data.started_by_name || '-'}`,
        left + 18,
        topY + 62,
        { width: width - 36 }
      );
    doc.y = topY + 102;

    // Meeting Metadata Box
    const participants = Array.isArray(data.participant_names) ? data.participant_names.filter(Boolean) : [];
    const audioNames = Array.isArray(data.audio_file_names) ? data.audio_file_names.filter(Boolean) : [];
    const metaLines = [
      `Başlangıç: ${data.started_at || '-'}   |   Bitiş: ${data.ended_at || 'Devam ediyor'}`,
      `Katılımcılar (${participants.length}): ${participants.join(', ') || '-'}`,
      ...(audioNames.length > 0 ? [`Ses Kaydı Dosyaları: ${audioNames.join(', ')}`] : []),
    ];

    doc.font(useRegular).fontSize(8.8);
    let metaH = 18;
    for (const line of metaLines) {
      metaH += doc.heightOfString(line, { width: width - 24 }) + 4;
    }
    ensureSpace(metaH + 12);
    const my = doc.y;
    doc.roundedRect(left, my, width, metaH, 6).fillAndStroke('#F4F2F7', '#D1D5DB');
    let curY = my + 9;
    for (const line of metaLines) {
      doc.font(useRegular).fontSize(8.8).fillColor('#1F2937').text(line, left + 12, curY, { width: width - 24 });
      curY = doc.y + 4;
    }
    doc.y = my + metaH + 16;

    // Optional Summary Notes
    if (data.summary_notes && String(data.summary_notes).trim()) {
      ensureSpace(44);
      const sy = doc.y;
      doc.rect(left, sy, 4, 15).fill('#680571');
      doc.font(useBold).fontSize(11).fillColor('#46034D').text('Toplantı Özeti ve Alınan Kararlar', left + 12, sy + 1);
      doc.y = sy + 22;
      doc
        .font(useRegular)
        .fontSize(9.5)
        .fillColor('#111827')
        .text(String(data.summary_notes).trim(), left, doc.y, { width, lineGap: 3 });
      doc.moveDown(0.9);
    }

    // Speaker-Attributed Transcript Section
    ensureSpace(36);
    const ty = doc.y;
    doc.rect(left, ty, 4, 15).fill('#680571');
    doc.font(useBold).fontSize(11).fillColor('#46034D').text('Konuşma Dökümü (Kim Ne Dedi)', left + 12, ty + 1);
    doc.y = ty + 24;

    const transcripts = Array.isArray(data.transcripts) ? data.transcripts : [];
    if (transcripts.length === 0) {
      doc
        .font(useRegular)
        .fontSize(9.2)
        .fillColor('#6B7280')
        .text('Bu toplantı için kaydedilmiş metin dökümü bulunmuyor.', left, doc.y, { width });
    } else {
      const colTimeW = 54;
      const colSpeakerW = 142;
      const colTextW = width - colTimeW - colSpeakerW;

      ensureSpace(24);
      const hy = doc.y;
      doc.rect(left, hy, width, 22).fill('#0E0C12');
      doc.font(useBold).fontSize(8.2).fillColor('#FFFFFF').text('Saat', left + 6, hy + 6, { width: colTimeW - 8 });
      doc.font(useBold).fontSize(8.2).fillColor('#FFFFFF').text('Konuşan', left + colTimeW + 6, hy + 6, { width: colSpeakerW - 10 });
      doc.font(useBold).fontSize(8.2).fillColor('#FFFFFF').text('İfade / Not', left + colTimeW + colSpeakerW + 6, hy + 6, { width: colTextW - 10 });
      doc.y = hy + 22;

      transcripts.forEach((row, idx) => {
        const timeTxt = String(row.timestamp_label || '-').slice(0, 16);
        const speakerLabel = [row.speaker_name || 'Yetkili', row.speaker_title ? `(${row.speaker_title})` : '']
          .filter(Boolean)
          .join(' ');
        const spokenTxt = String(row.spoken_text || '').trim() || '-';

        doc.font(useRegular).fontSize(8.6);
        const hSpeaker = doc.heightOfString(speakerLabel, { width: colSpeakerW - 12 });
        const hText = doc.heightOfString(spokenTxt, { width: colTextW - 12, lineGap: 2 });
        const rowH = Math.max(22, Math.max(hSpeaker, hText) + 12);

        ensureSpace(rowH + 4);
        const ry = doc.y;
        doc.rect(left, ry, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FAFAFC' : '#F3F4F6', '#E5E7EB');
        doc.font(useRegular).fontSize(8.2).fillColor('#4B5563').text(timeTxt, left + 6, ry + 6, { width: colTimeW - 8 });
        doc.font(useBold).fontSize(8.3).fillColor('#46034D').text(speakerLabel, left + colTimeW + 6, ry + 6, { width: colSpeakerW - 12 });
        doc.font(useRegular).fontSize(8.6).fillColor('#111827').text(spokenTxt, left + colTimeW + colSpeakerW + 6, ry + 6, {
          width: colTextW - 12,
          lineGap: 2,
        });
        doc.y = ry + rowH;
      });
    }

    ensureSpace(34);
    doc.moveDown(1);
    doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor('#D1D5DB').lineWidth(0.7).stroke();
    doc.moveDown(0.35);
    doc
      .font(useRegular)
      .fontSize(7.8)
      .fillColor('#6B7280')
      .text(
        `THE WITCHES COMMUNITY PORTAL · Gizli Yüksek Konsey Toplantı Arşivi · Oluşturulma: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
        left,
        doc.y,
        { width, align: 'center' }
      );

    doc.end();
  });
}

function isNoiseTranscript(raw: string): boolean {
  const clean = raw.trim().toLowerCase();
  if (!clean || clean.length < 2) return true;
  if (/^[\s.,!?…\-_[\]()]+$/.test(clean)) return true;
  const stripped = clean.replace(/[\[\]().,!?:"'“”]/g, '').trim();
  if (
    /^(sessizlik|sessiz|konuşma yok|konusma yok|gürültü|arka plan gürültüsü|nefes|öksürük|müzik|blank audio|silence|noise|inaudible|bos|boş|yok)$/i.test(
      stripped
    )
  ) {
    return true;
  }
  return false;
}

export function registerHighCouncilRoutes(
  app: Express,
  httpServer: http.Server,
  verifyFirebaseBearer: (req: VerifiedRequest, res: Response, next: NextFunction) => Promise<void> | void,
  adminApp: AdminApp
) {
  registerHighCouncilAudioSessionRoutes(app, verifyFirebaseBearer, {
    transcribeAudioWithFallback,
    isNoiseTranscript,
    isRateLimitOrQuotaError,
  });

  // 1) Transcribe a single speaker's voice turn into strict verbatim Turkish text
  app.post('/api/high-council/transcribe-turn', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const { audio_b64, mime_type, context_hint } = req.body as {
        audio_b64?: string;
        mime_type?: string;
        context_hint?: string;
      };
      if (!audio_b64 || typeof audio_b64 !== 'string' || audio_b64.length < 200) {
        res.json({ text: '' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Ses yazıya döküm anahtarı tanımlanmamış.' });
        return;
      }
      const cleanMime = String(mime_type || 'audio/wav').split(';')[0].trim() || 'audio/wav';
      const safeHint = typeof context_hint === 'string' ? context_hint.replace(/[\r\n]+/g, ' ').trim().slice(0, 400) : '';
      const instruction = [
        'Bu ses kaydındaki Türkçe konuşmayı KELİMESİ KELİMESİNE, söylendiği şekliyle AYNEN yazıya dök.',
        'Kesin kurallar:',
        '- Cümleleri özetleme, düzeltme, eş anlamlısıyla değiştirme veya yeniden yazma; konuşmacının ağzından çıkan gerçek kelimeleri birebir yaz.',
        '- Duyulmayan veya olmayan hiçbir kelimeyi uydurma/ekleme.',
        '- Sadece sessizlik, nefes, tıklama veya arka plan gürültüsü varsa tamamen boş döndür.',
        '- Özel isimler, sayılar, tarihler, kurul ve birim adlarına özellikle dikkat et.',
        '- Sadece dökülen metni döndür; açıklama, tırnak veya ön ek ekleme.',
        ...(safeHint ? [`Toplantı bağlamı / olası isimler (yalnızca doğru yazım için ipucu, metinde yoksa ekleme): ${safeHint}`] : []),
      ].join('\n');

      let rawText = '';
      try {
        rawText = await transcribeAudioWithFallback(audio_b64, cleanMime, instruction);
      } catch (err) {
        console.warn('High council transcribe-turn failed:', err instanceof Error ? err.message.slice(0, 200) : err);
        res.json({ text: '' });
        return;
      }
      const cleaned = rawText
        .replace(/^\s*["'“”]+|["'“”]+\s*$/g, '')
        .replace(/^(transkript|metin|konuşma|döküm)\s*:\s*/i, '')
        .trim();
      res.json({ text: isNoiseTranscript(cleaned) ? '' : cleaned.slice(0, 3800) });
    } catch (err) {
      console.error('High council transcribe error:', err);
      res.json({ text: '' });
    }
  });

  // 2) Export a High Council Meeting (with full speaker-attributed transcript) as institutional PDF
  app.post('/api/export/high-council-meeting-pdf', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const meeting = (req.body as { meeting?: MeetingPdfPayload })?.meeting;
      if (!meeting || typeof meeting !== 'object') {
        res.status(400).json({ error: 'Toplantı verisi bulunamadı.' });
        return;
      }
      const pdfBuffer = await buildHighCouncilMeetingPdfBuffer(meeting);
      const filename = `${safeSlug(meeting.title || `Yuksek_Konsey_${meeting.period_month || 'Toplanti'}`)}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
      res.send(pdfBuffer);
    } catch (err) {
      console.error('High council PDF export error:', err);
      res.status(500).json({ error: 'Toplantı PDF tutanağı oluşturulamadı.' });
    }
  });

  // 2b) Full recording audio chunk -> clean, zero-hallucination verbatim Turkish transcription
  app.post('/api/high-council/transcribe-recording', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const { audio_b64, mime_type, title, participant_names, chunk_label, has_speech } = req.body as {
        audio_b64?: string;
        mime_type?: string;
        title?: string;
        participant_names?: string[];
        chunk_label?: string;
        has_speech?: boolean;
      };
      if (!audio_b64 || typeof audio_b64 !== 'string' || audio_b64.length < 300) {
        res.status(400).json({ error: 'Geçerli ses kaydı verisi gönderilmedi.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Ses yazıya döküm anahtarı tanımlanmamış.' });
        return;
      }
      const cleanMime = String(mime_type || 'audio/wav').split(';')[0].trim() || 'audio/wav';
      const participants = Array.isArray(participant_names) ? participant_names.filter(Boolean).slice(0, 30) : [];

      // Deliberately NO fake example phrases and NO noisy live STT hints in the audio prompt,
      // because weak/fast models echo prompt examples instead of transcribing the real audio.
      const instruction = [
        'Bu ses kaydındaki TÜM Türkçe konuşmaları başından sonuna kadar, DUYDUĞUN ŞEKLİYLE kelimesi kelimesine yazıya dök.',
        ...(title ? [`Toplantı başlığı (yalnızca bağlam): ${title}`] : []),
        ...(chunk_label ? [`Bölüm: ${chunk_label}`] : []),
        ...(participants.length > 0
          ? [`Katılımcı isimleri (yalnızca isimlerin doğru yazımı için): ${participants.join(', ')}`]
          : []),
        '',
        'KESİN KURALLAR:',
        '- Yalnızca bu ses kaydında GERÇEKTEN duyduğun kelimeleri yaz. Hiçbir cümleyi özetleme, atlama veya uydurma.',
        '- Konuşmacı değiştiğinde yeni satıra geç. İsim ses kaydından gerçekten anlaşılıyorsa "Ad Soyad: ..." yaz; ayırt edilemiyorsa "Konuşmacı 1:", "Konuşmacı 2:" etiketlerini tutarlı kullan. Listede olmayan veya seste geçmeyen isim uydurma.',
        '- Sayıları, tarihleri, tutarları, süreleri, konu başlıklarını ve kişi/birim adlarını duyduğun hâliyle eksiksiz yaz.',
        '- Bu kayıtta hiç konuşma yoksa yalnızca SESSIZ yaz.',
        '- Giriş cümlesi, yorum veya açıklama ekleme; doğrudan konuşma metnini döndür.',
      ].join('\n');

      let rawText = '';
      try {
        rawText = await transcribeAudioWithFallback(audio_b64, cleanMime, instruction, {
          allowHeliumRetry: true,
          hasSpeech: has_speech !== false,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Ses kaydı metne çevrilemedi.';
        console.error('transcribe-recording failed:', msg);
        res.status(isRateLimitOrQuotaError(err) ? 429 : 502).json({
          error: isRateLimitOrQuotaError(err)
            ? 'Ses yazıya döküm kotası geçici olarak doldu. Lütfen biraz sonra tekrar deneyin.'
            : `Ses yazıya döküm servisi hatası: ${msg.slice(0, 220)}`,
        });
        return;
      }

      const cleaned = rawText
        .replace(/^\s*["'“”]+|["'“”]+\s*$/g, '')
        .replace(/^(transkript|metin|konuşma|döküm)\s*:\s*/i, '')
        .trim();
      res.json({ text: isNoiseTranscript(cleaned) ? '' : cleaned });
    } catch (err) {
      console.error('transcribe-recording error:', err);
      res.status(500).json({ error: 'Ses kaydı işlenirken beklenmeyen hata oluştu.' });
    }
  });

  // 2c) Generate structured Turkish AI meeting report (goals, todos, assigned tasks, decisions) from transcript
  app.post('/api/high-council/generate-meeting-report', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const { meeting, transcript_text } = req.body as {
        meeting?: MeetingPdfPayload;
        transcript_text?: string;
      };
      const cleanTranscript = String(transcript_text || '').trim();
      if (cleanTranscript.length < 15) {
        res.status(400).json({ error: 'Rapor oluşturmak için yeterli konuşma metni bulunmuyor.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Yapay zeka anahtarı tanımlanmamış.' });
        return;
      }

      const participants = Array.isArray(meeting?.participant_names)
        ? meeting!.participant_names!.filter(Boolean).join(', ')
        : '';

      const prompt = [
        `Toplantı Başlığı: ${meeting?.title || 'Yüksek Konsey Toplantısı'}`,
        `Dönem: ${meeting?.period_month || '-'}`,
        `Tarih: ${meeting?.started_at || '-'}`,
        ...(participants ? [`Katılımcılar: ${participants}`] : []),
        '',
        'Aşağıdaki konuşma dökümünü başından sonuna satır satır oku. YALNIZCA dökümde gerçekten geçen bilgileri kullanarak kapsamlı, düzenli ve sadık bir Türkçe toplantı raporu çıkar.',
        '',
        'KONUŞMA DÖKÜMÜ:',
        cleanTranscript.slice(0, 250000),
      ].join('\n');

      const systemInstruction = [
        'Sen THE WITCHES COMMUNITY PORTAL Yüksek Konsey toplantı raportörüsün.',
        'Görevin aşağıdaki konuşma dökümünü İLK SATIRDAN SON SATIRA kadar okuyup toplantıda GERÇEKTEN konuşulan her konuyu, kararı, hedefi, sayıyı, yapılacak işi ve görev dağılımını eksiksiz aktarmaktır.',
        '',
        'SADAKAT VE DOĞRULUK KURALLARI:',
        '- YALNIZCA dökümde açıkça yer alan konular, kararlar, sayılar, hedefler, tarihler ve görevleri yaz.',
        '- Dökümde GEÇMEYEN hiçbir isim, sayı, hedef, görev veya tarih uydurma. İlgili bölümde bilgi yoksa boş dizi döndür.',
        '- Bölümler arası tekrar eden kesik/çakışan cümleler varsa tekil ve doğru hâliyle birleştir.',
        '',
        'BÖLÜM KURALLARI:',
        '- executive_summary: Toplantıda gerçekten ne konuşulduğu ve hangi sonuca varıldığına dair net, somut Türkçe özet.',
        '- topic_summaries: Toplantıda geçen HER farklı gündem konusunu kronolojik sırayla ayrı bir başlık altına böl. Her konu için summary ve o konuda geçen gerçek ayrıntıları/fikirleri/soruları içeren key_points maddelerini yaz. Konuları tek başlıkta eritme.',
        '- key_decisions: Alınan veya üzerinde anlaşılan tüm somut kararları madde madde yaz.',
        '- numeric_targets: Metinde geçen tüm sayısal hedefleri, adetleri, yüzdeleri, tutarları veya ölçülebilir kotaları bağlamıyla birlikte ayrı ayrı ekle.',
        '- goals: Toplantıda dile getirilen büyük-küçük tüm hedefleri, amaçları ve beklentileri ekle.',
        '- todos: Metinde geçen tüm yapılacak işleri, hazırlık ve takip adımlarını öncelik sırasıyla ekle.',
        '- assigned_tasks: Bir kişinin kendisinin üstlendiği veya başka birine verilen tüm görevleri sorumlu kişi adıyla birlikte ekle.',
        '- deadlines_and_followups: Metinde geçen tüm tarih, gün, hafta, ay veya sonraki kontrol/toplantı ifadelerini ekle.',
        '- open_questions: Kararsız kalan, cevap bekleyen veya sonraki toplantıya bırakılan gerçek konuları yaz.',
      ].join('\n');

      let parsedRaw: Record<string, unknown> | null = null;
      let lastErr: unknown = null;
      const models = ['gemini-helium', 'gemini-3.5-flash-lite'];
      for (const model of models) {
        try {
          const interaction = await textAi.interactions.create({
            model,
            input: prompt,
            system_instruction: systemInstruction,
            generation_config: model === 'gemini-helium' ? { thinking_level: 'low' } : undefined,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: MEETING_REPORT_SCHEMA,
            },
            store: false,
          });
          const jsonStr = extractInteractionText(interaction as { output_text?: string; steps?: unknown[] });
          const parsed = parseJsonObjectSafe(jsonStr);
          if (parsed) {
            parsedRaw = parsed;
            lastErr = null;
            break;
          }
          lastErr = new Error('Geçersiz JSON yanıtı alındı.');
        } catch (err) {
          lastErr = err;
          console.warn(
            `generate-meeting-report (${model}) failed:`,
            err instanceof Error ? err.message.slice(0, 200) : err
          );
        }
      }

      if (!parsedRaw) {
        const msg = lastErr instanceof Error ? lastErr.message : 'Toplantı raporu oluşturulamadı.';
        console.error('generate-meeting-report failed:', msg);
        res.status(isRateLimitOrQuotaError(lastErr) ? 429 : 502).json({
          error: isRateLimitOrQuotaError(lastErr)
            ? 'Yapay zeka kotası geçici olarak doldu. Lütfen biraz sonra tekrar deneyin.'
            : `Yapay zeka rapor hatası: ${msg.slice(0, 220)}`,
        });
        return;
      }

      const report = normalizeAiReport(parsedRaw);
      res.json({ report });
    } catch (err) {
      console.error('generate-meeting-report error:', err);
      res.status(500).json({ error: 'Toplantı raporu oluşturulurken beklenmeyen hata oluştu.' });
    }
  });

  // 2c-edit) AI-assisted report editing / enrichment ("Yapay Zeka ile Düzenle")
  app.post('/api/high-council/revise-meeting-report', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const { meeting, current_report, transcript_text, instruction } = req.body as {
        meeting?: MeetingPdfPayload;
        current_report?: Record<string, unknown>;
        transcript_text?: string;
        instruction?: string;
      };
      const cleanInstruction = String(instruction || '').trim();
      if (!current_report || typeof current_report !== 'object') {
        res.status(400).json({ error: 'Düzenlenecek mevcut rapor bulunamadı.' });
        return;
      }
      if (cleanInstruction.length < 3) {
        res.status(400).json({ error: 'Lütfen yapay zekaya nasıl düzenleme yapılacağını yazın.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Yapay zeka anahtarı tanımlanmamış.' });
        return;
      }

      const normalizedCurrent = normalizeAiReport(current_report);
      const { formatted_summary_text: _omit, ...editableCurrent } = normalizedCurrent;
      const participants = Array.isArray(meeting?.participant_names)
        ? meeting!.participant_names!.filter(Boolean).join(', ')
        : '';

      const prompt = [
        `Toplantı Başlığı: ${meeting?.title || 'Yüksek Konsey Toplantısı'}`,
        ...(participants ? [`Katılımcılar: ${participants}`] : []),
        '',
        'KULLANICININ DÜZENLEME TALİMATI:',
        cleanInstruction.slice(0, 3000),
        '',
        'MEVCUT RAPOR (JSON):',
        JSON.stringify(editableCurrent, null, 2).slice(0, 80000),
        ...(transcript_text && transcript_text.trim()
          ? ['', 'REFERANS KONUŞMA DÖKÜMÜ:', transcript_text.trim().slice(0, 220000)]
          : []),
      ].join('\n');

      const systemInstruction = [
        'Sen THE WITCHES COMMUNITY PORTAL Yüksek Konsey resmi toplantı raportörü ve editörüsün.',
        'Kullanıcının verdiği düzenleme talimatını eksiksiz uygula ve güncel raporun TAMAMINI aynı JSON şemasıyla döndür.',
        '- Talimatla ilgisi olmayan mevcut doğru maddeleri SİLME, koru.',
        '- Kullanıcı eksik bir hedef, sayısal kota, görev, kişi veya tarih eklenmesini/düzeltilmesini isterse konuşma dökümünü tekrar tara ve/veya kullanıcının belirttiği bilgiyi doğru bölüme (numeric_targets, goals, todos, assigned_tasks, topic_summaries, deadlines_and_followups, key_decisions, open_questions) eksiksiz işle.',
        '- Tüm çıktı resmi, açık ve düzenli Türkçe olsun.',
      ].join('\n');

      let parsedRaw: Record<string, unknown> | null = null;
      let lastErr: unknown = null;
      const models = ['gemini-helium', 'gemini-3.5-flash-lite'];
      for (const model of models) {
        try {
          const interaction = await textAi.interactions.create({
            model,
            input: prompt,
            system_instruction: systemInstruction,
            generation_config: model === 'gemini-helium' ? { thinking_level: 'low' } : undefined,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: MEETING_REPORT_SCHEMA,
            },
            store: false,
          });
          const jsonStr = extractInteractionText(interaction as { output_text?: string; steps?: unknown[] });
          const parsed = parseJsonObjectSafe(jsonStr);
          if (parsed) {
            parsedRaw = parsed;
            lastErr = null;
            break;
          }
          lastErr = new Error('Geçersiz JSON yanıtı alındı.');
        } catch (err) {
          lastErr = err;
          console.warn(
            `revise-meeting-report (${model}) failed:`,
            err instanceof Error ? err.message.slice(0, 200) : err
          );
        }
      }

      if (!parsedRaw) {
        const msg = lastErr instanceof Error ? lastErr.message : 'Rapor düzenlenemedi.';
        res.status(isRateLimitOrQuotaError(lastErr) ? 429 : 502).json({
          error: isRateLimitOrQuotaError(lastErr)
            ? 'Yapay zeka kotası geçici olarak doldu. Lütfen biraz sonra tekrar deneyin.'
            : `Yapay zeka düzenleme hatası: ${msg.slice(0, 220)}`,
        });
        return;
      }

      const report = normalizeAiReport(parsedRaw);
      res.json({ report });
    } catch (err) {
      console.error('revise-meeting-report error:', err);
      res.status(500).json({ error: 'Rapor düzenlenirken beklenmeyen hata oluştu.' });
    }
  });

  // 2c-audio-edit) Multimodal transcript + report editing ("Ses Kaydını Dinleyip Metni & Raporu Düzenle")
  app.post('/api/high-council/revise-transcript-with-audio', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const {
        meeting,
        transcript_text,
        instruction,
        audio_clips,
        current_report,
        update_report,
      } = req.body as {
        meeting?: MeetingPdfPayload;
        transcript_text?: string;
        instruction?: string;
        audio_clips?: Array<{ audio_b64?: string; mime_type?: string; label?: string }>;
        current_report?: Record<string, unknown>;
        update_report?: boolean;
      };

      const cleanInstruction = String(instruction || '').trim();
      const cleanTranscript = String(transcript_text || '').trim();
      const safeClips: Array<{ audio_b64: string; mime_type: string; label: string }> = [];
      let totalB64Len = 0;

      if (Array.isArray(audio_clips)) {
        for (const clip of audio_clips.slice(0, 24)) {
          const b64 = typeof clip?.audio_b64 === 'string' ? clip.audio_b64.trim() : '';
          if (b64.length < 300) continue;
          if (totalB64Len + b64.length > 36_000_000) break;
          totalB64Len += b64.length;
          const cleanMime = String(clip?.mime_type || 'audio/wav').split(';')[0].trim() || 'audio/wav';
          safeClips.push({
            audio_b64: b64,
            mime_type: cleanMime,
            label: String(clip?.label || `Kayıt Bölümü ${safeClips.length + 1}`).slice(0, 120),
          });
        }
      }

      if (cleanInstruction.length < 2) {
        res.status(400).json({ error: 'Lütfen yapay zekaya neyin düzenleneceğini yazın veya söyleyin.' });
        return;
      }
      if (!cleanTranscript && safeClips.length === 0) {
        res.status(400).json({ error: 'Düzenleme için metin dökümü veya ses kaydı bulunamadı.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Yapay zeka anahtarı tanımlanmamış.' });
        return;
      }

      const participants = Array.isArray(meeting?.participant_names)
        ? meeting!.participant_names!.filter(Boolean).slice(0, 30).join(', ')
        : '';

      const systemInstruction = [
        'Sen THE WITCHES COMMUNITY PORTAL Yüksek Konsey toplantı ses kaydı ve döküm editörüsün.',
        safeClips.length > 0
          ? 'Sana toplantının GERÇEK SES KAYDI ve mevcut konuşma metni birlikte verildi. Ses kaydını dikkatle dinle, mevcut metinle karşılaştır ve kullanıcının talimatını eksiksiz uygula.'
          : 'Sana mevcut toplantı konuşma metni verildi. Kullanıcının talimatını eksiksiz uygula.',
        '',
        'KURALLAR:',
        '- Kullanıcının talimatı dışındaki doğru cümleleri ASLA silme veya özetleme; tam konuşma dökümünü koru.',
        '- Ses kaydında duyulan yanlış yazılmış kelimeleri, sayıları, tarihleri, kişi/birim adlarını ve eksik cümleleri düzelt/ekle.',
        '- Konuşmacı değiştiğinde satır başına "Ad Soyad: ..." formatını koru; isim ayırt edilemiyorsa "Konuşmacı 1:", "Konuşmacı 2:" kullan. Seste geçmeyen veya listede olmayan isim uydurma.',
        '- Sesten veya metinden doğrulanamayan hiçbir bilgi uydurma (yalnızca kullanıcının açıkça eklemeni istediği notları ekle).',
        '',
        'YANIT FORMATI (Bu iki etiketi AYNEN kullan, başka giriş/kapanış yazma):',
        '<<<DEGISIKLIK_NOTU>>>',
        'Kısa, anlaşılır Türkçe açıklama (ses kaydında ne duyuldu / ne düzeltildi, 1-4 cümle).',
        '<<<GUNCEL_METIN>>>',
        'Güncellenmiş eksiksiz, konuşmacı isimli tam konuşma metni.',
      ].join('\n');

      const textPrompt = [
        `Toplantı Başlığı: ${meeting?.title || 'Yüksek Konsey Toplantısı'}`,
        ...(participants ? [`Katılımcı İsimleri: ${participants}`] : []),
        ...(safeClips.length > 0 ? [`Eklenen Ses Kaydı Bölümü Sayısı: ${safeClips.length}`] : []),
        '',
        'KULLANICININ TALİMATI:',
        cleanInstruction.slice(0, 3500),
        '',
        'MEVCUT KONUŞMA METNİ:',
        cleanTranscript ? cleanTranscript.slice(0, 220000) : '(Henüz döküm yok; doğrudan ses kaydından birebir yazıya dök.)',
      ].join('\n');

      let rawReply = '';
      if (safeClips.length > 0) {
        const multimodalInput: Array<Record<string, unknown>> = [];
        for (const clip of safeClips) {
          multimodalInput.push({ type: 'text', text: `[Ses Kaydı: ${clip.label}]` });
          multimodalInput.push({
            type: 'audio',
            data: clip.audio_b64,
            mime_type: clip.mime_type,
          });
        }
        multimodalInput.push({ type: 'text', text: textPrompt });

        let lastAudioErr: unknown = null;
        for (const model of ['gemini-3.5-flash-lite', 'gemini-helium']) {
          try {
            const interaction = await textAi.interactions.create({
              model,
              input: multimodalInput as never,
              system_instruction: systemInstruction,
              generation_config: model === 'gemini-helium' ? { thinking_level: 'low' } : undefined,
              store: false,
            });
            const reply = extractInteractionText(interaction as { output_text?: string; steps?: unknown[] });
            if (reply.trim() && !isNoiseTranscript(reply)) {
              rawReply = reply;
              lastAudioErr = null;
              break;
            }
            console.warn(`revise-transcript-with-audio (${model}) returned empty; trying next model.`);
          } catch (err) {
            lastAudioErr = err;
            console.warn(
              `revise-transcript-with-audio (${model}) failed:`,
              err instanceof Error ? err.message.slice(0, 200) : err
            );
          }
        }
        if (!rawReply.trim()) {
          const msg = lastAudioErr instanceof Error ? lastAudioErr.message : 'Ses kaydı dinlenirken hata oluştu.';
          res.status(isRateLimitOrQuotaError(lastAudioErr) ? 429 : 502).json({
            error: isRateLimitOrQuotaError(lastAudioErr)
              ? 'Yapay zeka kotası geçici olarak doldu. Lütfen biraz sonra tekrar deneyin.'
              : `Ses kaydı analiz hatası: ${msg.slice(0, 220)}`,
          });
          return;
        }
      } else {
        let lastErr: unknown = null;
        for (const model of ['gemini-helium', 'gemini-3.5-flash-lite']) {
          try {
            const interaction = await textAi.interactions.create({
              model,
              input: textPrompt,
              system_instruction: systemInstruction,
              generation_config: model === 'gemini-helium' ? { thinking_level: 'low' } : undefined,
              store: false,
            });
            rawReply = extractInteractionText(interaction as { output_text?: string; steps?: unknown[] });
            if (rawReply.trim()) {
              lastErr = null;
              break;
            }
          } catch (err) {
            lastErr = err;
            console.warn(
              `revise-transcript-with-audio (text-only ${model}) failed:`,
              err instanceof Error ? err.message.slice(0, 200) : err
            );
          }
        }
        if (!rawReply.trim()) {
          const msg = lastErr instanceof Error ? lastErr.message : 'Metin düzenlenemedi.';
          res.status(isRateLimitOrQuotaError(lastErr) ? 429 : 502).json({
            error: isRateLimitOrQuotaError(lastErr)
              ? 'Yapay zeka kotası geçici olarak doldu. Lütfen biraz sonra tekrar deneyin.'
              : `Metin düzenleme hatası: ${msg.slice(0, 220)}`,
          });
          return;
        }
      }

      // Parse structured markers cleanly
      const noteMarker = '<<<DEGISIKLIK_NOTU>>>';
      const textMarker = '<<<GUNCEL_METIN>>>';
      let aiNote = '';
      let updatedTranscript = '';

      const textIdx = rawReply.indexOf(textMarker);
      const noteIdx = rawReply.indexOf(noteMarker);
      if (textIdx >= 0) {
        if (noteIdx >= 0 && noteIdx < textIdx) {
          aiNote = rawReply.slice(noteIdx + noteMarker.length, textIdx).trim();
        }
        updatedTranscript = rawReply.slice(textIdx + textMarker.length).trim();
      } else if (noteIdx >= 0) {
        aiNote = rawReply.slice(noteIdx + noteMarker.length).trim();
        updatedTranscript = cleanTranscript;
      } else {
        updatedTranscript = rawReply.trim();
        aiNote =
          safeClips.length > 0
            ? 'Ses kaydı ve mevcut metin incelenerek talimatınız uygulandı.'
            : 'Mevcut metin talimatınız doğrultusunda güncellendi.';
      }

      if (!updatedTranscript) {
        updatedTranscript = cleanTranscript;
      }
      if (!aiNote) {
        aiNote =
          safeClips.length > 0
            ? `${safeClips.length} ses kaydı bölümü dinlenerek metin güncellendi.`
            : 'Metin talimatınız doğrultusunda güncellendi.';
      }

      // Optional Step B: sync structured 9-section report with the newly revised transcript
      let updatedReport: AiMeetingReport | undefined;
      if (update_report && current_report && typeof current_report === 'object' && updatedTranscript.length >= 15) {
        const normalizedCurrent = normalizeAiReport(current_report);
        const { formatted_summary_text: _omit, ...editableCurrent } = normalizedCurrent;
        const reportPrompt = [
          `Toplantı Başlığı: ${meeting?.title || 'Yüksek Konsey Toplantısı'}`,
          ...(participants ? [`Katılımcılar: ${participants}`] : []),
          '',
          'KULLANICININ DÜZENLEME TALİMATI:',
          cleanInstruction.slice(0, 3000),
          '',
          'SES KAYDI İNCELEME NOTU:',
          aiNote.slice(0, 2000),
          '',
          'GÜNCELLENEN KONUŞMA METNİ:',
          updatedTranscript.slice(0, 220000),
          '',
          'MEVCUT RAPOR (JSON):',
          JSON.stringify(editableCurrent, null, 2).slice(0, 80000),
        ].join('\n');

        const reportSys = [
          'Sen THE WITCHES COMMUNITY PORTAL Yüksek Konsey resmi toplantı raportörüsün.',
          'Güncellenen konuşma metnini ve kullanıcının talimatını dikkate alarak toplantı raporunu aynı JSON şemasıyla güncelle.',
          '- Yalnızca metinde ve/veya kullanıcının talimatında gerçekten geçen hedefleri, sayısal değerleri, görevleri, kararları ve tarihleri yaz; hiçbir şeyi uydurma.',
          '- Talimatla ilgisi olmayan doğru mevcut maddeleri silme.',
          '- Tüm çıktı resmi, açık ve düzenli Türkçe olsun.',
        ].join('\n');

        for (const model of ['gemini-helium', 'gemini-3.5-flash-lite']) {
          try {
            const interaction = await textAi.interactions.create({
              model,
              input: reportPrompt,
              system_instruction: reportSys,
              generation_config: model === 'gemini-helium' ? { thinking_level: 'low' } : undefined,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: MEETING_REPORT_SCHEMA,
              },
              store: false,
            });
            const jsonStr = extractInteractionText(interaction as { output_text?: string; steps?: unknown[] });
            const parsed = parseJsonObjectSafe(jsonStr);
            if (parsed) {
              updatedReport = normalizeAiReport(parsed);
              break;
            }
          } catch (err) {
            console.warn(
              `revise-transcript-with-audio (report sync ${model}) failed:`,
              err instanceof Error ? err.message.slice(0, 200) : err
            );
          }
        }
      }

      res.json({
        updated_transcript: updatedTranscript,
        ai_note: aiNote,
        listened_audio_count: safeClips.length,
        ...(updatedReport ? { updated_report: updatedReport } : {}),
      });
    } catch (err) {
      console.error('revise-transcript-with-audio error:', err);
      res.status(500).json({ error: 'Ses kaydı ve metin düzenlenirken beklenmeyen hata oluştu.' });
    }
  });

  // 2d) Export structured AI High Council Meeting Report as institutional A4 PDF
  app.post('/api/export/high-council-report-pdf', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const { meeting, report, transcript_text, include_transcript } = req.body as {
        meeting?: MeetingPdfPayload;
        report?: Record<string, unknown>;
        transcript_text?: string;
        include_transcript?: boolean;
      };
      if (!meeting || !report || typeof report !== 'object') {
        res.status(400).json({ error: 'Rapor veya toplantı verisi eksik.' });
        return;
      }
      const normalized = normalizeAiReport(report);
      const pdfBuffer = await buildHighCouncilAiReportPdfBuffer({
        meeting,
        report: normalized,
        transcript_text: typeof transcript_text === 'string' ? transcript_text : '',
        include_transcript: include_transcript !== false,
      });
      const filename = `${safeSlug(meeting.title || 'Yuksek_Konsey_Toplanti')}_AI_Rapor.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
      res.send(pdfBuffer);
    } catch (err) {
      console.error('High council AI report PDF error:', err);
      res.status(500).json({ error: 'Yapay zeka toplantı raporu PDF dosyası oluşturulamadı.' });
    }
  });

  // 3) Real-Time WebSocket Presence & WebRTC Group Voice Call Signaling Hub
  const wss = new WebSocketServer({ noServer: true });
  const peers = new Map<string, RoomPeer>();
  let activeMeetingId: string | null = null;
  let activeMeetingTitle: string | null = null;
  let connCounter = 0;

  const safeSend = (ws: WebSocket, payload: Record<string, unknown>) => {
    if (ws.readyState !== 1) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore closed socket
    }
  };

  const broadcast = (payload: Record<string, unknown>, excludeConnId?: string) => {
    for (const [cid, peer] of peers.entries()) {
      if (excludeConnId && cid === excludeConnId) continue;
      safeSend(peer.ws, payload);
    }
  };

  const buildPresencePayload = () => {
    const onlineMap = new Map<string, { uid: string; full_name: string; role_title: string; inCall: boolean }>();
    for (const p of peers.values()) {
      const prev = onlineMap.get(p.uid);
      onlineMap.set(p.uid, {
        uid: p.uid,
        full_name: p.full_name,
        role_title: p.role_title,
        inCall: Boolean(prev?.inCall || p.inCall),
      });
    }
    const callParticipants = Array.from(peers.values())
      .filter((p) => p.inCall)
      .map((p) => ({
        connId: p.connId,
        uid: p.uid,
        full_name: p.full_name,
        role_title: p.role_title,
        muted: p.muted,
        speaking: p.speaking,
      }));
    return {
      type: 'room_state',
      online: Array.from(onlineMap.values()),
      activeMeetingId,
      activeMeetingTitle,
      callParticipants,
    };
  };

  const broadcastRoomState = () => {
    broadcast(buildPresencePayload());
  };

  // Keepalive heartbeat to prune dead sockets quickly
  const heartbeatMap = new WeakMap<WebSocket, boolean>();
  const heartbeatInterval = setInterval(() => {
    for (const [cid, peer] of peers.entries()) {
      const isAlive = heartbeatMap.get(peer.ws);
      if (isAlive === false) {
        try {
          peer.ws.terminate();
        } catch {
          // ignore
        }
        peers.delete(cid);
        if (peer.inCall) {
          broadcast({ type: 'peer_left', connId: cid, uid: peer.uid, meetingId: peer.meetingId });
        }
        broadcastRoomState();
        continue;
      }
      heartbeatMap.set(peer.ws, false);
      try {
        peer.ws.ping();
      } catch {
        // ignore
      }
    }
  }, 20000);
  wss.on('close', () => clearInterval(heartbeatInterval));

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const host = request.headers.host || 'localhost';
      const parsed = new URL(request.url || '/', `http://${host}`);
      if (parsed.pathname !== '/api/high-council/ws') {
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    let peer: RoomPeer | null = null;
    heartbeatMap.set(ws, true);
    ws.on('pong', () => {
      heartbeatMap.set(ws, true);
    });

    const authTimer = setTimeout(() => {
      if (!peer) {
        safeSend(ws, { type: 'error', message: 'Oturum doğrulaması zaman aşımına uğradı.' });
        ws.close();
      }
    }, 10000);

    ws.on('message', async (raw) => {
      heartbeatMap.set(ws, true);
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (!peer) {
        if (msg.type !== 'auth' || typeof msg.token !== 'string') {
          safeSend(ws, { type: 'error', message: 'Önce kimlik doğrulaması gerekli.' });
          ws.close();
          return;
        }
        try {
          const decoded = await getAuth(adminApp).verifyIdToken(msg.token);
          clearTimeout(authTimer);
          const connId = `hcp_${Date.now()}_${++connCounter}`;
          peer = {
            connId,
            uid: decoded.uid,
            full_name: String(msg.full_name || decoded.name || decoded.email || 'Konsey Üyesi').slice(0, 150),
            role_title: String(msg.role_title || '').slice(0, 150),
            ws,
            inCall: false,
            muted: false,
            speaking: false,
            meetingId: null,
          };
          peers.set(connId, peer);
          safeSend(ws, { type: 'authed', connId });
          broadcastRoomState();
        } catch {
          clearTimeout(authTimer);
          safeSend(ws, { type: 'error', message: 'Geçersiz oturum belirteci.' });
          ws.close();
        }
        return;
      }

      const type = String(msg.type || '');

      if (type === 'join_call') {
        const meetingId = String(msg.meetingId || activeMeetingId || '').trim().slice(0, 128);
        const title = String(msg.title || activeMeetingTitle || 'Yüksek Konsey Toplantısı').trim().slice(0, 200);
        if (!meetingId) return;

        // Clean up any stale in-call socket belonging to this exact UID (e.g. reconnect / mobile background)
        for (const [oldCid, existing] of peers.entries()) {
          if (oldCid !== peer.connId && existing.uid === peer.uid && existing.inCall) {
            existing.inCall = false;
            existing.speaking = false;
            const prevMeetingId = existing.meetingId;
            existing.meetingId = null;
            broadcast({ type: 'peer_left', connId: oldCid, uid: existing.uid, meetingId: prevMeetingId }, oldCid);
          }
        }

        activeMeetingId = meetingId;
        activeMeetingTitle = title;
        const existingPeers = Array.from(peers.values())
          .filter((p) => p.inCall && p.connId !== peer!.connId && p.meetingId === meetingId)
          .map((p) => ({
            connId: p.connId,
            uid: p.uid,
            full_name: p.full_name,
            role_title: p.role_title,
          }));
        peer.inCall = true;
        peer.muted = Boolean(msg.muted);
        peer.speaking = false;
        peer.meetingId = meetingId;
        safeSend(ws, {
          type: 'call_joined',
          meetingId,
          title,
          peers: existingPeers,
        });
        broadcast(
          {
            type: 'peer_joined',
            meetingId,
            peer: {
              connId: peer.connId,
              uid: peer.uid,
              full_name: peer.full_name,
              role_title: peer.role_title,
              muted: peer.muted,
              speaking: false,
            },
          },
          peer.connId
        );
        broadcastRoomState();
        return;
      }

      if (type === 'leave_call') {
        if (peer.inCall) {
          peer.inCall = false;
          peer.speaking = false;
          const oldMeetingId = peer.meetingId;
          peer.meetingId = null;
          broadcast({ type: 'peer_left', connId: peer.connId, uid: peer.uid, meetingId: oldMeetingId }, peer.connId);
          if (!Array.from(peers.values()).some((p) => p.inCall)) {
            if (msg.endMeeting) {
              activeMeetingId = null;
              activeMeetingTitle = null;
              broadcast({ type: 'meeting_ended', meetingId: oldMeetingId });
            }
          }
          broadcastRoomState();
        }
        return;
      }

      if (type === 'end_meeting') {
        const endedId = String(msg.meetingId || activeMeetingId || '');
        for (const p of peers.values()) {
          if (p.inCall && (!endedId || p.meetingId === endedId)) {
            p.inCall = false;
            p.speaking = false;
            p.meetingId = null;
          }
        }
        activeMeetingId = null;
        activeMeetingTitle = null;
        broadcast({ type: 'meeting_ended', meetingId: endedId });
        broadcastRoomState();
        return;
      }

      if (type === 'rtc_offer' || type === 'rtc_answer' || type === 'rtc_ice') {
        const targetConnId = String(msg.targetConnId || '');
        const target = peers.get(targetConnId);
        if (!target) return;
        safeSend(target.ws, {
          type,
          fromConnId: peer.connId,
          fromUid: peer.uid,
          fromName: peer.full_name,
          fromTitle: peer.role_title,
          sdp: msg.sdp,
          candidate: msg.candidate,
        });
        return;
      }

      // Live WebSocket PCM audio relay fallback (guarantees voice delivery across strict NATs / mobile 4G/5G / firewalls)
      if (type === 'audio_pcm') {
        if (!peer.inCall || peer.muted || !peer.meetingId) return;
        const pcm = msg.pcm;
        if (typeof pcm !== 'string' || pcm.length < 16 || pcm.length > 32768) return;
        const sr = Math.min(48000, Math.max(8000, Number(msg.sr) || 16000));
        const targets = Array.isArray(msg.targets) ? new Set(msg.targets.map(String)) : null;
        const relayPayload = {
          type: 'audio_pcm',
          fromConnId: peer.connId,
          fromUid: peer.uid,
          fromName: peer.full_name,
          meetingId: peer.meetingId,
          sr,
          pcm,
        };
        if (targets && targets.size > 0) {
          for (const targetId of targets) {
            if (targetId === peer.connId) continue;
            const target = peers.get(targetId);
            if (target && target.inCall && target.meetingId === peer.meetingId) {
              safeSend(target.ws, relayPayload);
            }
          }
        } else {
          for (const [cid, other] of peers.entries()) {
            if (cid === peer.connId) continue;
            if (other.inCall && other.meetingId === peer.meetingId) {
              safeSend(other.ws, relayPayload);
            }
          }
        }
        return;
      }

      if (type === 'mute_state') {
        peer.muted = Boolean(msg.muted);
        if (peer.muted) peer.speaking = false;
        broadcastRoomState();
        return;
      }

      if (type === 'speaking') {
        const nextSpeaking = Boolean(msg.speaking) && !peer.muted && peer.inCall;
        if (peer.speaking !== nextSpeaking) {
          peer.speaking = nextSpeaking;
          broadcastRoomState();
        }
        return;
      }

      if (type === 'transcript_live') {
        broadcast(
          {
            type: 'transcript_live',
            entry: msg.entry,
          },
          peer.connId
        );
        return;
      }

      if (type === 'ping') {
        safeSend(ws, { type: 'pong' });
      }
    });

    const handleDisconnect = () => {
      clearTimeout(authTimer);
      if (!peer) return;
      const wasInCall = peer.inCall;
      const oldConnId = peer.connId;
      const oldUid = peer.uid;
      const oldMeetingId = peer.meetingId;
      peers.delete(oldConnId);
      if (wasInCall) {
        broadcast({ type: 'peer_left', connId: oldConnId, uid: oldUid, meetingId: oldMeetingId });
      }
      broadcastRoomState();
    };

    ws.on('close', handleDisconnect);
    ws.on('error', handleDisconnect);
  });
}
