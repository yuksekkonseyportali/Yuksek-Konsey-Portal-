import { spawn, spawnSync } from 'child_process';
import crypto from 'crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';

interface VerifiedRequest extends Request {
  uid?: string;
  email?: string;
}

type VerifyMw = (req: VerifiedRequest, res: Response, next: NextFunction) => unknown;

interface AudioSegmentRecord {
  index: number;
  filename: string;
  filePath: string;
  sizeBytes: number;
  durationSec: number;
}

interface AudioSession {
  id: string;
  ownerUid: string;
  dir: string;
  createdAt: number;
  lastAccessAt: number;
  totalUploadBytes: number;
  segments: Map<number, AudioSegmentRecord>;
  mergedPath: string | null;
  mergedSizeBytes: number;
  totalDurationSec: number;
  finalizing: Promise<void> | null;
}

const SESSION_TTL_MS = 45 * 60 * 1000;
const MAX_SESSION_BYTES = 260 * 1024 * 1024;
const MAX_SEGMENTS_PER_SESSION = 40;
const ALLOWED_EXTS = new Set(['webm', 'm4a', 'mp4', 'ogg', 'wav', 'mp3', 'aac']);
const SESSION_ID_RE = /^[a-zA-Z0-9-]{8,64}$/;

const sessions = new Map<string, AudioSession>();

let cachedFfmpegAvailable: boolean | null = null;

export function isFfmpegAvailable(): boolean {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable;
  try {
    const f1 = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    const f2 = spawnSync('ffprobe', ['-version'], { stdio: 'ignore' });
    cachedFfmpegAvailable = f1.status === 0 && f2.status === 0;
  } catch {
    cachedFfmpegAvailable = false;
  }
  return cachedFfmpegAvailable;
}

function removeDirSafe(dirPath: string) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [id, sess] of sessions.entries()) {
    if (now - sess.lastAccessAt > SESSION_TTL_MS) {
      removeDirSafe(sess.dir);
      sessions.delete(id);
    }
  }
}

// Sweep stale temp sessions periodically
const pruneTimer = setInterval(pruneExpiredSessions, 5 * 60 * 1000);
if (typeof pruneTimer.unref === 'function') pruneTimer.unref();

function runProcess(
  cmd: string,
  args: string[],
  options?: { maxStdoutBytes?: number; maxStderrBytes?: number; timeoutMs?: number }
): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const outChunks: Buffer[] = [];
    let outLen = 0;
    const maxOut = options?.maxStdoutBytes ?? 40 * 1024 * 1024;
    const maxErr = options?.maxStderrBytes ?? 2 * 1024 * 1024;
    let errText = '';
    let killed = false;

    const timer = options?.timeoutMs
      ? setTimeout(() => {
          killed = true;
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
          reject(new Error(`${cmd} zaman aşımına uğradı.`));
        }, options.timeoutMs)
      : null;

    proc.stdout.on('data', (chunk: Buffer) => {
      if (outLen + chunk.length <= maxOut) {
        outChunks.push(chunk);
        outLen += chunk.length;
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      if (errText.length < maxErr) {
        errText += chunk.toString('utf8');
      }
    });

    proc.on('error', (err) => {
      if (timer) clearTimeout(timer);
      if (!killed) reject(err);
    });

    proc.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (!killed) {
        resolve({
          code: code ?? -1,
          stdout: Buffer.concat(outChunks),
          stderr: errText,
        });
      }
    });
  });
}

function parseTimeStampToSeconds(raw: string): number {
  const m = raw.match(/(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function probeAudioDurationSec(filePath: string): Promise<number> {
  // 1) Fast metadata probe
  try {
    const res = await runProcess(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { maxStdoutBytes: 1024 * 64, timeoutMs: 30_000 }
    );
    const val = Number.parseFloat(res.stdout.toString('utf8').trim());
    if (Number.isFinite(val) && val > 0.2) {
      return val;
    }
  } catch {
    // fall through to decode duration scan
  }

  // 2) Full decode scan (handles Chrome MediaRecorder WebM files with missing/Infinity duration!)
  try {
    const res = await runProcess(
      'ffmpeg',
      ['-hide_banner', '-i', filePath, '-map', '0:a:0', '-f', 'null', '-'],
      { maxStdoutBytes: 64 * 1024, maxStderrBytes: 4 * 1024 * 1024, timeoutMs: 180_000 }
    );
    const matches = res.stderr.match(/time=\s*(\d+:\d{2}:\d{2}(?:\.\d+)?)/g);
    if (matches && matches.length > 0) {
      const last = matches[matches.length - 1];
      const sec = parseTimeStampToSeconds(last);
      if (Number.isFinite(sec) && sec > 0) return sec;
    }
  } catch {
    // ignore
  }
  return 0;
}

function parseMaxVolumeDb(stderr: string): number | null {
  const m = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/i);
  if (!m) return null;
  if (m[1].toLowerCase() === '-inf') return -100;
  const v = Number.parseFloat(m[1]);
  return Number.isFinite(v) ? v : null;
}

function parseMeanVolumeDb(stderr: string): number | null {
  const m = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/i);
  if (!m) return null;
  if (m[1].toLowerCase() === '-inf') return -100;
  const v = Number.parseFloat(m[1]);
  return Number.isFinite(v) ? v : null;
}

function getOwnedSession(sessionId: string, uid?: string): AudioSession | null {
  if (!SESSION_ID_RE.test(sessionId)) return null;
  const sess = sessions.get(sessionId);
  if (!sess) return null;
  if (!uid || sess.ownerUid !== uid) return null;
  sess.lastAccessAt = Date.now();
  return sess;
}

function formatDurationSlug(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function registerHighCouncilAudioSessionRoutes(
  app: Express,
  verifyFirebaseBearer: VerifyMw,
  deps: {
    transcribeAudioWithFallback: (
      audioB64: string,
      mimeType: string,
      instruction: string,
      opts?: { allowHeliumRetry?: boolean; hasSpeech?: boolean }
    ) => Promise<string>;
    isNoiseTranscript: (text: string) => boolean;
    isRateLimitOrQuotaError: (err: unknown) => boolean;
  }
) {
  // 1) Check server-side full-duration audio capability
  app.get('/api/high-council/audio-session/status', verifyFirebaseBearer, (_req: VerifiedRequest, res: Response) => {
    res.json({ ffmpeg: isFfmpegAvailable() });
  });

  // 2) Create a new temporary audio processing session
  app.post('/api/high-council/audio-session/create', verifyFirebaseBearer, (req: VerifiedRequest, res: Response) => {
    pruneExpiredSessions();
    if (!isFfmpegAvailable()) {
      res.status(503).json({ error: 'Sunucuda ses birleştirme aracı (ffmpeg) bulunmuyor.' });
      return;
    }
    const uid = req.uid || '';
    if (!uid) {
      res.status(401).json({ error: 'Kimlik doğrulaması gerekli.' });
      return;
    }
    const sessionId = crypto.randomUUID();
    const dir = path.join(os.tmpdir(), `hc-audio-${sessionId}`);
    fs.mkdirSync(dir, { recursive: true });
    sessions.set(sessionId, {
      id: sessionId,
      ownerUid: uid,
      dir,
      createdAt: Date.now(),
      lastAccessAt: Date.now(),
      totalUploadBytes: 0,
      segments: new Map(),
      mergedPath: null,
      mergedSizeBytes: 0,
      totalDurationSec: 0,
      finalizing: null,
    });
    res.json({ session_id: sessionId });
  });

  // 3) Upload raw binary audio segment (bypasses JSON base64 overhead & handles up to 30 MB per segment)
  app.post(
    '/api/high-council/audio-session/upload',
    verifyFirebaseBearer,
    express.raw({ type: 'application/octet-stream', limit: '30mb' }),
    async (req: VerifiedRequest, res: Response) => {
      try {
        const sessionId = String(req.query.sessionId || '').trim();
        const sess = getOwnedSession(sessionId, req.uid);
        if (!sess) {
          res.status(404).json({ error: 'Ses oturumu bulunamadı veya süresi doldu.' });
          return;
        }
        const rawIndex = Number.parseInt(String(req.query.index ?? '0'), 10);
        if (!Number.isFinite(rawIndex) || rawIndex < 0 || rawIndex >= MAX_SEGMENTS_PER_SESSION) {
          res.status(400).json({ error: 'Geçersiz ses bölümü sırası.' });
          return;
        }
        const rawExt = String(req.query.ext || 'webm')
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '');
        const safeExt = ALLOWED_EXTS.has(rawExt) ? rawExt : 'webm';
        const body = req.body;
        if (!Buffer.isBuffer(body) || body.length < 100) {
          res.status(400).json({ error: 'Geçerli ses dosyası verisi alınamadı.' });
          return;
        }
        const existingSeg = sess.segments.get(rawIndex);
        const projectedBytes = sess.totalUploadBytes - (existingSeg?.sizeBytes || 0) + body.length;
        if (projectedBytes > MAX_SESSION_BYTES) {
          res.status(413).json({ error: 'Toplam ses dosyası boyutu sınırı aşıyor (260 MB).' });
          return;
        }

        const filename = `seg-${String(rawIndex).padStart(3, '0')}.${safeExt}`;
        const filePath = path.join(sess.dir, filename);
        fs.writeFileSync(filePath, body);

        const durationSec = await probeAudioDurationSec(filePath);
        sess.totalUploadBytes = projectedBytes;
        sess.segments.set(rawIndex, {
          index: rawIndex,
          filename,
          filePath,
          sizeBytes: body.length,
          durationSec,
        });
        // Reset merged output if new segments arrive
        if (sess.mergedPath && fs.existsSync(sess.mergedPath)) {
          try {
            fs.unlinkSync(sess.mergedPath);
          } catch {
            // ignore
          }
        }
        sess.mergedPath = null;
        sess.mergedSizeBytes = 0;
        sess.totalDurationSec = 0;

        res.json({
          index: rawIndex,
          size_bytes: body.length,
          duration_sec: durationSec,
        });
      } catch (err) {
        console.error('audio-session upload error:', err);
        res.status(500).json({ error: 'Ses bölümü sunucuya yüklenemedi.' });
      }
    }
  );

  // 4) Finalize & stitch ALL uploaded segments chronologically into ONE exact-duration, seekable MP3
  app.post('/api/high-council/audio-session/finalize', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const { session_id } = req.body as { session_id?: string };
      const sess = getOwnedSession(String(session_id || ''), req.uid);
      if (!sess) {
        res.status(404).json({ error: 'Ses oturumu bulunamadı veya süresi doldu.' });
        return;
      }
      if (sess.segments.size === 0) {
        res.status(400).json({ error: 'Birleştirilecek ses kaydı bölümü bulunamadı.' });
        return;
      }

      if (sess.finalizing) {
        await sess.finalizing;
      } else if (!sess.mergedPath || !fs.existsSync(sess.mergedPath)) {
        const ordered = Array.from(sess.segments.values()).sort((a, b) => a.index - b.index);
        const mergedPath = path.join(sess.dir, 'merged.mp3');

        sess.finalizing = (async () => {
          const inputArgs: string[] = [];
          const filterParts: string[] = [];
          ordered.forEach((seg, idx) => {
            inputArgs.push('-i', seg.filePath);
            filterParts.push(`[${idx}:a:0]aresample=16000,aformat=sample_fmts=fltp:channel_layouts=mono[a${idx}]`);
          });
          const concatInputs = ordered.map((_, idx) => `[a${idx}]`).join('');
          const filterComplex = `${filterParts.join(';')};${concatInputs}concat=n=${ordered.length}:v=0:a=1[outa]`;

          const resFf = await runProcess(
            'ffmpeg',
            [
              '-y',
              '-hide_banner',
              '-loglevel',
              'error',
              ...inputArgs,
              '-filter_complex',
              filterComplex,
              '-map',
              '[outa]',
              '-c:a',
              'libmp3lame',
              '-b:a',
              '48k',
              '-ar',
              '16000',
              '-ac',
              '1',
              '-write_xing',
              '1',
              mergedPath,
            ],
            { maxStdoutBytes: 64 * 1024, maxStderrBytes: 2 * 1024 * 1024, timeoutMs: 300_000 }
          );

          if (resFf.code !== 0 || !fs.existsSync(mergedPath)) {
            throw new Error(`Ses kayıtları birleştirilemedi: ${resFf.stderr.slice(0, 260)}`);
          }

          const stat = fs.statSync(mergedPath);
          const realDuration = await probeAudioDurationSec(mergedPath);
          const sumSegDuration = ordered.reduce((acc, s) => acc + (s.durationSec || 0), 0);

          sess.mergedPath = mergedPath;
          sess.mergedSizeBytes = stat.size;
          sess.totalDurationSec = realDuration > 0.2 ? realDuration : sumSegDuration;
        })();

        try {
          await sess.finalizing;
        } finally {
          sess.finalizing = null;
        }
      }

      const ordered = Array.from(sess.segments.values()).sort((a, b) => a.index - b.index);
      res.json({
        session_id: sess.id,
        total_duration_sec: sess.totalDurationSec,
        merged_size_bytes: sess.mergedSizeBytes,
        segment_durations: ordered.map((s) => ({
          index: s.index,
          duration_sec: s.durationSec,
          size_bytes: s.sizeBytes,
        })),
      });
    } catch (err) {
      console.error('audio-session finalize error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Ses kayıtları birleştirilirken hata oluştu.',
      });
    }
  });

  // 5) Stream or download the unified, exact-duration merged MP3
  app.get('/api/high-council/audio-session/:sessionId/merged', verifyFirebaseBearer, (req: VerifiedRequest, res: Response) => {
    const sess = getOwnedSession(String(req.params.sessionId || ''), req.uid);
    if (!sess || !sess.mergedPath || !fs.existsSync(sess.mergedPath)) {
      res.status(404).json({ error: 'Birleştirilmiş ses kaydı bulunamadı.' });
      return;
    }
    const stat = fs.statSync(sess.mergedPath);
    const asDownload = String(req.query.download || '') === '1';
    const rawName = String(req.query.filename || 'yuksek-konsey-tam-kayit.mp3')
      .replace(/[^a-zA-Z0-9ğüşıöçĞÜŞİÖÇ._-]+/g, '-')
      .slice(0, 120);
    const finalName = rawName.toLowerCase().endsWith('.mp3') ? rawName : `${rawName}.mp3`;

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('X-Audio-Duration-Sec', String(sess.totalDurationSec.toFixed(2)));
    if (asDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="${finalName}"`);
    }
    fs.createReadStream(sess.mergedPath).pipe(res);
  });

  // 6) Slice an exact time range from the merged recording on disk and transcribe it with speech normalization
  app.post('/api/high-council/audio-session/transcribe-slice', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const {
        session_id,
        start_sec,
        duration_sec,
        title,
        participant_names,
        chunk_label,
      } = req.body as {
        session_id?: string;
        start_sec?: number;
        duration_sec?: number;
        title?: string;
        participant_names?: string[];
        chunk_label?: string;
      };

      const sess = getOwnedSession(String(session_id || ''), req.uid);
      if (!sess || !sess.mergedPath || !fs.existsSync(sess.mergedPath)) {
        res.status(404).json({ error: 'Ses oturumu bulunamadı veya süresi doldu.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Ses yazıya döküm anahtarı tanımlanmamış.' });
        return;
      }

      const startSec = Math.max(0, Number(start_sec || 0));
      const durSec = Math.min(180, Math.max(1, Number(duration_sec || 60)));
      const endSec = Math.min(sess.totalDurationSec || startSec + durSec, startSec + durSec);
      const actualDur = Math.max(0.5, endSec - startSec);

      // Step A: Measure real volume (fast silence check so silent segments don't waste quota or hallucinate)
      const volRes = await runProcess(
        'ffmpeg',
        [
          '-hide_banner',
          '-ss',
          startSec.toFixed(2),
          '-t',
          actualDur.toFixed(2),
          '-i',
          sess.mergedPath,
          '-af',
          'volumedetect',
          '-f',
          'null',
          '-',
        ],
        { maxStdoutBytes: 32 * 1024, maxStderrBytes: 512 * 1024, timeoutMs: 45_000 }
      );
      const maxDb = parseMaxVolumeDb(volRes.stderr);
      const meanDb = parseMeanVolumeDb(volRes.stderr);
      if (maxDb !== null && maxDb < -44) {
        res.json({ text: '', skipped_silence: true, start_sec: startSec, end_sec: endSec });
        return;
      }
      const hasSpeech = (maxDb !== null && maxDb >= -32) || (meanDb !== null && meanDb >= -46);

      // Step B: Extract crisp 16kHz mono WAV slice with highpass + gentle dynamic loudness normalization
      const sliceRes = await runProcess(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          startSec.toFixed(2),
          '-t',
          actualDur.toFixed(2),
          '-i',
          sess.mergedPath,
          '-ac',
          '1',
          '-ar',
          '16000',
          '-af',
          'highpass=f=80,dynaudnorm=f=150:g=15:p=0.9:m=10',
          '-f',
          'wav',
          'pipe:1',
        ],
        { maxStdoutBytes: 12 * 1024 * 1024, timeoutMs: 60_000 }
      );

      if (sliceRes.code !== 0 || sliceRes.stdout.length < 200) {
        res.status(500).json({ error: 'Ses bölümü kesilemedi.' });
        return;
      }

      const audioB64 = sliceRes.stdout.toString('base64');
      const participants = Array.isArray(participant_names) ? participant_names.filter(Boolean).slice(0, 30) : [];
      const rangeLabel = `${formatDurationSlug(startSec)} - ${formatDurationSlug(endSec)}`;
      const instruction = [
        'Bu ses kaydını Türkçe olarak kelimesi kelimesine, eksiksiz ve konuşmacı değişikliklerini koruyarak yazıya dök.',
        ...(title ? [`Toplantı başlığı (yalnızca bağlam): ${title}`] : []),
        `Bölüm: ${chunk_label || rangeLabel}`,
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
        rawText = await deps.transcribeAudioWithFallback(audioB64, 'audio/wav', instruction, {
          allowHeliumRetry: true,
          hasSpeech,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Ses bölümü metne çevrilemedi.';
        console.error('audio-session transcribe-slice failed:', msg);
        res.status(deps.isRateLimitOrQuotaError(err) ? 429 : 502).json({
          error: deps.isRateLimitOrQuotaError(err)
            ? 'Ses yazıya döküm kotası geçici olarak doldu. Lütfen birkaç saniye sonra tekrar deneyin.'
            : `Ses yazıya döküm servisi hatası: ${msg.slice(0, 220)}`,
        });
        return;
      }

      const cleaned = rawText
        .replace(/^\s*["'“”]+|["'“”]+\s*$/g, '')
        .replace(/^(transkript|metin|konuşma|döküm)\s*:\s*/i, '')
        .trim();

      res.json({
        text: deps.isNoiseTranscript(cleaned) ? '' : cleaned,
        skipped_silence: false,
        start_sec: startSec,
        end_sec: endSec,
      });
    } catch (err) {
      console.error('audio-session transcribe-slice error:', err);
      res.status(500).json({ error: 'Ses bölümü işlenirken beklenmeyen hata oluştu.' });
    }
  });

  // 7) Export compact full-duration MP3 clips (24 kbps mono) so AI audio+text editor can listen to the ENTIRE 1h20m+ meeting
  app.post('/api/high-council/audio-session/export-ai-clips', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
    try {
      const { session_id, start_sec, end_sec, clip_seconds } = req.body as {
        session_id?: string;
        start_sec?: number;
        end_sec?: number;
        clip_seconds?: number;
      };
      const sess = getOwnedSession(String(session_id || ''), req.uid);
      if (!sess || !sess.mergedPath || !fs.existsSync(sess.mergedPath)) {
        res.status(404).json({ error: 'Ses oturumu bulunamadı veya süresi doldu.' });
        return;
      }

      const total = Math.max(0.5, sess.totalDurationSec);
      const fromSec = Math.max(0, Math.min(total, Number(start_sec || 0)));
      const toSec = end_sec !== undefined ? Math.max(fromSec + 1, Math.min(total, Number(end_sec))) : total;
      const span = toSec - fromSec;

      // Pick bitrate so even a 2-hour meeting fits comfortably under ~24 MB binary (32 MB base64)
      const targetBitrate = span > 5400 ? '16k' : span > 2400 ? '20k' : '24k';
      const chunkLen = Math.min(1800, Math.max(300, Number(clip_seconds || 1200))); // default 20-min clips
      const clips: Array<{ audio_b64: string; mime_type: string; label: string }> = [];
      let totalB64 = 0;

      for (let t = fromSec; t < toSec; t += chunkLen) {
        const curEnd = Math.min(toSec, t + chunkLen);
        const curDur = curEnd - t;
        if (curDur < 0.5) break;
        const out = await runProcess(
          'ffmpeg',
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-ss',
            t.toFixed(2),
            '-t',
            curDur.toFixed(2),
            '-i',
            sess.mergedPath,
            '-ac',
            '1',
            '-ar',
            '16000',
            '-c:a',
            'libmp3lame',
            '-b:a',
            targetBitrate,
            '-f',
            'mp3',
            'pipe:1',
          ],
          { maxStdoutBytes: 24 * 1024 * 1024, timeoutMs: 180_000 }
        );
        if (out.code !== 0 || out.stdout.length < 200) continue;
        const b64 = out.stdout.toString('base64');
        if (totalB64 + b64.length > 34_000_000) break;
        totalB64 += b64.length;
        clips.push({
          audio_b64: b64,
          mime_type: 'audio/mp3',
          label: `Tam Kayıt (${formatDurationSlug(t)} - ${formatDurationSlug(curEnd)})`,
        });
      }

      res.json({ clips, total_duration_sec: sess.totalDurationSec });
    } catch (err) {
      console.error('audio-session export-ai-clips error:', err);
      res.status(500).json({ error: 'Yapay zeka dinleme parçaları hazırlanamadı.' });
    }
  });

  // 8) Clean up temp files immediately when done
  app.post('/api/high-council/audio-session/cleanup', verifyFirebaseBearer, (req: VerifiedRequest, res: Response) => {
    const { session_id } = req.body as { session_id?: string };
    const sess = getOwnedSession(String(session_id || ''), req.uid);
    if (sess) {
      removeDirSafe(sess.dir);
      sessions.delete(sess.id);
    }
    res.json({ ok: true });
  });
}
