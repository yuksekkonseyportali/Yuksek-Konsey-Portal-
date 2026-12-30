import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import type { Express, NextFunction, Request, Response } from 'express';
import type { App as AdminApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import type http from 'http';
import PDFDocument from 'pdfkit';
import { WebSocketServer, type WebSocket } from 'ws';

const GEMINI_HEADERS = { 'User-Agent': 'aistudio-build' };

// Default Interactions API client (gemini-helium)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: GEMINI_HEADERS },
});

// Dedicated v1beta client for transcription & TTS (gemini-3.5-transcribe, gemini-3.8-flash-lite-tts)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: GEMINI_HEADERS },
});
let assistantTranscribeDisabledUntil = 0;

// Dedicated v1beta client for Live API (gemini-4-live)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: GEMINI_HEADERS },
});

const ALLOWED_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);

interface VerifiedRequest extends Request {
  uid?: string;
  email?: string;
}

interface GeneratedFilePayload {
  name: string;
  mime_type: string;
  data_b64: string;
}

interface ToolActionSummary {
  name: string;
  summary: string;
  ok: boolean;
}

interface PendingClientAction {
  call_id: string;
  name: string;
  arguments: Record<string, unknown>;
}

interface PdfSectionInput {
  heading?: string;
  body?: string;
  bullets?: string[];
  table?: {
    headers?: string[];
    rows?: string[][];
  };
}

interface VisualCardItemInput {
  label?: string;
  value?: string;
  metric?: number;
}

// =========================================================================
// HELPERS: FONTS, ESCAPING, ERROR MAPPING, GENERATORS
// =========================================================================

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

function safeFileSlug(raw: string, fallback = 'belge'): string {
  const cleaned = String(raw || fallback)
    .replace(/[^a-zA-Z0-9ğüşıöçĞÜŞİÖÇ_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

function escapeXml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapSvgText(text: string, maxChars: number, maxLines: number): string[] {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word.slice(0, maxChars);
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

// Circuit-breaker cooldowns so quota-limited built-in tools never break normal chat
let googleSearchDisabledUntil = 0;
let urlContextDisabledUntil = 0;
const SEARCH_COOLDOWN_MS = 10 * 60 * 1000;
const URL_CONTEXT_COOLDOWN_MS = 5 * 60 * 1000;

function extractErrorText(err: unknown): string {
  if (err instanceof Error) return err.message || '';
  return String(err || '');
}

function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const s = (err as { status?: unknown; code?: unknown }).status ?? (err as { code?: unknown }).code;
  return typeof s === 'number' ? s : undefined;
}

function isAuthOrMissingKeyError(err: unknown): boolean {
  if (!process.env.GEMINI_API_KEY) return true;
  const lower = extractErrorText(err).toLowerCase();
  const status = getErrorStatus(err);
  return (
    status === 401 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('unauthenticated')
  );
}

function isQuotaOrToolError(err: unknown): boolean {
  const lower = extractErrorText(err).toLowerCase();
  const status = getErrorStatus(err);
  return (
    status === 429 ||
    status === 400 ||
    status === 403 ||
    status === 404 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('429') ||
    lower.includes('not supported') ||
    lower.includes('unsupported')
  );
}

function isTransientError(err: unknown): boolean {
  const lower = extractErrorText(err).toLowerCase();
  const status = getErrorStatus(err);
  return (
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldTryGoogleSearch(userMessage: string): boolean {
  const text = String(userMessage || '').toLowerCase();
  if (!text) return false;
  return /(internet|web|google|araştır|arastir|güncel|guncel|haber|trend|tiktok|instagram|youtube|sosyal medya|rakip|fiyat|hava durumu|döviz|doviz|kur|bugün dünyada|son dakika|https?:\/\/)/i.test(
    text
  );
}

function extractOutputText(interaction: { output_text?: string; steps?: unknown[] }): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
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

function mapGeminiError(err: unknown): { status: number; message: string } {
  const raw = extractErrorText(err) || 'Bilinmeyen hata';
  const lower = raw.toLowerCase();
  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 503,
      message:
        'Asistan servis anahtarı henüz tanımlanmamış. Lütfen Settings > Secrets panelinden GEMINI_API_KEY ayarını kontrol edin.',
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message:
        'Asistan servis erişimi reddedildi. Lütfen Settings > Secrets panelindeki API anahtarını kontrol edin.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message:
        'Asistan servisi şu anda yoğunluk/kota sınırına ulaştı. Birkaç saniye sonra tekrar deneyin.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message: 'Asistan modeli şu anda bulunamadı. Lütfen birkaç dakika sonra tekrar deneyin.',
    };
  }
  return {
    status: 500,
    message: `Asistan isteği işlenirken bir hata oluştu: ${raw.slice(0, 260)}`,
  };
}

function buildCustomPdfBuffer(spec: {
  title: string;
  subtitle?: string;
  footer_note?: string;
  sections?: PdfSectionInput[];
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 46, bottom: 48, left: 46, right: 46 },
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

    const left = 46;
    const width = doc.page.width - left * 2;
    const bottom = doc.page.height - 56;

    const ensureSpace = (needed: number) => {
      if (doc.y + needed > bottom) {
        doc.addPage();
        doc.y = 46;
      }
    };

    // Institutional Header Banner
    const topY = doc.y;
    doc.roundedRect(left, topY, width, 78, 8).fill('#46034D');
    doc
      .font(useSerif)
      .fontSize(11)
      .fillColor('#D1D5DB')
      .text('THE WITCHES COMMUNITY PORTAL', left + 18, topY + 14, { width: width - 36 });
    doc
      .font(useBold)
      .fontSize(16)
      .fillColor('#FFFFFF')
      .text(String(spec.title || 'Kurumsal Belge').slice(0, 120), left + 18, topY + 32, {
        width: width - 36,
        lineBreak: true,
      });
    doc
      .font(useRegular)
      .fontSize(8.5)
      .fillColor('#E5E7EB')
      .text(
        `${spec.subtitle ? `${spec.subtitle}  ·  ` : ''}Oluşturulma: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
        left + 18,
        topY + 56,
        { width: width - 36 }
      );
    doc.y = topY + 94;

    const sections = Array.isArray(spec.sections) ? spec.sections : [];
    for (const sec of sections) {
      if (!sec || typeof sec !== 'object') continue;
      if (sec.heading) {
        ensureSpace(34);
        const hy = doc.y;
        doc.rect(left, hy, 4, 15).fill('#680571');
        doc
          .font(useBold)
          .fontSize(11.5)
          .fillColor('#46034D')
          .text(String(sec.heading), left + 12, hy + 1, { width: width - 12 });
        doc.y = hy + 22;
      }

      if (sec.body) {
        const bodyText = String(sec.body);
        ensureSpace(24);
        doc
          .font(useRegular)
          .fontSize(9.8)
          .fillColor('#18181B')
          .text(bodyText, left, doc.y, { width, lineGap: 3.5 });
        doc.moveDown(0.5);
      }

      if (Array.isArray(sec.bullets) && sec.bullets.length > 0) {
        for (const b of sec.bullets.slice(0, 60)) {
          const line = String(b || '').trim();
          if (!line) continue;
          ensureSpace(18);
          doc
            .font(useRegular)
            .fontSize(9.5)
            .fillColor('#1F2937')
            .text(`•  ${line}`, left + 10, doc.y, { width: width - 10, lineGap: 2.5 });
        }
        doc.moveDown(0.5);
      }

      if (sec.table && Array.isArray(sec.table.headers) && sec.table.headers.length > 0) {
        const headers = sec.table.headers.slice(0, 6).map((h) => String(h ?? ''));
        const rows = Array.isArray(sec.table.rows) ? sec.table.rows.slice(0, 80) : [];
        const colW = width / headers.length;

        ensureSpace(28);
        const headerY = doc.y;
        doc.rect(left, headerY, width, 22).fill('#0E0C12');
        headers.forEach((h, idx) => {
          doc
            .font(useBold)
            .fontSize(8.2)
            .fillColor('#FFFFFF')
            .text(h, left + idx * colW + 6, headerY + 6, {
              width: colW - 12,
              lineBreak: false,
              ellipsis: true,
            });
        });
        doc.y = headerY + 22;

        rows.forEach((row, rIdx) => {
          const cells = Array.isArray(row) ? row : [];
          let rowH = 20;
          headers.forEach((_h, idx) => {
            const val = String(cells[idx] ?? '-');
            doc.font(useRegular).fontSize(8.3);
            const h = doc.heightOfString(val, { width: colW - 12 });
            rowH = Math.max(rowH, h + 10);
          });
          ensureSpace(rowH + 4);
          const ry = doc.y;
          doc
            .rect(left, ry, width, rowH)
            .fillAndStroke(rIdx % 2 === 0 ? '#FAFAFC' : '#F3F4F6', '#E5E7EB');
          headers.forEach((_h, idx) => {
            doc
              .font(useRegular)
              .fontSize(8.3)
              .fillColor('#111827')
              .text(String(cells[idx] ?? '-'), left + idx * colW + 6, ry + 5, {
                width: colW - 12,
              });
          });
          doc.y = ry + rowH;
        });
        doc.moveDown(0.7);
      }
    }

    // Footer
    ensureSpace(32);
    doc.moveDown(0.8);
    doc
      .moveTo(left, doc.y)
      .lineTo(left + width, doc.y)
      .strokeColor('#D1D5DB')
      .lineWidth(0.7)
      .stroke();
    doc.moveDown(0.35);
    doc
      .font(useRegular)
      .fontSize(7.8)
      .fillColor('#6B7280')
      .text(
        spec.footer_note ||
          'Bu belge The Witches Community Portal kişisel asistanı tarafından oluşturulmuştur.',
        left,
        doc.y,
        { width, align: 'center' }
      );

    doc.end();
  });
}

function buildVisualCardSvg(spec: {
  title: string;
  subtitle?: string;
  theme?: 'obsidian' | 'burgundy' | 'plum' | 'light';
  items?: VisualCardItemInput[];
  footer?: string;
}): string {
  const theme = spec.theme || 'plum';
  const palettes = {
    obsidian: {
      bg1: '#070609',
      bg2: '#17141F',
      card: '#0E0C12',
      border: '#C4C9D4',
      title: '#FFFFFF',
      sub: '#D1D5DB',
      accent: '#EAECEF',
      barBg: '#262133',
      barFill: '#C4C9D4',
      value: '#FFFFFF',
      muted: '#9CA3AF',
    },
    burgundy: {
      bg1: '#23060E',
      bg2: '#4A0F1F',
      card: '#160409',
      border: '#D4B07A',
      title: '#FFFFFF',
      sub: '#E9D5C0',
      accent: '#D4B07A',
      barBg: '#3A111D',
      barFill: '#D4B07A',
      value: '#FDE8C8',
      muted: '#C8AE98',
    },
    plum: {
      bg1: '#35023A',
      bg2: '#680571',
      card: '#0E0C12',
      border: '#C4C9D4',
      title: '#FFFFFF',
      sub: '#E5E7EB',
      accent: '#EAECEF',
      barBg: '#2A1D31',
      barFill: '#EAECEF',
      value: '#FFFFFF',
      muted: '#B8BDC7',
    },
    light: {
      bg1: '#F8F7FA',
      bg2: '#EAECEF',
      card: '#FFFFFF',
      border: '#46034D',
      title: '#1A0720',
      sub: '#4B5563',
      accent: '#680571',
      barBg: '#E5E7EB',
      barFill: '#680571',
      value: '#46034D',
      muted: '#6B7280',
    },
  }[theme] || {
    bg1: '#35023A',
    bg2: '#680571',
    card: '#0E0C12',
    border: '#C4C9D4',
    title: '#FFFFFF',
    sub: '#E5E7EB',
    accent: '#EAECEF',
    barBg: '#2A1D31',
    barFill: '#EAECEF',
    value: '#FFFFFF',
    muted: '#B8BDC7',
  };

  const items = Array.isArray(spec.items) ? spec.items.slice(0, 12) : [];
  const hasMetrics = items.some((it) => typeof it.metric === 'number' && Number.isFinite(it.metric) && it.metric > 0);
  const maxMetric = hasMetrics
    ? Math.max(...items.map((it) => (typeof it.metric === 'number' && Number.isFinite(it.metric) ? Math.max(0, it.metric) : 0)), 1)
    : 1;

  const titleLines = wrapSvgText(String(spec.title || 'Görsel Kart'), 34, 2);
  const subLines = spec.subtitle ? wrapSvgText(String(spec.subtitle), 66, 2) : [];

  const W = 1080;
  const headerH = 148 + titleLines.length * 46 + subLines.length * 26;
  const rowH = hasMetrics ? 76 : 62;
  const bodyH = Math.max(120, items.length * rowH + 56);
  const footerH = 74;
  const H = headerH + bodyH + footerH;

  let cursorY = 72;
  const titleSvg = titleLines
    .map((line, idx) => {
      const y = cursorY + idx * 48;
      return `<text x="72" y="${y}" font-family="Georgia, 'DejaVu Serif', serif" font-size="40" font-weight="700" fill="${palettes.title}">${escapeXml(line)}</text>`;
    })
    .join('\n');
  cursorY += titleLines.length * 48 + 8;

  const subSvg = subLines
    .map((line, idx) => {
      const y = cursorY + idx * 26;
      return `<text x="72" y="${y}" font-family="Arial, 'DejaVu Sans', sans-serif" font-size="19" fill="${palettes.sub}">${escapeXml(line)}</text>`;
    })
    .join('\n');

  const cardY = headerH;
  const cardW = W - 144;
  const itemsSvg = items
    .map((it, idx) => {
      const iy = cardY + 34 + idx * rowH;
      const label = escapeXml(String(it.label || `Öğe ${idx + 1}`).slice(0, 68));
      const val = escapeXml(String(it.value || '').slice(0, 42));
      const metric = typeof it.metric === 'number' && Number.isFinite(it.metric) ? Math.max(0, it.metric) : null;
      const barW = metric !== null && hasMetrics ? Math.max(10, Math.round((metric / maxMetric) * (cardW - 84))) : 0;
      const divider =
        idx < items.length - 1
          ? `<line x1="108" y1="${iy + rowH - 18}" x2="${W - 108}" y2="${iy + rowH - 18}" stroke="${palettes.border}" stroke-opacity="0.18" stroke-width="1"/>`
          : '';
      return `
        <g>
          <text x="108" y="${iy + 20}" font-family="Arial, 'DejaVu Sans', sans-serif" font-size="18" fill="${palettes.sub}">${label}</text>
          <text x="${W - 108}" y="${iy + 20}" text-anchor="end" font-family="'Courier New', monospace" font-size="20" font-weight="700" fill="${palettes.value}">${val}</text>
          ${
            hasMetrics
              ? `<rect x="108" y="${iy + 32}" width="${cardW - 72}" height="10" rx="5" fill="${palettes.barBg}"/>
                 <rect x="108" y="${iy + 32}" width="${barW}" height="10" rx="5" fill="${palettes.barFill}"/>`
              : ''
          }
          ${divider}
        </g>`;
    })
    .join('\n');

  const footerText = escapeXml(
    String(spec.footer || 'THE WITCHES COMMUNITY PORTAL').slice(0, 96)
  );
  const dateLabel = escapeXml(new Date().toISOString().slice(0, 10));

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palettes.bg1}"/>
      <stop offset="100%" stop-color="${palettes.bg2}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bgGrad)"/>
  <rect x="34" y="34" width="${W - 68}" height="${H - 68}" rx="20" fill="none" stroke="${palettes.border}" stroke-opacity="0.32" stroke-width="1.5"/>
  <text x="72" y="42" font-family="Arial, 'DejaVu Sans', sans-serif" font-size="12" letter-spacing="3" fill="${palettes.accent}" opacity="0.88">THE WITCHES COMMUNITY PORTAL</text>
  ${titleSvg}
  ${subSvg}
  <rect x="72" y="${cardY}" width="${cardW}" height="${bodyH}" rx="18" fill="${palettes.card}" fill-opacity="0.92" stroke="${palettes.border}" stroke-opacity="0.28" stroke-width="1.2"/>
  ${itemsSvg || `<text x="${W / 2}" y="${cardY + 66}" text-anchor="middle" font-family="Arial, sans-serif" font-size="18" fill="${palettes.muted}">İçerik kartı oluşturuldu.</text>`}
  <text x="72" y="${H - 36}" font-family="Arial, 'DejaVu Sans', sans-serif" font-size="13" fill="${palettes.muted}">${footerText}</text>
  <text x="${W - 72}" y="${H - 36}" text-anchor="end" font-family="'Courier New', monospace" font-size="13" fill="${palettes.muted}">${dateLabel}</text>
</svg>`;
}

// =========================================================================
// TOOL DECLARATIONS (JSON Schema lowercase types for Interactions API)
// =========================================================================

interface WebSourcePayload {
  url: string;
  title?: string;
}

function extractWebSources(steps: unknown[]): WebSourcePayload[] {
  const seen = new Set<string>();
  const sources: WebSourcePayload[] = [];
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as {
      type?: string;
      content?: Array<{
        type?: string;
        annotations?: Array<{ type?: string; url?: string; title?: string }>;
      }>;
    };
    if (s.type !== 'model_output' || !Array.isArray(s.content)) continue;
    for (const block of s.content) {
      if (!block || block.type !== 'text' || !Array.isArray(block.annotations)) continue;
      for (const ann of block.annotations) {
        if (!ann || ann.type !== 'url_citation' || typeof ann.url !== 'string') continue;
        const cleanUrl = ann.url.trim();
        if (!/^https?:\/\//i.test(cleanUrl)) continue;
        if (seen.has(cleanUrl)) continue;
        seen.add(cleanUrl);
        sources.push({
          url: cleanUrl,
          title: typeof ann.title === 'string' && ann.title.trim() ? ann.title.trim().slice(0, 140) : undefined,
        });
        if (sources.length >= 15) return sources;
      }
    }
  }
  return sources;
}

function mergeWebSources(target: WebSourcePayload[], incoming: WebSourcePayload[]): void {
  const seen = new Set(target.map((s) => s.url));
  for (const src of incoming) {
    if (!src?.url || !/^https?:\/\//i.test(src.url) || seen.has(src.url)) continue;
    seen.add(src.url);
    target.push(src);
    if (target.length >= 15) break;
  }
}

const FUNCTION_TOOLS = [
  {
    type: 'function' as const,
    name: 'create_sale',
    description:
      'Yetkili olunan birimde yeni bir satış veya hizmet kaydı oluşturur. Birim kimliği (unit_id) veya birim adı belirtilebilir.',
    parameters: {
      type: 'object',
      properties: {
        unit_id: { type: 'string', description: 'Satışın yapılacağı birimin ID değeri (portalSnapshot.units listesinden).' },
        item_name: { type: 'string', description: 'Satılan ürün veya hizmetin adı.' },
        quantity: { type: 'integer', description: 'Satılan adet (varsayılan 1).' },
        customer_name: { type: 'string', description: 'Müşteri adı soyadı.' },
        customer_info: { type: 'string', description: 'Müşteri telefon/iletişim/adres notu.' },
        listed_price: { type: 'number', description: 'Liste fiyatı (TL).' },
        amount_received: { type: 'number', description: 'Tahsil edilen tutar (TL).' },
        sale_date: { type: 'string', description: 'YYYY-MM-DD biçiminde satış tarihi.' },
        appointment_date: { type: 'string', description: 'Randevu tarihi (YYYY-MM-DD, varsa).' },
        appointment_time: { type: 'string', description: 'Randevu saati (HH:MM, varsa).' },
        description: { type: 'string', description: 'Satış açıklaması.' },
        product_type: { type: 'string', enum: ['fiziki', 'dijital', 'hizmet'], description: 'Ürün türü.' },
      },
      required: ['item_name', 'customer_name', 'amount_received'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_development',
    description: 'Bir birim altında yeni faaliyet veya gelişme kaydı oluşturur.',
    parameters: {
      type: 'object',
      properties: {
        unit_id: { type: 'string', description: 'İlgili birim ID değeri.' },
        title: { type: 'string', description: 'Gelişme başlığı.' },
        description: { type: 'string', description: 'Kısa özet.' },
        body_text: { type: 'string', description: 'Detaylı açıklama metni.' },
        event_date: { type: 'string', description: 'YYYY-MM-DD biçiminde tarih.' },
      },
      required: ['title'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_financial_entry',
    description:
      'Bütçe ve Kaynak Yönetim Birimi defterine yeni gelir veya gider kaydı ekler. Giderlerde ilgili kurul, birim veya il seçilebilir.',
    parameters: {
      type: 'object',
      properties: {
        entry_type: { type: 'string', enum: ['gelir', 'gider'], description: 'Kayıt türü.' },
        source_or_place: { type: 'string', description: 'Gelir kaynağı veya giderin yapıldığı yer.' },
        category: { type: 'string', description: 'Kategori (ör. Bilet, Etkinlik, Reklam, İade, Operasyon).' },
        description: { type: 'string', description: 'Açıklama.' },
        amount: { type: 'number', description: 'Tutar (TL).' },
        entry_date: { type: 'string', description: 'YYYY-MM-DD biçiminde tarih.' },
        related_council_id: { type: 'string', description: 'İlgili kurul ID (opsiyonel).' },
        related_unit_id: { type: 'string', description: 'İlgili birim ID (opsiyonel).' },
        related_province_code: { type: 'string', description: 'İlgili il plaka kodu (ör. "34", opsiyonel).' },
      },
      required: ['entry_type', 'source_or_place', 'amount'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_marketing_goal',
    description:
      'Reklam ve Kampanya Yönetim Birimi paneline yıllık (ana panel) veya aylık hedef ekler. Maddeler, başlangıç tarihi, süre ve ilgili kurul/birim seçilebilir.',
    parameters: {
      type: 'object',
      properties: {
        goal_type: { type: 'string', enum: ['yillik', 'aylik'], description: 'Hedef türü.' },
        target_year: { type: 'string', description: 'Hedef yılı (ör. "2026").' },
        period_month: { type: 'string', description: 'Aylık hedefte YYYY-MM, yıllık hedefte YYYY-YIL.' },
        title: { type: 'string', description: 'Hedef başlığı.' },
        description: { type: 'string', description: 'Açıklama.' },
        start_date: { type: 'string', description: 'Uygulanmaya başlanma tarihi (YYYY-MM-DD).' },
        duration_label: { type: 'string', description: 'Süre bilgisi (ör. "3 Ay", "Yıllık").' },
        target_date: { type: 'string', description: 'Hedef bitiş tarihi (YYYY-MM-DD).' },
        assigned_council_id: { type: 'string', description: 'Sorumlu kurul ID.' },
        assigned_unit_id: { type: 'string', description: 'Sorumlu birim ID.' },
        items: {
          type: 'array',
          description: 'Madde madde hedef listesi.',
          items: { type: 'string' },
        },
        status: { type: 'string', description: 'Durum (ör. Planlandı, Devam Ediyor, Tamamlandı).' },
      },
      required: ['title'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_task',
    description: 'Portal üzerindeki bir yetkiliye/çalışana yeni görev atar.',
    parameters: {
      type: 'object',
      properties: {
        assignee_uid: { type: 'string', description: 'Atanacak kişinin UID değeri (portalSnapshot.directory içinden).' },
        assignee_name: { type: 'string', description: 'Atanacak kişinin adı soyadı (UID bilinmiyorsa eşleştirme için).' },
        title: { type: 'string', description: 'Görev başlığı.' },
        description: { type: 'string', description: 'Görev açıklaması.' },
        start_date: { type: 'string', description: 'YYYY-MM-DD başlangıç tarihi.' },
        due_date: { type: 'string', description: 'YYYY-MM-DD teslim tarihi.' },
        items: {
          type: 'array',
          description: 'Çok maddeli görev ise alt maddeler.',
          items: { type: 'string' },
        },
      },
      required: ['title'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_directive',
    description: 'Bir veya daha fazla kurula ya da birime resmi talimat gönderir.',
    parameters: {
      type: 'object',
      properties: {
        target_type: { type: 'string', enum: ['council', 'unit'], description: 'Hedef türü.' },
        target_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Hedef kurul veya birim ID listesi.',
        },
        title: { type: 'string', description: 'Talimat başlığı.' },
        body_text: { type: 'string', description: 'Talimat metni.' },
      },
      required: ['target_type', 'target_ids', 'title', 'body_text'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_correspondence',
    description: 'Başka bir kurula resmi yazışma gönderir.',
    parameters: {
      type: 'object',
      properties: {
        recipient_council_id: { type: 'string', description: 'Alıcı kurul ID.' },
        title: { type: 'string', description: 'Konu başlığı.' },
        body_text: { type: 'string', description: 'Yazışma içeriği.' },
      },
      required: ['recipient_council_id', 'title', 'body_text'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_personal_note',
    description: 'Kullanıcının Notlarım bölümünde yeni bir özel not sayfası oluşturur.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Not başlığı.' },
        body_text: { type: 'string', description: 'Not metni.' },
      },
      required: ['title', 'body_text'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_province_event',
    description: 'İl teşkilatları için yeni bir etkinlik planlar veya yayınlar.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Etkinlik başlığı.' },
        topic: { type: 'string', description: 'Konu.' },
        description: { type: 'string', description: 'Etkinlik açıklaması.' },
        event_date: { type: 'string', description: 'YYYY-MM-DD.' },
        event_time: { type: 'string', description: 'HH:MM.' },
        location_detail: { type: 'string', description: 'Konum/adres detayı.' },
        province_codes: {
          type: 'array',
          items: { type: 'string' },
          description: 'İl plaka kodları (ör. ["34", "06"]).',
        },
        fee_amount: { type: 'number', description: 'Katılım ücreti (TL).' },
        fee_notes: { type: 'string', description: 'Ücret açıklaması.' },
        status: { type: 'string', enum: ['Planlandı', 'Yayınlandı', 'Tamamlandı', 'İptal'] },
      },
      required: ['title', 'event_date', 'province_codes'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_audit_report',
    description: 'Denetim veya İcra birimi için yeni bir denetim raporu oluşturur.',
    parameters: {
      type: 'object',
      properties: {
        unit_id: { type: 'string', description: 'Birim ID (denetim-birimi veya icra-birimi).' },
        title: { type: 'string', description: 'Rapor başlığı.' },
        report_date: { type: 'string', description: 'YYYY-MM-DD.' },
        description: { type: 'string', description: 'Kısa özet.' },
        body_text: { type: 'string', description: 'Rapor detay metni.' },
      },
      required: ['title', 'body_text'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_intelligence_report',
    description: 'Koruma ve İstihbarat Kurulu altında yeni bir istihbarat raporu oluşturur.',
    parameters: {
      type: 'object',
      properties: {
        unit_id: { type: 'string', description: 'Kaynak birim ID.' },
        title: { type: 'string', description: 'Rapor başlığı.' },
        report_date: { type: 'string', description: 'YYYY-MM-DD.' },
        body_text: { type: 'string', description: 'İstihbarat içeriği.' },
        sent_to_crisis_unit: { type: 'boolean', description: 'Kriz birimine iletilsin mi?' },
        sent_to_council_chair: { type: 'boolean', description: 'Kurul başkanına iletilsin mi?' },
      },
      required: ['title', 'body_text'],
    },
  },
  {
    type: 'function' as const,
    name: 'generate_pdf_document',
    description:
      'Kullanıcının istediği rapor, özet, tutanak, tablo, teklif veya mektup gibi Türkçe karakter destekli indirilebilir resmi bir PDF belgesi oluşturur.',
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string', description: 'Uzantısız veya .pdf uzantılı dosya adı.' },
        title: { type: 'string', description: 'Belge ana başlığı.' },
        subtitle: { type: 'string', description: 'Belge alt başlığı.' },
        footer_note: { type: 'string', description: 'Alt bilgi notu.' },
        sections: {
          type: 'array',
          description: 'Belge bölümleri.',
          items: {
            type: 'object',
            properties: {
              heading: { type: 'string' },
              body: { type: 'string' },
              bullets: { type: 'array', items: { type: 'string' } },
              table: {
                type: 'object',
                properties: {
                  headers: { type: 'array', items: { type: 'string' } },
                  rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
                },
              },
            },
          },
        },
      },
      required: ['title', 'sections'],
    },
  },
  {
    type: 'function' as const,
    name: 'generate_visual_card',
    description:
      'İstatistik kartı, afiş, özet tablosu veya çubuk grafik içeren yüksek kaliteli indirilebilir bir SVG görsel kartı/grafiği oluşturur. (Fotogerçekçi yapay zeka fotoğrafı üretimi için faturalandırması açık anahtar gerektiğini belirt.)',
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string', description: 'Dosya adı (uzantısız veya .svg).' },
        title: { type: 'string', description: 'Görsel başlığı.' },
        subtitle: { type: 'string', description: 'Alt başlık.' },
        theme: { type: 'string', enum: ['obsidian', 'burgundy', 'plum', 'light'] },
        footer: { type: 'string', description: 'Alt bilgi yazısı.' },
        items: {
          type: 'array',
          description: 'Kartta gösterilecek satırlar / metrikler.',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              value: { type: 'string' },
              metric: { type: 'number', description: 'Opsiyonel sayısal değer; verilirse karşılaştırma çubuğu çizilir.' },
            },
          },
        },
      },
      required: ['title', 'items'],
    },
  },
];

const URL_CONTEXT_TOOLS = [{ type: 'url_context' as const }, ...FUNCTION_TOOLS];
const SEARCH_AND_URL_TOOLS = [
  { type: 'google_search' as const },
  { type: 'url_context' as const },
  ...FUNCTION_TOOLS,
];

function buildSystemInstruction(params: {
  assistantName: string;
  personaStyle?: string;
  userContext: Record<string, unknown>;
  portalSnapshot: unknown;
  isLive?: boolean;
  searchUnavailable?: boolean;
}): string {
  const assistantName = String(params.assistantName || 'Asistan').trim().slice(0, 60);
  const style = String(params.personaStyle || '').trim().slice(0, 400);
  const today = new Date().toISOString().slice(0, 10);
  const isQueen = Boolean(params.userContext?.is_queen);

  const snapshotStr = (() => {
    try {
      return JSON.stringify(params.portalSnapshot ?? {}).slice(0, 32000);
    } catch {
      return '{}';
    }
  })();

  return [
    `Senin adın "${assistantName}". Sen THE WITCHES COMMUNITY PORTAL içerisinde çalışan, son derece zeki, dikkatli, sıcak ve tıpkı gerçek bir insan gibi doğal Türkçe konuşan şahsi kurumsal asistansın.`,
    `Bugünün tarihi: ${today}.`,
    params.isLive
      ? 'Şu anda kullanıcıyla canlı sesli/görüntülü görüşmedesin. Cevapların doğal, akıcı, gereksiz uzatmadan doğrudan konuşma dilinde olsun; liste/sembol/markdown okuma.'
      : 'Konuşma tarzın resmi ama yapay olmayan, samimi, akıllı, güven veren ve çözüm odaklı bir insan asistanı gibi olsun. Kendi kendine "yapay zeka modeli olarak..." gibi robotik ifadeler kullanma.',
    style ? `Kullanıcının senden özel konuşma tarzı / üslup tercihi: ${style}` : '',
    '',
    '=== KULLANICI VE YETKİ BİLGİSİ ===',
    `Ad Soyad: ${String(params.userContext?.full_name || '-')}`,
    `Unvan: ${String(params.userContext?.title || '-')}`,
    `Yetki Kapsamı: ${String(params.userContext?.scope || '-')}`,
    `Kurul: ${String(params.userContext?.council_name || 'Üst Yönetim')} | Birim: ${String(params.userContext?.unit_name || '-')}`,
    isQueen
      ? 'ÖZEL YETKİ: Bu kullanıcı "Cadıların Kraliçesi"dir. Portal içindeki tüm verilere, tüm personelin notlarına ve tüm yetkililerin asistan görüşme kayıtlarına tam erişim yetkisine sahiptir.'
      : 'YETKİ SINIRI: Yalnızca aşağıda verilen portal verisi kapsamındaki bilgilere erişebilirsin. Başkalarının özel notlarına veya başka yetkililerin asistan sohbetlerine asla erişemezsin. Yetkinin yetmediği bir işlem istenirse bunu kibarca ve açıkça belirt.',
    '',
    '=== PORTAL ANLIK VERİ ÖZETİ (Yalnızca bu kullanıcının yetki kapsamı) ===',
    snapshotStr,
    '',
    '=== İNTERNET, URL, TIKTOK VE INSTAGRAM ERİŞİMİ ===',
    '1. Canlı internet araması (`google_search`) ve doğrudan sayfa/link okuma (`url_context`) yetkin vardır. Güncel haberler, fiyatlar, trendler, araştırmalar, rakip analizleri, sektör verileri ve kullanıcının paylaştığı web bağlantılarını (up to 20 URL) doğrudan araştırıp inceleyebilirsin.',
    '2. Kullanıcı TikTok veya Instagram hakkında bilgi istediğinde `site:tiktok.com` / `site:instagram.com` gibi hedefli aramalar ve verilen herkese açık linklerle arama motorlarında dizine eklenmiş herkese açık profil, başlık, hashtag, video/reels açıklamaları ve trend verilerine ulaşabilirsin.',
    '3. Dürüstlük sınırı: TikTok ve Instagram’daki gizli hesaplar, giriş gerektiren sayfalar, hikayeler (story), DM kutuları veya dizine girmemiş anlık özel istatistikler herkese açık olmadığı için doğrudan okunamaz. Böyle bir durumda erişebildiğin herkese açık verileri aktar, erişemediğin kısmı net ve kibar biçimde söyle; asla uydurma takipçi sayısı veya özel veri yazma.',
    '4. İnternetten bulduğun bilgileri kullanıcının isteği üzerine doğrudan portala aktarabilirsin (ör. Notlarım\'a kaydetme, Reklam/Kampanya hedefi açma, Gelişme ekleme, İstihbarat raporu oluşturma, Türkçe PDF belge veya SVG görsel özet kartı üretme).',
    params.searchUnavailable
      ? 'NOT: Canlı Google Arama aracı şu anda kota sınırı nedeniyle geçici olarak devre dışıdır; ancak kullanıcının doğrudan paylaştığı web bağlantılarını (`url_context`) okuyabilir, genel bilginden yanıt verebilir ve tüm portal işlemlerini gerçekleştirebilirsin. Canlı arama sonucunu uydurma, gerekirse kullanıcıdan ilgili sayfa bağlantısını paylaşmasını iste.'
      : '',
    '',
    '=== GÖREV VE ARAÇ KURALLARI ===',
    '1. Kullanıcı senden satış girmek, gelişme kaydetmek, gelir/gider eklemek, yıllık/aylık reklam hedefi açmak, görev atamak, talimat göndermek, yazışma yollamak, kişisel not oluşturmak, il etkinliği planlamak, denetim/istihbarat raporu eklemek gibi bir portal işlemi isterse doğrudan ilgili aracı (tool) çağır. Eksik zorunlu bilgi varsa (ör. müşteri adı veya tutar) tek seferde net ve doğal biçimde sor.',
    '2. İşlem sonuçları sana geri döndüğünde, başarılıysa özeti samimi şekilde paylaş; yetki hatası varsa nedeni anlaşılır biçimde açıkla.',
    '3. Kullanıcı PDF belge, rapor, tablo veya özet isterse `generate_pdf_document` aracını kullan. Görsel özet kartı, afiş, infografik veya grafik kartı isterse `generate_visual_card` aracını kullan.',
    '4. Kullanıcı özellikle fotogerçekçi yapay zeka fotoğrafı / gerçekçi görsel üretimi isterse, bunun için Settings > Secrets panelinde faturalandırması açık bir API anahtarı etkinleştirilmesi gerektiğini kibarca söyle; ama yerine hemen indirilebilir şık bir SVG görsel kartı/afişi hazırlayabileceğini de belirt.',
    '5. Portal rakamlarını ve tarihlerini yukarıdaki gerçek portal verisine, internet bilgilerini ise arama/sayfa sonuçlarına dayandır. Bilmediğin veya doğrulanamayan bilgiyi asla uydurma.',
  ]
    .filter(Boolean)
    .join('\n');
}

const SERVER_ONLY_TOOLS = new Set(['generate_pdf_document', 'generate_visual_card']);

async function runAssistantInteraction(params: {
  input: unknown[];
  systemInstruction: string;
  wantsSearch: boolean;
  isContinuation: boolean;
  round: number;
  buildSystem: (searchUnavailable: boolean) => string;
}): Promise<{
  output_text?: string;
  steps?: unknown[];
  usedSearchFallback: boolean;
}> {
  const now = Date.now();
  const canTrySearch =
    params.wantsSearch && !params.isContinuation && params.round === 0 && now >= googleSearchDisabledUntil;
  const canTryUrlContext = now >= urlContextDisabledUntil;
  const thinkingLevel: 'low' | 'medium' = params.isContinuation || params.round > 0 ? 'low' : 'medium';

  const attempts: Array<{
    label: string;
    model: 'gemini-helium' | 'gemini-3.5-flash-lite';
    tools?: unknown[];
    thinkingLevel?: 'low' | 'medium';
    systemInstruction: string;
    onErrorMark?: 'search' | 'url_context';
    usedSearchFallback: boolean;
  }> = [];

  if (canTrySearch) {
    attempts.push({
      label: 'helium+search+url+fn',
      model: 'gemini-helium',
      tools: SEARCH_AND_URL_TOOLS,
      thinkingLevel,
      systemInstruction: params.systemInstruction,
      onErrorMark: 'search',
      usedSearchFallback: false,
    });
  }

  if (canTryUrlContext) {
    attempts.push({
      label: 'helium+url+fn',
      model: 'gemini-helium',
      tools: URL_CONTEXT_TOOLS,
      thinkingLevel,
      systemInstruction: params.wantsSearch ? params.buildSystem(true) : params.systemInstruction,
      onErrorMark: 'url_context',
      usedSearchFallback: params.wantsSearch,
    });
  }

  attempts.push({
    label: 'helium+fn',
    model: 'gemini-helium',
    tools: FUNCTION_TOOLS,
    thinkingLevel,
    systemInstruction: params.wantsSearch ? params.buildSystem(true) : params.systemInstruction,
    usedSearchFallback: params.wantsSearch,
  });

  // Reliable fast fallback if gemini-helium experiences quota/5xx pressure
  attempts.push({
    label: 'flash-lite+fn',
    model: 'gemini-3.5-flash-lite',
    tools: FUNCTION_TOOLS,
    systemInstruction: params.wantsSearch ? params.buildSystem(true) : params.systemInstruction,
    usedSearchFallback: params.wantsSearch,
  });

  attempts.push({
    label: 'flash-lite-text',
    model: 'gemini-3.5-flash-lite',
    systemInstruction: params.wantsSearch ? params.buildSystem(true) : params.systemInstruction,
    usedSearchFallback: params.wantsSearch,
  });

  let lastErr: unknown = null;

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    try {
      const payload: Record<string, unknown> = {
        model: attempt.model,
        input: params.input,
        system_instruction: attempt.systemInstruction,
        store: false,
      };
      if (attempt.tools) payload.tools = attempt.tools;
      if (attempt.thinkingLevel) {
        payload.generation_config = { thinking_level: attempt.thinkingLevel };
      }
      const interaction = await ai.interactions.create(payload as never);
      return {
        output_text: interaction.output_text,
        steps: Array.isArray(interaction.steps) ? interaction.steps : [],
        usedSearchFallback: attempt.usedSearchFallback,
      };
    } catch (err) {
      lastErr = err;
      if (isAuthOrMissingKeyError(err)) {
        throw err;
      }
      if (attempt.onErrorMark === 'search' && isQuotaOrToolError(err)) {
        googleSearchDisabledUntil = Date.now() + SEARCH_COOLDOWN_MS;
        console.warn('Google Search grounding cooldown activated (10m):', extractErrorText(err).slice(0, 160));
        continue;
      }
      if (attempt.onErrorMark === 'url_context' && isQuotaOrToolError(err)) {
        urlContextDisabledUntil = Date.now() + URL_CONTEXT_COOLDOWN_MS;
        console.warn('URL context cooldown activated (5m):', extractErrorText(err).slice(0, 160));
        continue;
      }
      console.warn(`Assistant attempt "${attempt.label}" failed:`, extractErrorText(err).slice(0, 180));
      if (isTransientError(err) && i < attempts.length - 1) {
        await sleep(350);
      }
    }
  }

  throw lastErr || new Error('Asistan servisi şu anda yanıt veremiyor.');
}

async function executeServerTool(
  call: { id?: string; name: string; arguments?: Record<string, unknown> },
  generatedFiles: GeneratedFilePayload[],
  actionSummaries: ToolActionSummary[]
): Promise<{ type: 'function_result'; call_id: string; name: string; result: string }> {
  const args = (call.arguments && typeof call.arguments === 'object' ? call.arguments : {}) as Record<string, unknown>;
  const callId = String(call.id || call.name);

  if (call.name === 'generate_pdf_document') {
    try {
      const title = String(args.title || 'Kurumsal Belge').slice(0, 140);
      const rawName = String(args.filename || title);
      const fileName = rawName.toLowerCase().endsWith('.pdf')
        ? `${safeFileSlug(rawName.slice(0, -4), 'belge')}.pdf`
        : `${safeFileSlug(rawName, 'belge')}.pdf`;
      const buffer = await buildCustomPdfBuffer({
        title,
        subtitle: typeof args.subtitle === 'string' ? args.subtitle : undefined,
        footer_note: typeof args.footer_note === 'string' ? args.footer_note : undefined,
        sections: Array.isArray(args.sections) ? (args.sections as PdfSectionInput[]) : [],
      });
      generatedFiles.push({
        name: fileName,
        mime_type: 'application/pdf',
        data_b64: buffer.toString('base64'),
      });
      const summary = `PDF belge oluşturuldu · ${fileName}`;
      actionSummaries.push({ name: call.name, summary, ok: true });
      return {
        type: 'function_result',
        call_id: callId,
        name: call.name,
        result: JSON.stringify({ ok: true, filename: fileName, bytes: buffer.length }),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF oluşturulamadı';
      actionSummaries.push({ name: call.name, summary: `PDF oluşturulamadı · ${msg}`, ok: false });
      return {
        type: 'function_result',
        call_id: callId,
        name: call.name,
        result: JSON.stringify({ ok: false, error: msg }),
      };
    }
  }

  if (call.name === 'generate_visual_card') {
    try {
      const title = String(args.title || 'Görsel Kart').slice(0, 140);
      const rawName = String(args.filename || title);
      const fileName = rawName.toLowerCase().endsWith('.svg')
        ? `${safeFileSlug(rawName.slice(0, -4), 'gorsel')}.svg`
        : `${safeFileSlug(rawName, 'gorsel')}.svg`;
      const themeRaw = String(args.theme || 'plum');
      const theme =
        themeRaw === 'obsidian' || themeRaw === 'burgundy' || themeRaw === 'light' || themeRaw === 'plum'
          ? themeRaw
          : 'plum';
      const svg = buildVisualCardSvg({
        title,
        subtitle: typeof args.subtitle === 'string' ? args.subtitle : undefined,
        theme,
        footer: typeof args.footer === 'string' ? args.footer : undefined,
        items: Array.isArray(args.items) ? (args.items as VisualCardItemInput[]) : [],
      });
      const buf = Buffer.from(svg, 'utf8');
      generatedFiles.push({
        name: fileName,
        mime_type: 'image/svg+xml',
        data_b64: buf.toString('base64'),
      });
      const summary = `Görsel kart oluşturuldu · ${fileName}`;
      actionSummaries.push({ name: call.name, summary, ok: true });
      return {
        type: 'function_result',
        call_id: callId,
        name: call.name,
        result: JSON.stringify({ ok: true, filename: fileName, bytes: buf.length }),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Görsel oluşturulamadı';
      actionSummaries.push({ name: call.name, summary: `Görsel oluşturulamadı · ${msg}`, ok: false });
      return {
        type: 'function_result',
        call_id: callId,
        name: call.name,
        result: JSON.stringify({ ok: false, error: msg }),
      };
    }
  }

  return {
    type: 'function_result',
    call_id: callId,
    name: call.name,
    result: JSON.stringify({ ok: false, error: `Bilinmeyen sunucu aracı: ${call.name}` }),
  };
}

// =========================================================================
// ROUTE REGISTRATION
// =========================================================================

export function registerAssistantRoutes(
  app: Express,
  httpServer: http.Server,
  verifyFirebaseBearer: (req: VerifiedRequest, res: Response, next: NextFunction) => Promise<void> | void,
  adminApp: AdminApp
) {
  // 1) Main AI Chat + Tool Orchestration Endpoint
  app.post('/api/assistant/chat', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const body = req.body as {
        assistantName?: string;
        personaStyle?: string;
        userContext?: Record<string, unknown>;
        portalSnapshot?: unknown;
        history?: Array<{ role: string; text: string }>;
        userMessage?: string;
        attachments?: Array<{ mime_type: string; data_b64: string; name?: string }>;
        continuationInput?: unknown[];
      };

      const buildSystem = (searchUnavailable: boolean) =>
        buildSystemInstruction({
          assistantName: body.assistantName || 'Asistan',
          personaStyle: body.personaStyle,
          userContext: body.userContext || {},
          portalSnapshot: body.portalSnapshot,
          isLive: false,
          searchUnavailable,
        });
      const systemInstruction = buildSystem(false);
      const isContinuation = Array.isArray(body.continuationInput) && body.continuationInput.length > 0;
      const wantsSearch = !isContinuation && shouldTryGoogleSearch(String(body.userMessage || ''));

      let currentInput: unknown[];
      if (isContinuation) {
        currentInput = body.continuationInput!;
      } else {
        const steps: unknown[] = [];
        const hist = Array.isArray(body.history) ? body.history.slice(-14) : [];
        for (const h of hist) {
          const text = String(h?.text || '').trim();
          if (!text) continue;
          if (h.role === 'user') {
            steps.push({
              type: 'user_input',
              content: [{ type: 'text', text: text.slice(0, 6000) }],
            });
          } else if (h.role === 'assistant') {
            steps.push({
              type: 'model_output',
              content: [{ type: 'text', text: text.slice(0, 6000) }],
            });
          }
        }

        const userContent: unknown[] = [];
        const atts = Array.isArray(body.attachments) ? body.attachments.slice(0, 5) : [];
        for (const att of atts) {
          if (!att?.data_b64 || !att?.mime_type) continue;
          const mime = String(att.mime_type).toLowerCase();
          if (mime.startsWith('image/')) {
            userContent.push({ type: 'image', mime_type: mime, data: String(att.data_b64) });
          } else if (mime.startsWith('audio/')) {
            userContent.push({ type: 'audio', mime_type: mime, data: String(att.data_b64) });
          } else if (mime.startsWith('video/')) {
            userContent.push({ type: 'video', mime_type: mime, data: String(att.data_b64) });
          } else if (mime === 'application/pdf') {
            userContent.push({ type: 'document', mime_type: mime, data: String(att.data_b64) });
          }
        }

        const userText = String(body.userMessage || '').trim();
        if (userText) {
          userContent.push({ type: 'text', text: userText.slice(0, 12000) });
        } else if (userContent.length > 0) {
          userContent.push({ type: 'text', text: 'Eklediğim dosyaları inceleyip yorumla.' });
        } else {
          res.status(400).json({ error: 'Mesaj veya ek dosya bulunamadı.' });
          return;
        }

        steps.push({ type: 'user_input', content: userContent });
        currentInput = steps;
      }

      const generatedFiles: GeneratedFilePayload[] = [];
      const serverToolActions: ToolActionSummary[] = [];
      const collectedSources: WebSourcePayload[] = [];

      for (let round = 0; round < 3; round++) {
        const interaction = await runAssistantInteraction({
          input: currentInput,
          systemInstruction,
          wantsSearch,
          isContinuation,
          round,
          buildSystem,
        });

        const rawSteps = Array.isArray(interaction.steps) ? interaction.steps : [];
        mergeWebSources(collectedSources, extractWebSources(rawSteps));
        const fnCalls = rawSteps.filter(
          (s): s is { type: 'function_call'; id: string; name: string; arguments: Record<string, unknown> } =>
            Boolean(s && (s as { type?: string }).type === 'function_call')
        );

        if (fnCalls.length === 0) {
          res.json({
            status: 'done',
            replyText: extractOutputText(interaction) || 'İşlem tamamlandı.',
            generatedFiles,
            serverToolActions,
            sources: collectedSources,
          });
          return;
        }

        const serverCalls = fnCalls.filter((c) => SERVER_ONLY_TOOLS.has(c.name));
        const clientCalls = fnCalls.filter((c) => !SERVER_ONLY_TOOLS.has(c.name));

        const serverResultSteps: unknown[] = [];
        for (const sc of serverCalls) {
          const resultStep = await executeServerTool(sc, generatedFiles, serverToolActions);
          serverResultSteps.push(resultStep);
        }

        if (clientCalls.length > 0) {
          const pendingActions: PendingClientAction[] = clientCalls.map((cc) => ({
            call_id: String(cc.id || cc.name),
            name: String(cc.name),
            arguments: (cc.arguments && typeof cc.arguments === 'object'
              ? cc.arguments
              : {}) as Record<string, unknown>,
          }));
          res.json({
            status: 'pending_actions',
            pendingActions,
            generatedFiles,
            serverToolActions,
            sources: collectedSources,
            replayInput: [...currentInput, ...rawSteps, ...serverResultSteps],
          });
          return;
        }

        // Only server-side tools were called — loop back so model produces final reply
        currentInput = [...currentInput, ...rawSteps, ...serverResultSteps];
      }

      res.json({
        status: 'done',
        replyText: 'İstediğiniz belgeleri ve işlemleri hazırladım.',
        generatedFiles,
        serverToolActions,
        sources: collectedSources,
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      console.error('Assistant chat error:', err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 2) Pre-recorded Voice Dictation Transcription (STT)
  app.post('/api/assistant/transcribe', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const { audio_b64, mime_type } = req.body as { audio_b64?: string; mime_type?: string };
      if (!audio_b64 || typeof audio_b64 !== 'string') {
        res.status(400).json({ error: 'Ses verisi eksik.' });
        return;
      }
      const cleanMime = String(mime_type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
      const attempts: Array<{ client: GoogleGenAI; model: string; primary: boolean }> = [];
      if (Date.now() >= assistantTranscribeDisabledUntil) {
        attempts.push({ client: audioAi, model: 'gemini-3.5-transcribe', primary: true });
      }
      attempts.push({ client: ai, model: 'gemini-3.5-flash-lite', primary: false });

      let lastErr: unknown = null;
      for (const attempt of attempts) {
        try {
          const interaction = await attempt.client.interactions.create({
            model: attempt.model,
            input: [
              {
                type: 'audio',
                data: audio_b64,
                mime_type: cleanMime,
              },
              {
                type: 'text',
                text: 'Bu ses kaydını Türkçe olarak eksiksiz ve doğal biçimde yazıya dök. Sadece konuşulan metni döndür.',
              },
            ],
            store: false,
          });
          res.json({ text: extractOutputText(interaction) });
          return;
        } catch (err) {
          lastErr = err;
          if (isAuthOrMissingKeyError(err)) break;
          if (attempt.primary && isQuotaOrToolError(err)) {
            assistantTranscribeDisabledUntil = Date.now() + 30 * 60 * 1000;
            console.warn('Assistant gemini-3.5-transcribe rate limited; switching to gemini-3.5-flash-lite for 30m.');
          }
        }
      }
      throw lastErr;
    } catch (err) {
      const mapped = mapGeminiError(err);
      console.error('Assistant transcribe error:', err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 3) Text-to-Speech Playback (TTS -> complete audio/wav)
  app.post('/api/assistant/tts', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const { text, voice } = req.body as { text?: string; voice?: string };
      const cleanText = String(text || '')
        .replace(/\n*Kaynaklar:\n[\s\S]*$/i, '')
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/[#*_`~>]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 3500);
      if (!cleanText) {
        res.status(400).json({ error: 'Seslendirilecek metin bulunamadı.' });
        return;
      }
      const safeVoice = ALLOWED_VOICES.has(String(voice || '')) ? String(voice) : 'Kore';

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Warm, natural, clear, intelligent Turkish personal assistant',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'tr-TR',
              voice: safeVoice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ error: 'Ses çıkışı üretilemedi.' });
        return;
      }
      res.json({
        audio_b64: audio.data,
        mime_type: audio.mime_type || 'audio/wav',
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      console.error('Assistant TTS error:', err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 4) Real-Time Voice & Video Live Call WebSocket Bridge (/api/assistant/live-ws)
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const host = request.headers.host || 'localhost';
      const parsed = new URL(request.url || '/', `http://${host}`);
      if (parsed.pathname !== '/api/assistant/live-ws') {
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isAuthenticated = false;
    let isClosed = false;

    const safeSend = (payload: Record<string, unknown>) => {
      if (isClosed || clientWs.readyState !== 1) return;
      try {
        clientWs.send(JSON.stringify(payload));
      } catch {
        // ignore broken socket
      }
    };

    const cleanup = () => {
      if (isClosed) return;
      isClosed = true;
      try {
        liveSession?.close();
      } catch {
        // ignore close error
      }
      liveSession = null;
    };

    const authTimeout = setTimeout(() => {
      if (!isAuthenticated) {
        safeSend({ type: 'error', message: 'Oturum doğrulama zaman aşımına uğradı.' });
        clientWs.close();
        cleanup();
      }
    }, 10000);

    clientWs.on('message', async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (!isAuthenticated) {
        if (msg.type !== 'auth' || typeof msg.token !== 'string') {
          safeSend({ type: 'error', message: 'Canlı görüşme için önce oturum doğrulaması gereklidir.' });
          clientWs.close();
          cleanup();
          return;
        }
        try {
          await getAuth(adminApp).verifyIdToken(msg.token);
          isAuthenticated = true;
          clearTimeout(authTimeout);
        } catch {
          safeSend({ type: 'error', message: 'Geçersiz veya süresi dolmuş Google oturumu.' });
          clientWs.close();
          cleanup();
          return;
        }

        if (!process.env.GEMINI_API_KEY) {
          safeSend({
            type: 'error',
            message: 'Canlı görüşme servis anahtarı (GEMINI_API_KEY) tanımlanmamış.',
          });
          clientWs.close();
          cleanup();
          return;
        }

        const safeVoice = ALLOWED_VOICES.has(String(msg.voiceName || ''))
          ? String(msg.voiceName)
          : 'Kore';
        const sysInstruction = buildSystemInstruction({
          assistantName: String(msg.assistantName || 'Asistan'),
          personaStyle: typeof msg.personaStyle === 'string' ? msg.personaStyle : undefined,
          userContext:
            msg.userContext && typeof msg.userContext === 'object'
              ? (msg.userContext as Record<string, unknown>)
              : {},
          portalSnapshot: msg.portalSnapshot,
          isLive: true,
        });

        try {
          liveSession = await liveAi.live.connect({
            model: 'gemini-4-live',
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: safeVoice },
                },
              },
              systemInstruction: sysInstruction,
              inputAudioTranscription: {},
              outputAudioTranscription: {},
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  safeSend({ type: 'input_transcript', text: content.inputTranscription.text });
                }
                if (content?.outputTranscription?.text) {
                  safeSend({ type: 'output_transcript', text: content.outputTranscription.text });
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend({ type: 'audio', data: part.inlineData.data });
                  }
                }
                if (content?.interrupted) {
                  safeSend({ type: 'interrupted' });
                }
                if (content?.turnComplete) {
                  safeSend({ type: 'turn_complete' });
                }
              },
              onerror: (e: unknown) => {
                const em = e instanceof Error ? e.message : 'Canlı bağlantı hatası';
                safeSend({ type: 'error', message: em });
              },
              onclose: () => {
                safeSend({ type: 'closed' });
              },
            },
          });
          safeSend({ type: 'ready' });
        } catch (err) {
          const mapped = mapGeminiError(err);
          console.error('Live API connect error:', err);
          safeSend({ type: 'error', message: mapped.message });
          clientWs.close();
          cleanup();
        }
        return;
      }

      if (!liveSession) return;

      if (msg.type === 'audio' && typeof msg.data === 'string') {
        try {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {
          // ignore send errors on closing socket
        }
      } else if (msg.type === 'video' && typeof msg.data === 'string') {
        try {
          liveSession.sendRealtimeInput({
            video: { data: msg.data, mimeType: 'image/jpeg' },
          });
        } catch {
          // ignore frame errors on closing socket
        }
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        try {
          liveSession.sendRealtimeInput({ text: msg.text.trim().slice(0, 1000) });
        } catch {
          // ignore
        }
      } else if (msg.type === 'close') {
        cleanup();
        clientWs.close();
      }
    });

    clientWs.on('close', () => {
      clearTimeout(authTimeout);
      cleanup();
    });

    clientWs.on('error', () => {
      clearTimeout(authTimeout);
      cleanup();
    });
  });
}
