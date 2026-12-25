import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  buildMonthlyPdfBuffer,
  buildSaleFileName,
  buildSingleSalePdfBuffer,
  streamMonthlyZipArchive,
  streamSalesZipArchive,
  type MonthlyArchiveData,
  type SaleExportPayload,
} from './server/pdfExport.ts';
import { registerAssistantRoutes } from './server/assistantRouter.ts';
import { registerHighCouncilRoutes } from './server/highCouncilRouter.ts';

const adminApp =
  getApps()[0] ??
  initializeApp({
    projectId: firebaseConfig.projectId,
  });

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '50mb' }));

interface VerifiedRequest extends Request {
  uid?: string;
  email?: string;
}

async function verifyFirebaseBearer(req: VerifiedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Yetkilendirme belirteci eksik.' });
    return;
  }

  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    req.uid = decoded.uid;
    req.email = decoded.email;
    next();
  } catch {
    res.status(401).json({ error: 'Geçersiz veya süresi dolmuş oturum belirteci.' });
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/export/pdf', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
  try {
    const { archiveData, fileSlug } = req.body as {
      archiveData?: MonthlyArchiveData;
      fileSlug?: string;
    };
    if (!archiveData || typeof archiveData !== 'object') {
      res.status(400).json({ error: 'Arşiv verisi bulunamadı.' });
      return;
    }

    const pdfBuffer = await buildMonthlyPdfBuffer(archiveData);
    const safeSlug = String(fileSlug || archiveData.periodMonth || 'Arsiv').replace(
      /[^a-zA-Z0-9ğüşıöçĞÜŞİÖÇ_-]+/g,
      '_'
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`Yuksek_Konsey_${safeSlug}.pdf`)}`
    );
    res.send(pdfBuffer);
  } catch (err) {
    console.error('PDF export error:', err);
    res.status(500).json({ error: 'PDF belgesi oluşturulurken bir hata oluştu.' });
  }
});

app.post('/api/export/zip', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
  try {
    const { archiveData, attachmentsB64, fileSlug } = req.body as {
      archiveData?: MonthlyArchiveData;
      attachmentsB64?: Record<string, { original_name: string; base64: string }>;
      fileSlug?: string;
    };
    if (!archiveData || typeof archiveData !== 'object') {
      res.status(400).json({ error: 'Arşiv verisi bulunamadı.' });
      return;
    }

    const fileBuffers: Record<string, { original_name: string; buffer: Buffer }> = {};
    if (attachmentsB64 && typeof attachmentsB64 === 'object') {
      for (const [fid, item] of Object.entries(attachmentsB64)) {
        if (!item?.base64) continue;
        fileBuffers[fid] = {
          original_name: String(item.original_name || 'ek_dosya'),
          buffer: Buffer.from(String(item.base64), 'base64'),
        };
      }
    }

    const safeSlug = String(fileSlug || archiveData.periodMonth || 'Arsiv').replace(
      /[^a-zA-Z0-9ğüşıöçĞÜŞİÖÇ_-]+/g,
      '_'
    );
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`Yuksek_Konsey_${safeSlug}.zip`)}`
    );
    await streamMonthlyZipArchive(archiveData, res, safeSlug, fileBuffers);
  } catch (err) {
    console.error('ZIP export error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'ZIP arşivi oluşturulurken bir hata oluştu.' });
    }
  }
});

app.post('/api/export/sale-pdf', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
  try {
    const { sale } = req.body as { sale?: SaleExportPayload };
    if (!sale || typeof sale !== 'object') {
      res.status(400).json({ error: 'Satış kaydı bulunamadı.' });
      return;
    }

    const pdfBuffer = await buildSingleSalePdfBuffer(sale);
    const filename = buildSaleFileName(sale);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
    );
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Single sale PDF export error:', err);
    res.status(500).json({ error: 'Satış belgesi oluşturulurken bir hata oluştu.' });
  }
});

app.post('/api/export/sales-zip', verifyFirebaseBearer, async (req: VerifiedRequest, res: Response) => {
  try {
    const { sales, scopeLabel } = req.body as {
      sales?: SaleExportPayload[];
      scopeLabel?: string;
    };
    if (!Array.isArray(sales) || sales.length === 0) {
      res.status(400).json({ error: 'İndirilecek satış kaydı bulunamadı.' });
      return;
    }
    if (sales.length > 500) {
      res.status(400).json({ error: 'Tek seferde en fazla 500 satış belgesi indirilebilir.' });
      return;
    }

    const safeScope = String(scopeLabel || 'Birim_Satislari').replace(
      /[^a-zA-Z0-9ğüşıöçĞÜŞİÖÇ_-]+/g,
      '_'
    );
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`${safeScope}_Satis_Belgeleri.zip`)}`
    );
    await streamSalesZipArchive(sales, res, safeScope);
  } catch (err) {
    console.error('Sales ZIP export error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Satış belgeleri ZIP arşivi oluşturulurken bir hata oluştu.' });
    }
  }
});

// =========================================================================
// EXTERNAL EXAM APPLICATION INTEGRATION RELAY
// =========================================================================

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const EXAM_INBOX_FILE = path.resolve(DATA_ROOT, 'exam_sync_inbox.json');
if (!EXAM_INBOX_FILE.startsWith(DATA_ROOT + path.sep)) {
  throw new Error('Unsafe exam inbox path configuration.');
}

interface StoredInboxResult {
  external_id: string;
  source_app: string;
  exam_name: string;
  candidate_first_name: string;
  candidate_last_name: string;
  candidate_phone: string;
  candidate_birth_date: string;
  target_council_id: string;
  target_council_name: string;
  target_unit_id: string;
  target_unit_name: string;
  session1_correct: number;
  session1_wrong: number;
  session2_correct: number;
  session2_wrong: number;
  exam_status: string;
  exam_date: string;
  notes: string;
  received_at: string;
}

interface StoredInboxActivity {
  external_id: string;
  source_app: string;
  event_type: string;
  candidate_name: string;
  exam_name: string;
  detail: string;
  occurred_at: string;
  received_at: string;
}

interface ExamSyncInbox {
  results: StoredInboxResult[];
  activities: StoredInboxActivity[];
}

function readExamInbox(): ExamSyncInbox {
  try {
    if (!fs.existsSync(EXAM_INBOX_FILE)) {
      return { results: [], activities: [] };
    }
    const raw = fs.readFileSync(EXAM_INBOX_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ExamSyncInbox>;
    return {
      results: Array.isArray(parsed.results) ? parsed.results : [],
      activities: Array.isArray(parsed.activities) ? parsed.activities : [],
    };
  } catch {
    return { results: [], activities: [] };
  }
}

function writeExamInbox(inbox: ExamSyncInbox): void {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  const tmpFile = `${EXAM_INBOX_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(inbox, null, 2), 'utf8');
  fs.renameSync(tmpFile, EXAM_INBOX_FILE);
}

function safeText(v: unknown, maxLen: number): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function verifySyncSecret(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

app.post('/api/integrations/exam-sync', (req: Request, res: Response) => {
  const expectedSecret = (process.env.EXAM_SYNC_SECRET || '').trim();
  if (!expectedSecret) {
    res.status(503).json({
      error: 'EXAM_SYNC_SECRET henüz tanımlanmamış. Lütfen Secrets panelinden EXAM_SYNC_SECRET ayarlayın.',
    });
    return;
  }

  const providedSecret = String(req.headers['x-exam-sync-secret'] || '').trim();
  if (!verifySyncSecret(providedSecret, expectedSecret)) {
    res.status(401).json({ error: 'Geçersiz entegrasyon anahtarı.' });
    return;
  }

  const body = req.body as {
    source_app?: unknown;
    results?: unknown[];
    activities?: unknown[];
  };
  const sourceApp = safeText(body?.source_app, 100) || 'Harici Sınav Uygulaması';
  const rawResults = Array.isArray(body?.results) ? body.results.slice(0, 200) : [];
  const rawActivities = Array.isArray(body?.activities) ? body.activities.slice(0, 500) : [];

  if (rawResults.length === 0 && rawActivities.length === 0) {
    res.status(400).json({ error: 'Aktarılacak results veya activities dizisi bulunamadı.' });
    return;
  }

  const inbox = readExamInbox();
  const seenResultIds = new Set(inbox.results.map((r) => r.external_id));
  const seenActIds = new Set(inbox.activities.map((a) => a.external_id));
  const nowIso = new Date().toISOString();

  let addedResults = 0;
  for (const item of rawResults) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const firstName = safeText(r.candidate_first_name, 100);
    const lastName = safeText(r.candidate_last_name, 100);
    if (!firstName || !lastName) continue;
    const extId = safeText(r.external_id, 128) || `res_${crypto.randomUUID()}`;
    if (seenResultIds.has(extId)) continue;
    seenResultIds.add(extId);
    inbox.results.push({
      external_id: extId,
      source_app: safeText(r.source_app, 100) || sourceApp,
      exam_name: safeText(r.exam_name, 100) || 'Birim Üyeliği Sınavı',
      candidate_first_name: firstName,
      candidate_last_name: lastName,
      candidate_phone: safeText(r.candidate_phone, 50),
      candidate_birth_date: safeText(r.candidate_birth_date, 30),
      target_council_id: safeText(r.target_council_id, 128),
      target_council_name: safeText(r.target_council_name, 150),
      target_unit_id: safeText(r.target_unit_id, 128),
      target_unit_name: safeText(r.target_unit_name, 150),
      session1_correct: Math.max(0, Math.min(10000, Number(r.session1_correct || 0) || 0)),
      session1_wrong: Math.max(0, Math.min(10000, Number(r.session1_wrong || 0) || 0)),
      session2_correct: Math.max(0, Math.min(10000, Number(r.session2_correct || 0) || 0)),
      session2_wrong: Math.max(0, Math.min(10000, Number(r.session2_wrong || 0) || 0)),
      exam_status: safeText(r.exam_status, 40) || 'Tamamlandı',
      exam_date: safeText(r.exam_date, 30) || nowIso.slice(0, 10),
      notes: safeText(r.notes, 4000),
      received_at: nowIso,
    });
    addedResults += 1;
  }

  let addedActivities = 0;
  for (const item of rawActivities) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    const detail = safeText(a.detail, 2000);
    const eventType = safeText(a.event_type, 100) || 'Sınav Hareketi';
    if (!detail && !eventType) continue;
    const extId = safeText(a.external_id, 128) || `act_${crypto.randomUUID()}`;
    if (seenActIds.has(extId)) continue;
    seenActIds.add(extId);
    inbox.activities.push({
      external_id: extId,
      source_app: safeText(a.source_app, 100) || sourceApp,
      event_type: eventType,
      candidate_name: safeText(a.candidate_name, 150),
      exam_name: safeText(a.exam_name, 150),
      detail: detail || eventType,
      occurred_at: safeText(a.occurred_at, 40) || nowIso,
      received_at: nowIso,
    });
    addedActivities += 1;
  }

  // Keep queue bounded
  inbox.results = inbox.results.slice(-1000);
  inbox.activities = inbox.activities.slice(-2000);
  writeExamInbox(inbox);

  res.json({ ok: true, addedResults, addedActivities });
});

app.get('/api/integrations/exam-inbox', verifyFirebaseBearer, (_req: VerifiedRequest, res: Response) => {
  const inbox = readExamInbox();
  res.json({
    configured: Boolean((process.env.EXAM_SYNC_SECRET || '').trim()),
    webhookPath: '/api/integrations/exam-sync',
    pendingResults: inbox.results,
    pendingActivities: inbox.activities,
  });
});

app.post('/api/integrations/exam-inbox/ack', verifyFirebaseBearer, (req: VerifiedRequest, res: Response) => {
  const body = req.body as { ids?: unknown[] };
  const ackIds = new Set(
    (Array.isArray(body?.ids) ? body.ids : [])
      .map((x) => safeText(x, 128))
      .filter(Boolean)
  );
  if (ackIds.size === 0) {
    res.json({ ok: true, remainingResults: readExamInbox().results.length, remainingActivities: readExamInbox().activities.length });
    return;
  }
  const inbox = readExamInbox();
  inbox.results = inbox.results.filter((r) => !ackIds.has(r.external_id));
  inbox.activities = inbox.activities.filter((a) => !ackIds.has(a.external_id));
  writeExamInbox(inbox);
  res.json({
    ok: true,
    remainingResults: inbox.results.length,
    remainingActivities: inbox.activities.length,
  });
});

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const httpServer = http.createServer(app);
  registerAssistantRoutes(app, httpServer, verifyFirebaseBearer, adminApp);
  registerHighCouncilRoutes(app, httpServer, verifyFirebaseBearer, adminApp);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Portal export & app server running on http://0.0.0.0:${port}`);
  });
}

startServer();
