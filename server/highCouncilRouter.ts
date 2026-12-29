import { GoogleGenAI } from '@google/genai';
import type { Express, NextFunction, Request, Response } from 'express';
import type { App as AdminApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import type http from 'http';
import PDFDocument from 'pdfkit';
import { WebSocketServer, type WebSocket } from 'ws';

const GEMINI_HEADERS = { 'User-Agent': 'aistudio-build' };

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: GEMINI_HEADERS },
});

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
  if (
    /^(sessizlik|gürültü|arka plan gürültüsü|nefes|öksürük|müzik|blank audio|silence|noise|inaudible)$/i.test(
      clean.replace(/[\[\]().,!?]/g, '').trim()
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
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const interaction = await audioAi.interactions.create({
            model: 'gemini-3.5-transcribe',
            input: [
              {
                type: 'audio',
                data: audio_b64,
                mime_type: cleanMime,
              },
              {
                type: 'text',
                text: instruction,
              },
            ],
            store: false,
          });
          rawText = String(interaction.output_text || '').trim();
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt === 0) await new Promise((r) => setTimeout(r, 350));
        }
      }
      if (lastErr) {
        console.warn('High council transcribe-turn failed:', lastErr instanceof Error ? lastErr.message : lastErr);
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
