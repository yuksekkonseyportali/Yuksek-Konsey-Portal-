import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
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

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const httpServer = http.createServer(app);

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
