import 'dotenv/config';
import { ZipArchive } from 'archiver';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { db, initDatabase, UPLOAD_DIR } from './server/db.ts';
import {
  buildMonthlyPdfBuffer,
  collectMonthlyArchiveData,
  streamMonthlyZipArchive,
} from './server/pdfExport.ts';
import {
  authenticateMiddleware,
  canAccessCouncil,
  canAccessUnit,
  canEditUnit,
  canSendDirectives,
  canSendEmergency,
  expireStaleSessions,
  generateSessionToken,
  getUserById,
  hashPassword,
  hashToken,
  isFullViewer,
  isTopExecutive,
  mapUserRow,
  recordHighCouncilLog,
  recordSecurityEvent,
  verifyPassword,
  type AuthRequest,
} from './server/security.ts';
import type { FileAttachment, PortalUser } from './src/types/portal.ts';

initDatabase();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const wsClients = new Map<WebSocket, PortalUser>();

wss.on('connection', (ws, req) => {
  try {
    const reqUrl = new URL(req.url || '/ws', 'http://localhost');
    const token = reqUrl.searchParams.get('token') || '';
    if (!token) {
      ws.close(4001, 'Unauthorized');
      return;
    }
    expireStaleSessions();
    const tokenHash = hashToken(token);
    const session = db
      .prepare(
        `SELECT s.user_id FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.is_active = 1 AND u.is_active = 1 AND u.is_archived = 0`
      )
      .get(tokenHash) as { user_id: number } | undefined;

    if (!session) {
      ws.close(4001, 'Unauthorized');
      return;
    }
    const user = getUserById(session.user_id);
    if (!user) {
      ws.close(4001, 'Unauthorized');
      return;
    }
    wsClients.set(ws, user);
    ws.on('close', () => {
      wsClients.delete(ws);
    });
  } catch {
    ws.close(4000, 'Invalid connection');
  }
});

function broadcastWsAll(event: string, payload: unknown) {
  const message = JSON.stringify({ event, payload });
  for (const [client] of wsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

function broadcastWsToUsers(userIds: number[], event: string, payload: unknown) {
  const targetSet = new Set(userIds);
  const message = JSON.stringify({ event, payload });
  for (const [client, user] of wsClients) {
    if (targetSet.has(user.id) && client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

function notifyUsers(
  userIds: number[],
  category: 'talimat' | 'mesaj' | 'rapor_yanit' | 'acil' | 'gorev' | 'kargo' | 'duyuru',
  title: string,
  body: string,
  linkSection = 'notifications'
) {
  const uniqueIds = [...new Set(userIds)].filter((id) => Number.isFinite(id) && id > 0);
  if (uniqueIds.length === 0) return;
  const insert = db.prepare(
    `INSERT INTO notifications (user_id, category, title, body, link_section) VALUES (?, ?, ?, ?, ?)`
  );
  const tx = db.transaction((ids: number[]) => {
    for (const uid of ids) {
      insert.run(uid, category, title, body, linkSection);
    }
  });
  tx(uniqueIds);
  broadcastWsToUsers(uniqueIds, 'notification:created', { category, title, body, linkSection });
}

function getExecutiveAndHighCouncilIds(): number[] {
  const rows = db
    .prepare(
      `SELECT id FROM users
       WHERE is_active = 1 AND is_archived = 0 AND scope IN ('top_executive', 'high_council')`
    )
    .all() as Array<{ id: number }>;
  return rows.map((r) => r.id);
}

function getUnitStakeholderIds(unitId: number): number[] {
  const unit = db.prepare('SELECT council_id FROM units WHERE id = ?').get(unitId) as
    | { council_id: number }
    | undefined;
  if (!unit) return [];
  const rows = db
    .prepare(
      `SELECT id FROM users
       WHERE is_active = 1 AND is_archived = 0
         AND (unit_id = ? OR (scope = 'council_chair' AND council_id = ?))`
    )
    .all(unitId, unit.council_id) as Array<{ id: number }>;
  return rows.map((r) => r.id);
}

function getCouncilChairIds(councilId: number): number[] {
  const rows = db
    .prepare(
      `SELECT id FROM users
       WHERE is_active = 1 AND is_archived = 0 AND scope = 'council_chair' AND council_id = ?`
    )
    .all(councilId) as Array<{ id: number }>;
  return rows.map((r) => r.id);
}

function getAllActiveUserIds(): number[] {
  const rows = db
    .prepare('SELECT id FROM users WHERE is_active = 1 AND is_archived = 0')
    .all() as Array<{ id: number }>;
  return rows.map((r) => r.id);
}

function parseIds(jsonStr: unknown): number[] {
  try {
    const arr = JSON.parse(String(jsonStr || '[]'));
    if (!Array.isArray(arr)) return [];
    return arr.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

function loadAttachments(ids: number[]): FileAttachment[] {
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(',');
  return db
    .prepare(
      `SELECT id, original_name, mime_type, size_bytes, category, created_at
       FROM files WHERE id IN (${placeholders})`
    )
    .all(...ids) as FileAttachment[];
}

function getUnitById(unitId: number) {
  return db
    .prepare(
      `SELECT u.*, c.name AS council_name
       FROM units u JOIN councils c ON c.id = u.council_id
       WHERE u.id = ?`
    )
    .get(unitId) as
    | {
        id: number;
        council_id: number;
        council_name: string;
        slug: string;
        name: string;
        panel_type: string;
      }
    | undefined;
}

// Multer setup
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024, files: 10 },
});

// =========================================================================
// AUTH & BOOTSTRAP ROUTES
// =========================================================================

app.get('/api/auth/bootstrap-status', (_req, res) => {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  const hasEnvPasscode = Boolean(
    process.env.ADMIN_INITIAL_PASSCODE && process.env.ADMIN_INITIAL_PASSCODE.trim().length > 0
  );
  res.json({
    needsBootstrap: countRow.cnt === 0,
    hasEnvPasscode,
  });
});

app.post('/api/auth/bootstrap', (req, res) => {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  if (countRow.cnt > 0) {
    res.status(403).json({ error: 'İlk yönetici kurulumu zaten tamamlanmış.' });
    return;
  }

  const { username, full_name, password, env_passcode } = req.body as {
    username?: string;
    full_name?: string;
    password?: string;
    env_passcode?: string;
  };

  const configuredEnv = process.env.ADMIN_INITIAL_PASSCODE?.trim();
  if (configuredEnv) {
    if (!env_passcode || env_passcode !== configuredEnv) {
      res.status(403).json({ error: 'Ortam kurulum şifresi (ADMIN_INITIAL_PASSCODE) doğrulanamadı.' });
      return;
    }
  }

  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanName = String(full_name || '').trim();
  const cleanPass = String(password || '');

  if (cleanUser.length < 3 || cleanName.length < 2 || cleanPass.length < 6) {
    res.status(400).json({
      error: 'Kullanıcı adı en az 3, ad soyad en az 2, şifre en az 6 karakter olmalıdır.',
    });
    return;
  }

  const passwordHash = hashPassword(cleanPass);
  const info = db
    .prepare(
      `INSERT INTO users (
         username, full_name, password_hash, role_key, role_title, scope,
         council_id, unit_id, custom_title, permissions_json, is_active, is_archived
       ) VALUES (?, ?, ?, 'queen', 'Cadıların Kraliçesi', 'top_executive', NULL, NULL, 'Cadıların Kraliçesi', '["*"]', 1, 0)`
    )
    .run(cleanUser, cleanName, passwordHash);

  const user = getUserById(Number(info.lastInsertRowid))!;
  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  db.prepare(
    `INSERT INTO sessions (user_id, token_hash, user_agent, ip_address)
     VALUES (?, ?, ?, ?)`
  ).run(user.id, tokenHash, String(req.headers['user-agent'] || ''), String(req.ip || ''));
  db.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).run(user.id);

  recordHighCouncilLog({
    actor: user,
    actionType: 'Sistem İlk Kurulumu',
    description: `${user.full_name} (@${user.username}) Cadıların Kraliçesi olarak ana yönetici hesabını oluşturdu.`,
  });

  res.json({ token: rawToken, user });
});

app.post('/api/auth/login', (req, res) => {
  expireStaleSessions();
  const { username, password } = req.body as { username?: string; password?: string };
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanPass = String(password || '');

  if (!cleanUser || !cleanPass) {
    res.status(400).json({ error: 'Kullanıcı adı ve şifre zorunludur.' });
    return;
  }

  const row = db
    .prepare(
      `SELECT u.*, c.name AS council_name, un.name AS unit_name, un.slug AS unit_slug
       FROM users u
       LEFT JOIN councils c ON c.id = u.council_id
       LEFT JOIN units un ON un.id = u.unit_id
       WHERE u.username = ?`
    )
    .get(cleanUser) as (Record<string, unknown> & { password_hash: string }) | undefined;

  if (!row || !verifyPassword(cleanPass, row.password_hash)) {
    recordSecurityEvent(
      'BASARISIZ_GIRIS',
      `Hatalı giriş denemesi: ${cleanUser}`,
      row ? { id: Number(row.id), username: cleanUser } : { username: cleanUser },
      String(req.ip || '')
    );
    res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
    return;
  }

  if (!Number(row.is_active) || Number(row.is_archived)) {
    recordSecurityEvent(
      'PASIF_HESAP_GIRIS_DENEMESI',
      `Pasif veya arşivlenmiş hesapla giriş denemesi: ${cleanUser}`,
      { id: Number(row.id), username: cleanUser },
      String(req.ip || '')
    );
    res.status(403).json({ error: 'Hesabınız pasif veya arşivlenmiş. Yöneticinizle iletişime geçin.' });
    return;
  }

  const activeSession = db
    .prepare(`SELECT id, last_seen_at FROM sessions WHERE user_id = ? AND is_active = 1`)
    .get(Number(row.id)) as { id: number; last_seen_at: string } | undefined;

  if (activeSession) {
    recordSecurityEvent(
      'ESZAMANLI_OTURUM_ENGELLENDI',
      `Aynı hesapla ikinci oturum girişi engellendi: ${cleanUser}`,
      { id: Number(row.id), username: cleanUser },
      String(req.ip || '')
    );
    res.status(409).json({
      error:
        'Bu hesapta şu anda aktif bir oturum bulunmaktadır. Güvenlik politikası gereği aynı hesapla birden fazla kişinin eşzamanlı giriş yapması engellenmiştir.',
    });
    return;
  }

  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  db.prepare(
    `INSERT INTO sessions (user_id, token_hash, user_agent, ip_address)
     VALUES (?, ?, ?, ?)`
  ).run(Number(row.id), tokenHash, String(req.headers['user-agent'] || ''), String(req.ip || ''));
  db.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).run(Number(row.id));

  const user = mapUserRow(row);
  recordHighCouncilLog({
    actor: user,
    actionType: 'Oturum Açma',
    description: `${user.full_name} (@${user.username}) portala giriş yaptı.`,
  });

  res.json({ token: rawToken, user });
});

app.post('/api/auth/forgot-password', (req, res) => {
  const { username, note } = req.body as { username?: string; note?: string };
  const cleanUser = String(username || '').trim().toLowerCase();
  if (!cleanUser) {
    res.status(400).json({ error: 'Kullanıcı adınızı girin.' });
    return;
  }

  const targetUser = db
    .prepare('SELECT id, username, full_name FROM users WHERE username = ?')
    .get(cleanUser) as { id: number; username: string; full_name: string } | undefined;

  db.prepare(
    `INSERT INTO password_reset_requests (username, note, status)
     VALUES (?, ?, 'bekliyor')`
  ).run(cleanUser, String(note || '').trim());

  if (targetUser) {
    const execs = db
      .prepare(`SELECT id FROM users WHERE is_active = 1 AND is_archived = 0 AND scope = 'top_executive'`)
      .all() as Array<{ id: number }>;
    notifyUsers(
      execs.map((e) => e.id),
      'duyuru',
      'Şifre Sıfırlama Talebi',
      `${targetUser.full_name} (@${targetUser.username}) şifre sıfırlama talebinde bulundu.`,
      'admin'
    );
  }

  recordSecurityEvent(
    'SIFRE_SIFIRLAMA_TALEBI',
    `Şifre sıfırlama talebi oluşturuldu: ${cleanUser}`,
    targetUser ? { id: targetUser.id, username: cleanUser } : { username: cleanUser },
    String(req.ip || '')
  );

  res.json({
    ok: true,
    message:
      'Talebiniz üst yönetime iletildi. Yönetici panelinden geçici şifreniz tanımlandığında giriş yapabilirsiniz.',
  });
});

app.post('/api/auth/logout', authenticateMiddleware, (req: AuthRequest, res) => {
  if (req.sessionTokenHash) {
    db.prepare(`UPDATE sessions SET is_active = 0 WHERE token_hash = ?`).run(req.sessionTokenHash);
  }
  if (req.user) {
    recordHighCouncilLog({
      actor: req.user,
      actionType: 'Oturum Kapatma',
      description: `${req.user.full_name} (@${req.user.username}) güvenli çıkış yaptı.`,
    });
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', authenticateMiddleware, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

app.post('/api/auth/change-password', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const { current_password, new_password } = req.body as {
    current_password?: string;
    new_password?: string;
  };
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as {
    password_hash: string;
  };
  if (!current_password || !verifyPassword(current_password, row.password_hash)) {
    res.status(400).json({ error: 'Mevcut şifre doğrulanamadı.' });
    return;
  }
  if (!new_password || new_password.length < 6) {
    res.status(400).json({ error: 'Yeni şifre en az 6 karakter olmalıdır.' });
    return;
  }
  db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`).run(
    hashPassword(new_password),
    user.id
  );
  recordHighCouncilLog({
    actor: user,
    actionType: 'Şifre Değişikliği',
    description: `${user.full_name} hesap şifresini güncelledi.`,
  });
  res.json({ ok: true, user: getUserById(user.id) });
});

// =========================================================================
// STRUCTURE: COUNCILS, UNITS, ROLES, USERS DIRECTORY
// =========================================================================

app.get('/api/structure', authenticateMiddleware, (req: AuthRequest, res) => {
  const councils = db.prepare('SELECT * FROM councils WHERE is_active = 1 ORDER BY id ASC').all();
  const units = db
    .prepare(
      `SELECT u.*, c.name AS council_name
       FROM units u JOIN councils c ON c.id = u.council_id
       WHERE u.is_active = 1 ORDER BY u.council_id ASC, u.id ASC`
    )
    .all();
  const roleDefs = db.prepare('SELECT * FROM role_definitions ORDER BY id ASC').all() as Array<
    Record<string, unknown>
  >;
  const roles = roleDefs.map((r) => ({
    ...r,
    permissions: (() => {
      try {
        return JSON.parse(String(r.permissions_json || '[]'));
      } catch {
        return [];
      }
    })(),
  }));

  // Safe directory for task assignment & messaging
  const directory = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role_key, u.role_title, u.scope,
              u.council_id, c.name AS council_name, u.unit_id, un.name AS unit_name, u.custom_title
       FROM users u
       LEFT JOIN councils c ON c.id = u.council_id
       LEFT JOIN units un ON un.id = u.unit_id
       WHERE u.is_active = 1 AND u.is_archived = 0
       ORDER BY u.id ASC`
    )
    .all();

  res.json({ councils, units, roles, directory, me: req.user });
});

// =========================================================================
// FILE UPLOAD & SECURE DOWNLOAD
// =========================================================================

app.post(
  '/api/files/upload',
  authenticateMiddleware,
  upload.array('files', 10),
  (req: AuthRequest, res) => {
    const user = req.user!;
    const uploadedFiles = (req.files as Express.Multer.File[]) || [];
    if (!uploadedFiles.length) {
      res.status(400).json({ error: 'Yüklenecek dosya seçilmedi.' });
      return;
    }

    const category = String(req.body.category || 'belge');
    const visibility = String(req.body.visibility || 'unit');
    const councilId = req.body.council_id ? Number(req.body.council_id) : user.council_id;
    const unitId = req.body.unit_id ? Number(req.body.unit_id) : user.unit_id;

    const insert = db.prepare(
      `INSERT INTO files (stored_name, original_name, mime_type, size_bytes, category, uploader_id, council_id, unit_id, visibility)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const saved: FileAttachment[] = [];
    for (const f of uploadedFiles) {
      const safeOriginal = Buffer.from(f.originalname, 'latin1').toString('utf8');
      const info = insert.run(
        f.filename,
        safeOriginal || f.originalname,
        f.mimetype || 'application/octet-stream',
        f.size,
        category,
        user.id,
        councilId ?? null,
        unitId ?? null,
        visibility
      );
      saved.push(
        db
          .prepare(
            'SELECT id, original_name, mime_type, size_bytes, category, created_at FROM files WHERE id = ?'
          )
          .get(Number(info.lastInsertRowid)) as FileAttachment
      );
    }

    recordHighCouncilLog({
      actor: user,
      actionType: 'Dosya Yükleme',
      description: `${saved.length} dosya yüklendi: ${saved.map((s) => s.original_name).join(', ')}`,
      attachmentIds: saved.map((s) => s.id),
    });

    res.json({ files: saved });
  }
);

function userCanAccessFile(user: PortalUser, fileId: number): boolean {
  if (isFullViewer(user)) return true;
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId) as
    | {
        id: number;
        uploader_id: number | null;
        council_id: number | null;
        unit_id: number | null;
        visibility: string;
      }
    | undefined;
  if (!file) return false;
  if (file.uploader_id === user.id) return true;
  if (file.visibility === 'all') return true;
  if (file.unit_id && canAccessUnit(user, file.unit_id, file.council_id)) return true;
  if (file.visibility === 'council' && file.council_id && canAccessCouncil(user, file.council_id)) {
    return true;
  }

  // Check if attached to a directive, correspondence, task, or emergency visible to this user
  const idToken = String(fileId);
  const activeEmergency = db
    .prepare(`SELECT attachment_ids_json FROM emergency_broadcasts`)
    .all() as Array<{ attachment_ids_json: string }>;
  for (const em of activeEmergency) {
    if (parseIds(em.attachment_ids_json).includes(Number(idToken))) return true;
  }

  const directives = db
    .prepare(
      `SELECT target_type, target_council_id, target_unit_id, sender_id, attachment_ids_json
       FROM directives`
    )
    .all() as Array<{
    target_type: string;
    target_council_id: number | null;
    target_unit_id: number | null;
    sender_id: number;
    attachment_ids_json: string;
  }>;
  for (const d of directives) {
    if (!parseIds(d.attachment_ids_json).includes(fileId)) continue;
    if (d.sender_id === user.id) return true;
    if (d.target_type === 'council' && d.target_council_id && canAccessCouncil(user, d.target_council_id)) {
      return true;
    }
    if (d.target_type === 'unit' && d.target_unit_id && canAccessUnit(user, d.target_unit_id)) {
      return true;
    }
  }

  const messages = db
    .prepare(
      `SELECT sender_id, recipient_council_id, attachment_ids_json FROM correspondence`
    )
    .all() as Array<{
    sender_id: number;
    recipient_council_id: number;
    attachment_ids_json: string;
  }>;
  for (const m of messages) {
    if (!parseIds(m.attachment_ids_json).includes(fileId)) continue;
    if (m.sender_id === user.id || canAccessCouncil(user, m.recipient_council_id)) return true;
  }

  const tasks = db
    .prepare(
      `SELECT assignee_user_id, created_by_id, council_id, unit_id, attachment_ids_json FROM tasks`
    )
    .all() as Array<{
    assignee_user_id: number;
    created_by_id: number;
    council_id: number | null;
    unit_id: number | null;
    attachment_ids_json: string;
  }>;
  for (const t of tasks) {
    if (!parseIds(t.attachment_ids_json).includes(fileId)) continue;
    if (
      t.assignee_user_id === user.id ||
      t.created_by_id === user.id ||
      (t.unit_id && canAccessUnit(user, t.unit_id, t.council_id)) ||
      (t.council_id && canAccessCouncil(user, t.council_id))
    ) {
      return true;
    }
  }

  // Audit reports & minutes between Denetim & İcra
  if (user.unit_slug === 'denetim-birimi' || user.unit_slug === 'icra-birimi') {
    const reports = db
      .prepare('SELECT attachment_ids_json FROM audit_reports')
      .all() as Array<{ attachment_ids_json: string }>;
    for (const r of reports) {
      if (parseIds(r.attachment_ids_json).includes(fileId)) return true;
    }
    const mins = db
      .prepare('SELECT attachment_ids_json FROM audit_minutes')
      .all() as Array<{ attachment_ids_json: string }>;
    for (const m of mins) {
      if (parseIds(m.attachment_ids_json).includes(fileId)) return true;
    }
  }

  // Intelligence forwarded to Güvenlik ve Kriz Yönetim Birimi
  if (user.unit_slug === 'guvenlik-ve-kriz') {
    const intel = db
      .prepare('SELECT attachment_ids_json FROM intelligence_reports WHERE sent_to_crisis_unit = 1')
      .all() as Array<{ attachment_ids_json: string }>;
    for (const r of intel) {
      if (parseIds(r.attachment_ids_json).includes(fileId)) return true;
    }
  }

  return false;
}

app.get('/api/files/:id/download', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const fileId = Number(req.params.id);
  if (!Number.isInteger(fileId) || fileId <= 0) {
    res.status(400).json({ error: 'Geçersiz dosya kimliği.' });
    return;
  }

  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId) as
    | {
        id: number;
        stored_name: string;
        original_name: string;
        mime_type: string;
      }
    | undefined;

  if (!file) {
    res.status(404).json({ error: 'Dosya bulunamadı.' });
    return;
  }

  if (!userCanAccessFile(user, fileId)) {
    recordSecurityEvent(
      'YETKISIZ_DOSYA_ERISIM_DENEMESI',
      `Yetkisiz dosya erişim denemesi: Dosya #${fileId} (${file.original_name})`,
      { id: user.id, username: user.username },
      String(req.ip || '')
    );
    res.status(403).json({ error: 'Bu dosyaya erişim yetkiniz bulunmamaktadır.' });
    return;
  }

  const resolvedPath = path.resolve(UPLOAD_DIR, file.stored_name);
  if (!resolvedPath.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: 'Dosya sunucu diskinde bulunamadı.' });
    return;
  }

  res.setHeader('Content-Type', file.mime_type || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(file.original_name)}`
  );
  fs.createReadStream(resolvedPath).pipe(res);
});

// =========================================================================
// ADMIN PANEL (TOP EXECUTIVES ONLY FOR MUTATIONS; HIGH COUNCIL CAN VIEW)
// =========================================================================

app.get('/api/admin/users', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isFullViewer(user)) {
    recordSecurityEvent(
      'YETKISIZ_YONETIM_ERISIMI',
      `Kullanıcı listesine yetkisiz erişim denemesi`,
      { id: user.id, username: user.username },
      String(req.ip || '')
    );
    res.status(403).json({ error: 'Bu alana yalnızca üst yönetim erişebilir.' });
    return;
  }

  expireStaleSessions();
  const rows = db
    .prepare(
      `SELECT u.*, c.name AS council_name, un.name AS unit_name, un.slug AS unit_slug,
              EXISTS(SELECT 1 FROM sessions s WHERE s.user_id = u.id AND s.is_active = 1) AS has_active_session
       FROM users u
       LEFT JOIN councils c ON c.id = u.council_id
       LEFT JOIN units un ON un.id = u.unit_id
       ORDER BY u.is_archived ASC, u.id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  res.json({ users: rows.map(mapUserRow) });
});

app.post('/api/admin/users', authenticateMiddleware, (req: AuthRequest, res) => {
  const actor = req.user!;
  if (!isTopExecutive(actor)) {
    recordSecurityEvent(
      'YETKISIZ_KULLANICI_OLUSTURMA',
      'Yetkisiz kullanıcı oluşturma denemesi',
      { id: actor.id, username: actor.username },
      String(req.ip || '')
    );
    res.status(403).json({ error: 'Yeni yetkili oluşturma yetkisi yalnızca Üst Yönetime aittir.' });
    return;
  }

  const {
    username,
    full_name,
    password,
    role_key,
    council_id,
    unit_id,
    custom_title,
    permissions,
    must_change_password,
  } = req.body as {
    username?: string;
    full_name?: string;
    password?: string;
    role_key?: string;
    council_id?: number | null;
    unit_id?: number | null;
    custom_title?: string;
    permissions?: string[];
    must_change_password?: boolean;
  };

  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanName = String(full_name || '').trim();
  const cleanPass = String(password || '');

  if (cleanUser.length < 3 || cleanName.length < 2 || cleanPass.length < 6) {
    res.status(400).json({
      error: 'Kullanıcı adı en az 3, ad soyad en az 2, şifre en az 6 karakter olmalıdır.',
    });
    return;
  }

  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUser);
  if (exists) {
    res.status(409).json({ error: 'Bu kullanıcı adı zaten kayıtlı.' });
    return;
  }

  const roleDef = db
    .prepare('SELECT * FROM role_definitions WHERE role_key = ?')
    .get(String(role_key || '')) as
    | {
        role_key: string;
        title: string;
        scope: string;
        council_id: number | null;
        unit_id: number | null;
        permissions_json: string;
      }
    | undefined;

  if (!roleDef) {
    res.status(400).json({ error: 'Geçersiz rol seçimi.' });
    return;
  }

  const resolvedUnitId = unit_id ?? roleDef.unit_id ?? null;
  let resolvedCouncilId = council_id ?? roleDef.council_id ?? null;
  if (resolvedUnitId && !resolvedCouncilId) {
    const u = getUnitById(resolvedUnitId);
    if (u) resolvedCouncilId = u.council_id;
  }

  const permsJson = JSON.stringify(
    Array.isArray(permissions) && permissions.length > 0
      ? permissions
      : JSON.parse(roleDef.permissions_json || '[]')
  );

  const info = db
    .prepare(
      `INSERT INTO users (
         username, full_name, password_hash, role_key, role_title, scope,
         council_id, unit_id, custom_title, permissions_json, is_active, is_archived, must_change_password
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
    )
    .run(
      cleanUser,
      cleanName,
      hashPassword(cleanPass),
      roleDef.role_key,
      roleDef.title,
      roleDef.scope,
      resolvedCouncilId,
      resolvedUnitId,
      String(custom_title || roleDef.title).trim(),
      permsJson,
      must_change_password ? 1 : 0
    );

  const created = getUserById(Number(info.lastInsertRowid))!;
  recordHighCouncilLog({
    actor,
    actionType: 'Yeni Yetkili Oluşturuldu',
    description: `${created.full_name} (@${created.username}) — Rol: ${created.custom_title || created.role_title}`,
    councilName: created.council_name || 'Üst Yönetim',
    unitName: created.unit_name || 'Merkez',
    relatedEntityType: 'user',
    relatedEntityId: created.id,
  });

  res.json({ user: created });
});

app.patch('/api/admin/users/:id', authenticateMiddleware, (req: AuthRequest, res) => {
  const actor = req.user!;
  if (!isTopExecutive(actor)) {
    res.status(403).json({ error: 'Kullanıcı güncelleme yetkiniz yok.' });
    return;
  }

  const targetId = Number(req.params.id);
  const existing = getUserById(targetId);
  if (!existing) {
    res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    return;
  }

  const {
    full_name,
    role_key,
    council_id,
    unit_id,
    custom_title,
    permissions,
    is_active,
    is_archived,
    reset_password,
  } = req.body as {
    full_name?: string;
    role_key?: string;
    council_id?: number | null;
    unit_id?: number | null;
    custom_title?: string;
    permissions?: string[];
    is_active?: number;
    is_archived?: number;
    reset_password?: string;
  };

  let roleTitle = existing.role_title;
  let scope = existing.scope;
  let nextRoleKey = existing.role_key;
  let nextCouncilId = council_id !== undefined ? council_id : existing.council_id;
  let nextUnitId = unit_id !== undefined ? unit_id : existing.unit_id;

  if (role_key && role_key !== existing.role_key) {
    const roleDef = db
      .prepare('SELECT * FROM role_definitions WHERE role_key = ?')
      .get(role_key) as
      | {
          role_key: string;
          title: string;
          scope: string;
          council_id: number | null;
          unit_id: number | null;
        }
      | undefined;
    if (!roleDef) {
      res.status(400).json({ error: 'Geçersiz rol.' });
      return;
    }
    nextRoleKey = roleDef.role_key;
    roleTitle = roleDef.title;
    scope = roleDef.scope as PortalUser['scope'];
    if (council_id === undefined) nextCouncilId = roleDef.council_id;
    if (unit_id === undefined) nextUnitId = roleDef.unit_id;
  }

  if (nextUnitId && !nextCouncilId) {
    const u = getUnitById(nextUnitId);
    if (u) nextCouncilId = u.council_id;
  }

  const nextActive = is_active !== undefined ? Number(Boolean(is_active)) : existing.is_active;
  const nextArchived =
    is_archived !== undefined ? Number(Boolean(is_archived)) : existing.is_archived;

  // Prevent self-deactivation/archiving
  if (targetId === actor.id && (!nextActive || nextArchived)) {
    res.status(400).json({ error: 'Kendi aktif yönetici hesabınızı pasifleştiremezsiniz.' });
    return;
  }

  db.prepare(
    `UPDATE users
     SET full_name = ?, role_key = ?, role_title = ?, scope = ?,
         council_id = ?, unit_id = ?, custom_title = ?, permissions_json = ?,
         is_active = ?, is_archived = ?
     WHERE id = ?`
  ).run(
    full_name ? String(full_name).trim() : existing.full_name,
    nextRoleKey,
    roleTitle,
    scope,
    nextCouncilId ?? null,
    nextUnitId ?? null,
    custom_title !== undefined ? String(custom_title).trim() : existing.custom_title,
    JSON.stringify(Array.isArray(permissions) ? permissions : existing.permissions),
    nextActive,
    nextArchived,
    targetId
  );

  if (reset_password && reset_password.trim().length >= 6) {
    db.prepare(
      `UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?`
    ).run(hashPassword(reset_password.trim()), targetId);
    db.prepare(
      `UPDATE password_reset_requests
       SET status = 'tamamlandi', resolved_by_name = ?, resolved_at = datetime('now')
       WHERE username = ? AND status = 'bekliyor'`
    ).run(actor.full_name, existing.username);
  }

  if (!nextActive || nextArchived) {
    db.prepare(`UPDATE sessions SET is_active = 0 WHERE user_id = ?`).run(targetId);
  }

  const updated = getUserById(targetId)!;
  recordHighCouncilLog({
    actor,
    actionType: 'Kullanıcı Yetki/Durum Güncelleme',
    description: `${updated.full_name} (@${updated.username}) güncellendi. Aktif: ${updated.is_active ? 'Evet' : 'Hayır'}, Arşiv: ${updated.is_archived ? 'Evet' : 'Hayır'}`,
    relatedEntityType: 'user',
    relatedEntityId: updated.id,
  });

  res.json({ user: updated });
});

app.post(
  '/api/admin/users/:id/terminate-session',
  authenticateMiddleware,
  (req: AuthRequest, res) => {
    const actor = req.user!;
    if (!isTopExecutive(actor)) {
      res.status(403).json({ error: 'Oturum sonlandırma yetkiniz yok.' });
      return;
    }
    const targetId = Number(req.params.id);
    db.prepare(`UPDATE sessions SET is_active = 0 WHERE user_id = ?`).run(targetId);
    const target = getUserById(targetId);
    recordHighCouncilLog({
      actor,
      actionType: 'Oturum Sonlandırma',
      description: `${target?.full_name || targetId} kullanıcısının aktif oturumu yönetici tarafından sonlandırıldı.`,
      relatedEntityType: 'user',
      relatedEntityId: targetId,
    });
    res.json({ ok: true });
  }
);

app.post('/api/admin/councils', authenticateMiddleware, (req: AuthRequest, res) => {
  const actor = req.user!;
  if (!isTopExecutive(actor)) {
    res.status(403).json({ error: 'Yeni kurul ekleme yetkisi yalnızca Üst Yönetime aittir.' });
    return;
  }
  const { name, chair_role_title, description } = req.body as {
    name?: string;
    chair_role_title?: string;
    description?: string;
  };
  const cleanName = String(name || '').trim();
  if (cleanName.length < 3) {
    res.status(400).json({ error: 'Kurul adı en az 3 karakter olmalıdır.' });
    return;
  }
  const slug = cleanName
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

  const chairTitle = String(chair_role_title || `${cleanName} Başkanı`).trim();
  const info = db
    .prepare(
      `INSERT INTO councils (slug, name, chair_role_title, description) VALUES (?, ?, ?, ?)`
    )
    .run(slug, cleanName, chairTitle, String(description || '').trim());

  const councilId = Number(info.lastInsertRowid);
  db.prepare(
    `INSERT OR IGNORE INTO role_definitions (role_key, title, scope, council_id, unit_id, permissions_json, is_system)
     VALUES (?, ?, 'council_chair', ?, NULL, '["council_manage","correspondence","directives","tasks"]', 0)`
  ).run(`chair:${slug}`, chairTitle, councilId);

  recordHighCouncilLog({
    actor,
    actionType: 'Yeni Kurul Eklendi',
    description: `${cleanName} kurulu ve başkanlık rolü oluşturuldu.`,
    relatedEntityType: 'council',
    relatedEntityId: councilId,
  });

  res.json({ council: db.prepare('SELECT * FROM councils WHERE id = ?').get(councilId) });
});

app.post('/api/admin/units', authenticateMiddleware, (req: AuthRequest, res) => {
  const actor = req.user!;
  if (!isTopExecutive(actor)) {
    res.status(403).json({ error: 'Yeni birim ekleme yetkisi yalnızca Üst Yönetime aittir.' });
    return;
  }
  const { council_id, name, head_role_title, panel_type, description } = req.body as {
    council_id?: number;
    name?: string;
    head_role_title?: string;
    panel_type?: string;
    description?: string;
  };
  const cleanName = String(name || '').trim();
  if (!council_id || cleanName.length < 3) {
    res.status(400).json({ error: 'Kurul ve en az 3 karakterlik birim adı zorunludur.' });
    return;
  }
  const slug = cleanName
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

  const headTitle = String(head_role_title || `${cleanName} Birim Başkanı`).trim();
  const info = db
    .prepare(
      `INSERT INTO units (council_id, slug, name, head_role_title, panel_type, description)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(council_id),
      slug,
      cleanName,
      headTitle,
      String(panel_type || 'advisory'),
      String(description || '').trim()
    );

  const unitId = Number(info.lastInsertRowid);
  db.prepare(
    `INSERT OR IGNORE INTO role_definitions (role_key, title, scope, council_id, unit_id, permissions_json, is_system)
     VALUES (?, ?, 'unit_head', ?, ?, '["unit_manage","correspondence_to_chair"]', 0)`
  ).run(`unit:${slug}`, headTitle, Number(council_id), unitId);

  recordHighCouncilLog({
    actor,
    actionType: 'Yeni Birim Eklendi',
    description: `${cleanName} birimi oluşturuldu.`,
    relatedEntityType: 'unit',
    relatedEntityId: unitId,
  });

  res.json({ unit: getUnitById(unitId) });
});

app.post('/api/admin/roles', authenticateMiddleware, (req: AuthRequest, res) => {
  const actor = req.user!;
  if (!isTopExecutive(actor)) {
    res.status(403).json({ error: 'Rol ekleme yetkiniz yok.' });
    return;
  }
  const { title, scope, council_id, unit_id, permissions } = req.body as {
    title?: string;
    scope?: string;
    council_id?: number | null;
    unit_id?: number | null;
    permissions?: string[];
  };
  const cleanTitle = String(title || '').trim();
  if (cleanTitle.length < 2) {
    res.status(400).json({ error: 'Rol unvanı zorunludur.' });
    return;
  }
  const roleKey = `custom:${Date.now()}`;
  db.prepare(
    `INSERT INTO role_definitions (role_key, title, scope, council_id, unit_id, permissions_json, is_system)
     VALUES (?, ?, ?, ?, ?, ?, 0)`
  ).run(
    roleKey,
    cleanTitle,
    scope || 'unit_head',
    council_id ?? null,
    unit_id ?? null,
    JSON.stringify(Array.isArray(permissions) ? permissions : [])
  );
  recordHighCouncilLog({
    actor,
    actionType: 'Yeni Rol Tanımlandı',
    description: `Yeni rol eklendi: ${cleanTitle}`,
  });
  res.json({ ok: true, role_key: roleKey });
});

app.get('/api/admin/overview', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isFullViewer(user)) {
    res.status(403).json({ error: 'Bu alana yalnızca üst yönetim erişebilir.' });
    return;
  }

  const resetRequests = db
    .prepare('SELECT * FROM password_reset_requests ORDER BY id DESC LIMIT 50')
    .all();
  const securityEvents = db
    .prepare('SELECT * FROM security_events ORDER BY id DESC LIMIT 100')
    .all();

  const stats = {
    totalUsers: (db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_archived = 0').get() as { c: number }).c,
    activeUsers: (db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_active = 1 AND is_archived = 0').get() as { c: number }).c,
    activeSessions: (db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE is_active = 1').get() as { c: number }).c,
    totalCouncils: (db.prepare('SELECT COUNT(*) AS c FROM councils WHERE is_active = 1').get() as { c: number }).c,
    totalUnits: (db.prepare('SELECT COUNT(*) AS c FROM units WHERE is_active = 1').get() as { c: number }).c,
    totalDevelopments: (db.prepare('SELECT COUNT(*) AS c FROM developments').get() as { c: number }).c,
    totalSales: (db.prepare('SELECT COUNT(*) AS c FROM sales').get() as { c: number }).c,
    totalReports: (db.prepare('SELECT COUNT(*) AS c FROM audit_reports').get() as { c: number }).c,
    totalTasks: (db.prepare('SELECT COUNT(*) AS c FROM tasks').get() as { c: number }).c,
    totalArchiveDocs: (db.prepare('SELECT COUNT(*) AS c FROM archive_documents WHERE is_archived = 0').get() as { c: number }).c,
  };

  res.json({ stats, resetRequests, securityEvents });
});

app.get('/api/admin/backup', authenticateMiddleware, async (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isTopExecutive(user)) {
    res.status(403).json({ error: 'Yedek alma yetkisi yalnızca Üst Yönetime aittir.' });
    return;
  }

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const tmpDb = path.resolve(process.cwd(), 'data', `backup-${stamp}.db`);
  try {
    await db.backup(tmpDb);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="TheWitchesPortal_Yedek_${stamp}.zip"`
    );
    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.pipe(res);
    archive.file(tmpDb, { name: 'witches_portal.db' });
    if (fs.existsSync(UPLOAD_DIR)) {
      archive.directory(UPLOAD_DIR, 'uploads');
    }
    await archive.finalize();
    recordHighCouncilLog({
      actor: user,
      actionType: 'Sistem Yedeği Alındı',
      description: `${user.full_name} tam veritabanı ve dosya yedeği indirdi.`,
    });
  } finally {
    if (fs.existsSync(tmpDb)) {
      fs.unlinkSync(tmpDb);
    }
  }
});

// =========================================================================
// DEVELOPMENTS (GELİŞME KAYDET)
// =========================================================================

app.get('/api/developments', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const unitId = req.query.unit_id ? Number(req.query.unit_id) : null;
  const councilId = req.query.council_id ? Number(req.query.council_id) : null;

  let rows: Array<Record<string, unknown>> = [];
  if (unitId) {
    if (!canAccessUnit(user, unitId)) {
      recordSecurityEvent(
        'YETKISIZ_BIRIM_ERISIMI',
        `Yetkisiz birim gelişme okuma denemesi: Birim #${unitId}`,
        { id: user.id, username: user.username },
        String(req.ip || '')
      );
      res.status(403).json({ error: 'Bu birimin gelişmelerine erişim yetkiniz yok.' });
      return;
    }
    rows = db
      .prepare(
        `SELECT d.*, c.name AS council_name, u.name AS unit_name
         FROM developments d
         JOIN councils c ON c.id = d.council_id
         JOIN units u ON u.id = d.unit_id
         WHERE d.unit_id = ? ORDER BY d.event_date DESC, d.id DESC`
      )
      .all(unitId) as Array<Record<string, unknown>>;
  } else if (councilId) {
    if (!canAccessCouncil(user, councilId)) {
      res.status(403).json({ error: 'Bu kurulun kayıtlarına erişim yetkiniz yok.' });
      return;
    }
    rows = db
      .prepare(
        `SELECT d.*, c.name AS council_name, u.name AS unit_name
         FROM developments d
         JOIN councils c ON c.id = d.council_id
         JOIN units u ON u.id = d.unit_id
         WHERE d.council_id = ? ORDER BY d.event_date DESC, d.id DESC`
      )
      .all(councilId) as Array<Record<string, unknown>>;
  } else if (isFullViewer(user)) {
    rows = db
      .prepare(
        `SELECT d.*, c.name AS council_name, u.name AS unit_name
         FROM developments d
         JOIN councils c ON c.id = d.council_id
         JOIN units u ON u.id = d.unit_id
         ORDER BY d.event_date DESC, d.id DESC`
      )
      .all() as Array<Record<string, unknown>>;
  } else if (user.scope === 'council_chair' && user.council_id) {
    rows = db
      .prepare(
        `SELECT d.*, c.name AS council_name, u.name AS unit_name
         FROM developments d
         JOIN councils c ON c.id = d.council_id
         JOIN units u ON u.id = d.unit_id
         WHERE d.council_id = ? ORDER BY d.event_date DESC, d.id DESC`
      )
      .all(user.council_id) as Array<Record<string, unknown>>;
  } else if (user.unit_id) {
    rows = db
      .prepare(
        `SELECT d.*, c.name AS council_name, u.name AS unit_name
         FROM developments d
         JOIN councils c ON c.id = d.council_id
         JOIN units u ON u.id = d.unit_id
         WHERE d.unit_id = ? ORDER BY d.event_date DESC, d.id DESC`
      )
      .all(user.unit_id) as Array<Record<string, unknown>>;
  }

  const developments = rows.map((r) => ({
    ...r,
    attachments: loadAttachments(parseIds(r.attachment_ids_json)),
  }));
  res.json({ developments });
});

app.post('/api/developments', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const { unit_id, title, description, body_text, event_date, attachment_ids } = req.body as {
    unit_id?: number;
    title?: string;
    description?: string;
    body_text?: string;
    event_date?: string;
    attachment_ids?: number[];
  };

  const targetUnitId = unit_id ?? user.unit_id;
  if (!targetUnitId || !canEditUnit(user, targetUnitId)) {
    res.status(403).json({ error: 'Bu birim için gelişme kaydetme yetkiniz yok.' });
    return;
  }

  const unit = getUnitById(targetUnitId);
  if (!unit) {
    res.status(404).json({ error: 'Birim bulunamadı.' });
    return;
  }

  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Başlık zorunludur.' });
    return;
  }

  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const info = db
    .prepare(
      `INSERT INTO developments (council_id, unit_id, title, description, body_text, event_date, author_id, author_name, attachment_ids_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      unit.council_id,
      unit.id,
      cleanTitle,
      String(description || '').trim(),
      String(body_text || '').trim(),
      String(event_date || new Date().toISOString().slice(0, 10)),
      user.id,
      user.full_name,
      JSON.stringify(ids)
    );

  const devId = Number(info.lastInsertRowid);
  recordHighCouncilLog({
    actor: user,
    actionType: 'Gelişme Kaydedildi',
    description: `${unit.name} — ${cleanTitle}: ${String(description || body_text || '').slice(0, 160)}`,
    councilName: unit.council_name,
    unitName: unit.name,
    relatedEntityType: 'development',
    relatedEntityId: devId,
    attachmentIds: ids,
  });

  const row = db
    .prepare(
      `SELECT d.*, c.name AS council_name, u.name AS unit_name
       FROM developments d JOIN councils c ON c.id = d.council_id JOIN units u ON u.id = d.unit_id
       WHERE d.id = ?`
    )
    .get(devId) as Record<string, unknown>;

  res.json({
    development: { ...row, attachments: loadAttachments(ids) },
  });
});

// =========================================================================
// INVENTORY & SALES (DANIŞMANLIK, AKADEMİ, LIBRARY, DECK, THE WITCHES STORE)
// =========================================================================

function checkDueShipmentReminders(user: PortalUser) {
  if (user.unit_slug !== 'the-witches-store' && !isFullViewer(user)) return;
  const dueOrders = db
    .prepare(
      `SELECT id, item_name, ship_due_date, customer_name
       FROM sales
       WHERE product_type = 'fiziki'
         AND is_shipped = 0
         AND ship_due_date IS NOT NULL
         AND ship_due_date != ''
         AND date(ship_due_date) <= date('now', '+2 days')`
    )
    .all() as Array<{ id: number; item_name: string; ship_due_date: string; customer_name: string }>;

  if (!dueOrders.length) return;
  const today = new Date().toISOString().slice(0, 10);
  const storeUnit = db.prepare(`SELECT id FROM units WHERE slug = 'the-witches-store'`).get() as
    | { id: number }
    | undefined;
  if (!storeUnit) return;

  for (const order of dueOrders) {
    const markerTitle = `Kargo Hatırlatması #${order.id}`;
    const alreadyToday = db
      .prepare(
        `SELECT id FROM notifications
         WHERE user_id = ? AND category = 'kargo' AND title = ? AND date(created_at) = ?`
      )
      .get(user.id, markerTitle, today);
    if (!alreadyToday) {
      notifyUsers(
        [user.id],
        'kargo',
        markerTitle,
        `${order.item_name} (${order.customer_name || 'Müşteri'}) siparişi için kargo tarihi (${order.ship_due_date}) yaklaştı.`,
        'unit'
      );
    }
  }
}

app.get('/api/inventory', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const unitId = Number(req.query.unit_id || user.unit_id || 0);
  if (!unitId || !canAccessUnit(user, unitId)) {
    res.status(403).json({ error: 'Stok kayıtlarına erişim yetkiniz yok.' });
    return;
  }
  const items = db
    .prepare('SELECT * FROM inventory_items WHERE unit_id = ? ORDER BY id DESC')
    .all(unitId) as Array<Record<string, unknown>>;
  const history = db
    .prepare(
      `SELECT h.* FROM inventory_history h
       JOIN inventory_items i ON i.id = h.inventory_id
       WHERE i.unit_id = ? ORDER BY h.id DESC LIMIT 100`
    )
    .all(unitId);

  res.json({
    items: items.map((item) => ({
      ...item,
      attachments: loadAttachments(parseIds(item.attachment_ids_json)),
    })),
    history,
  });
});

app.post('/api/inventory', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const {
    unit_id,
    product_name,
    category,
    stock_quantity,
    unit_price,
    entry_date,
    description,
    attachment_ids,
  } = req.body as {
    unit_id?: number;
    product_name?: string;
    category?: string;
    stock_quantity?: number;
    unit_price?: number;
    entry_date?: string;
    description?: string;
    attachment_ids?: number[];
  };
  const targetUnitId = unit_id ?? user.unit_id;
  if (!targetUnitId || !canEditUnit(user, targetUnitId)) {
    res.status(403).json({ error: 'Stok ekleme yetkiniz yok.' });
    return;
  }

  const unit = getUnitById(targetUnitId)!;
  const cleanName = String(product_name || '').trim();
  const qty = Math.max(0, Number(stock_quantity || 0));
  const price = Math.max(0, Number(unit_price || 0));
  if (!cleanName) {
    res.status(400).json({ error: 'Ürün adı zorunludur.' });
    return;
  }

  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const info = db
    .prepare(
      `INSERT INTO inventory_items (unit_id, product_name, category, stock_quantity, unit_price, entry_date, description, attachment_ids_json, created_by_id, created_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      targetUnitId,
      cleanName,
      String(category || '').trim(),
      qty,
      price,
      String(entry_date || new Date().toISOString().slice(0, 10)),
      String(description || '').trim(),
      JSON.stringify(ids),
      user.id,
      user.full_name
    );

  const itemId = Number(info.lastInsertRowid);
  db.prepare(
    `INSERT INTO inventory_history (inventory_id, product_name, change_amount, previous_qty, new_qty, reason, actor_id, actor_name)
     VALUES (?, ?, ?, 0, ?, 'İlk stok girişi', ?, ?)`
  ).run(itemId, cleanName, qty, qty, user.id, user.full_name);

  recordHighCouncilLog({
    actor: user,
    actionType: 'Ürün Stoğu Eklendi',
    description: `${cleanName} — ${qty} adet stok girildi (Birim Fiyat: ${price} TL).`,
    councilName: unit.council_name,
    unitName: unit.name,
    relatedEntityType: 'inventory',
    relatedEntityId: itemId,
    attachmentIds: ids,
  });

  const item = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(itemId) as Record<
    string,
    unknown
  >;
  res.json({ item: { ...item, attachments: loadAttachments(ids) } });
});

app.patch('/api/inventory/:id/adjust', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const itemId = Number(req.params.id);
  const item = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(itemId) as
    | { id: number; unit_id: number; product_name: string; stock_quantity: number }
    | undefined;
  if (!item) {
    res.status(404).json({ error: 'Ürün bulunamadı.' });
    return;
  }
  if (!canEditUnit(user, item.unit_id)) {
    res.status(403).json({ error: 'Stok güncelleme yetkiniz yok.' });
    return;
  }
  const { delta, reason } = req.body as { delta?: number; reason?: string };
  const change = Number(delta || 0);
  const newQty = Math.max(0, item.stock_quantity + change);
  db.prepare('UPDATE inventory_items SET stock_quantity = ? WHERE id = ?').run(newQty, item.id);
  db.prepare(
    `INSERT INTO inventory_history (inventory_id, product_name, change_amount, previous_qty, new_qty, reason, actor_id, actor_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    item.id,
    item.product_name,
    change,
    item.stock_quantity,
    newQty,
    String(reason || 'Manuel stok düzenleme'),
    user.id,
    user.full_name
  );
  recordHighCouncilLog({
    actor: user,
    actionType: 'Stok Güncelleme',
    description: `${item.product_name}: ${item.stock_quantity} -> ${newQty} (${reason || 'Düzenleme'})`,
    relatedEntityType: 'inventory',
    relatedEntityId: item.id,
  });
  res.json({ ok: true, new_qty: newQty });
});

app.get('/api/sales', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const unitId = req.query.unit_id ? Number(req.query.unit_id) : null;
  const councilId = req.query.council_id ? Number(req.query.council_id) : null;

  checkDueShipmentReminders(user);

  let rows: Array<Record<string, unknown>> = [];
  if (unitId) {
    if (!canAccessUnit(user, unitId)) {
      recordSecurityEvent(
        'YETKISIZ_SATIS_ERISIMI',
        `Yetkisiz satış/müşteri verisi erişim denemesi: Birim #${unitId}`,
        { id: user.id, username: user.username },
        String(req.ip || '')
      );
      res.status(403).json({ error: 'Bu birimin satış ve müşteri kayıtlarına erişim yetkiniz yok.' });
      return;
    }
    rows = db
      .prepare(
        `SELECT s.*, c.name AS council_name, u.name AS unit_name
         FROM sales s JOIN councils c ON c.id = s.council_id JOIN units u ON u.id = s.unit_id
         WHERE s.unit_id = ? ORDER BY s.sale_date DESC, s.id DESC`
      )
      .all(unitId) as Array<Record<string, unknown>>;
  } else if (councilId) {
    if (!canAccessCouncil(user, councilId)) {
      res.status(403).json({ error: 'Bu kurulun satışlarına erişim yetkiniz yok.' });
      return;
    }
    rows = db
      .prepare(
        `SELECT s.*, c.name AS council_name, u.name AS unit_name
         FROM sales s JOIN councils c ON c.id = s.council_id JOIN units u ON u.id = s.unit_id
         WHERE s.council_id = ? ORDER BY s.sale_date DESC, s.id DESC`
      )
      .all(councilId) as Array<Record<string, unknown>>;
  } else if (isFullViewer(user)) {
    rows = db
      .prepare(
        `SELECT s.*, c.name AS council_name, u.name AS unit_name
         FROM sales s JOIN councils c ON c.id = s.council_id JOIN units u ON u.id = s.unit_id
         ORDER BY s.sale_date DESC, s.id DESC`
      )
      .all() as Array<Record<string, unknown>>;
  } else if (user.scope === 'council_chair' && user.council_id) {
    rows = db
      .prepare(
        `SELECT s.*, c.name AS council_name, u.name AS unit_name
         FROM sales s JOIN councils c ON c.id = s.council_id JOIN units u ON u.id = s.unit_id
         WHERE s.council_id = ? ORDER BY s.sale_date DESC, s.id DESC`
      )
      .all(user.council_id) as Array<Record<string, unknown>>;
  } else if (user.unit_id) {
    rows = db
      .prepare(
        `SELECT s.*, c.name AS council_name, u.name AS unit_name
         FROM sales s JOIN councils c ON c.id = s.council_id JOIN units u ON u.id = s.unit_id
         WHERE s.unit_id = ? ORDER BY s.sale_date DESC, s.id DESC`
      )
      .all(user.unit_id) as Array<Record<string, unknown>>;
  }

  res.json({
    sales: rows.map((r) => ({
      ...r,
      attachments: loadAttachments(parseIds(r.attachment_ids_json)),
    })),
  });
});

app.post('/api/sales', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const {
    unit_id,
    inventory_id,
    item_name,
    quantity,
    customer_name,
    customer_info,
    listed_price,
    amount_received,
    sale_date,
    appointment_date,
    description,
    product_type,
    ship_due_date,
    shipping_status,
    is_shipped,
    shipped_at,
    tracking_number,
    attachment_ids,
  } = req.body as Record<string, unknown>;

  const targetUnitId = Number(unit_id ?? user.unit_id);
  if (!targetUnitId || !canEditUnit(user, targetUnitId)) {
    res.status(403).json({ error: 'Bu birime satış kaydetme yetkiniz yok.' });
    return;
  }

  const unit = getUnitById(targetUnitId);
  if (!unit) {
    res.status(404).json({ error: 'Birim bulunamadı.' });
    return;
  }

  const qty = Math.max(1, Number(quantity || 1));
  const invId = inventory_id ? Number(inventory_id) : null;
  let resolvedItemName = String(item_name || '').trim();

  if (invId) {
    const inv = db
      .prepare('SELECT * FROM inventory_items WHERE id = ? AND unit_id = ?')
      .get(invId, targetUnitId) as
      | { id: number; product_name: string; stock_quantity: number }
      | undefined;
    if (!inv) {
      res.status(404).json({ error: 'Seçilen stok ürünü bulunamadı.' });
      return;
    }
    if (inv.stock_quantity < qty) {
      res.status(400).json({
        error: `Yetersiz stok: ${inv.product_name} için mevcut stok ${inv.stock_quantity} adet.`,
      });
      return;
    }
    if (!resolvedItemName) resolvedItemName = inv.product_name;
  }

  if (!resolvedItemName) {
    res.status(400).json({ error: 'Ürün veya hizmet adı zorunludur.' });
    return;
  }

  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const pType = String(product_type || 'hizmet');
  const shippedFlag = is_shipped ? 1 : 0;
  const resolvedShipStatus =
    pType === 'fiziki'
      ? String(shipping_status || (shippedFlag ? 'Kargoya verildi' : 'Yeni sipariş'))
      : null;

  const tx = db.transaction(() => {
    if (invId) {
      const inv = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(invId) as {
        id: number;
        product_name: string;
        stock_quantity: number;
      };
      const newQty = inv.stock_quantity - qty;
      db.prepare('UPDATE inventory_items SET stock_quantity = ? WHERE id = ?').run(newQty, inv.id);
      db.prepare(
        `INSERT INTO inventory_history (inventory_id, product_name, change_amount, previous_qty, new_qty, reason, actor_id, actor_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        inv.id,
        inv.product_name,
        -qty,
        inv.stock_quantity,
        newQty,
        `Satış çıkışı (${String(customer_name || 'Müşteri')})`,
        user.id,
        user.full_name
      );
    }

    const info = db
      .prepare(
        `INSERT INTO sales (
           council_id, unit_id, inventory_id, item_name, quantity, customer_name, customer_info,
           listed_price, amount_received, sale_date, appointment_date, description, product_type,
           ship_due_date, shipping_status, is_shipped, shipped_at, tracking_number,
           author_id, author_name, attachment_ids_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        unit.council_id,
        unit.id,
        invId,
        resolvedItemName,
        qty,
        String(customer_name || '').trim(),
        String(customer_info || '').trim(),
        Number(listed_price || amount_received || 0),
        Number(amount_received || 0),
        String(sale_date || new Date().toISOString().slice(0, 10)),
        appointment_date ? String(appointment_date) : null,
        String(description || '').trim(),
        pType,
        pType === 'fiziki' && ship_due_date ? String(ship_due_date) : null,
        resolvedShipStatus,
        shippedFlag,
        shippedFlag ? String(shipped_at || new Date().toISOString().slice(0, 10)) : null,
        tracking_number ? String(tracking_number).trim() : null,
        user.id,
        user.full_name,
        JSON.stringify(ids)
      );

    return Number(info.lastInsertRowid);
  });

  const saleId = tx();
  recordHighCouncilLog({
    actor: user,
    actionType: 'Satış Kaydedildi',
    description: `${unit.name} — ${resolvedItemName} (${qty} adet), Alınan Ücret: ${Number(amount_received || 0)} TL`,
    councilName: unit.council_name,
    unitName: unit.name,
    relatedEntityType: 'sale',
    relatedEntityId: saleId,
    attachmentIds: ids,
  });

  const row = db
    .prepare(
      `SELECT s.*, c.name AS council_name, u.name AS unit_name
       FROM sales s JOIN councils c ON c.id = s.council_id JOIN units u ON u.id = s.unit_id
       WHERE s.id = ?`
    )
    .get(saleId) as Record<string, unknown>;

  res.json({ sale: { ...row, attachments: loadAttachments(ids) } });
});

app.patch('/api/sales/:id/shipping', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const saleId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId) as
    | { id: number; unit_id: number; item_name: string; council_id: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Satış kaydı bulunamadı.' });
    return;
  }
  if (!canEditUnit(user, existing.unit_id)) {
    res.status(403).json({ error: 'Kargo durumunu güncelleme yetkiniz yok.' });
    return;
  }

  const { shipping_status, is_shipped, shipped_at, tracking_number } = req.body as {
    shipping_status?: string;
    is_shipped?: boolean;
    shipped_at?: string;
    tracking_number?: string;
  };

  const nextShipped =
    is_shipped !== undefined
      ? Number(Boolean(is_shipped))
      : shipping_status === 'Kargoya verildi' || shipping_status === 'Tamamlandı'
        ? 1
        : 0;

  db.prepare(
    `UPDATE sales
     SET shipping_status = ?, is_shipped = ?, shipped_at = ?, tracking_number = ?
     WHERE id = ?`
  ).run(
    shipping_status || (nextShipped ? 'Kargoya verildi' : 'Hazırlanıyor'),
    nextShipped,
    nextShipped ? shipped_at || new Date().toISOString().slice(0, 10) : null,
    tracking_number ?? null,
    saleId
  );

  recordHighCouncilLog({
    actor: user,
    actionType: 'Kargo Durumu Güncellendi',
    description: `Sipariş #${saleId} (${existing.item_name}) -> ${shipping_status || 'Güncellendi'}`,
    relatedEntityType: 'sale',
    relatedEntityId: saleId,
  });

  res.json({ ok: true });
});

// =========================================================================
// AUDIT REPORTS & EXECUTIVE MINUTES (YÜKSEK İDARE KURULU)
// =========================================================================

app.get('/api/audit-reports', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const yik = db
    .prepare(`SELECT id FROM councils WHERE slug = 'yuksek-idare'`)
    .get() as { id: number };
  const canView =
    isFullViewer(user) ||
    (user.scope === 'council_chair' && user.council_id === yik.id) ||
    user.unit_slug === 'denetim-birimi' ||
    user.unit_slug === 'icra-birimi';

  if (!canView) {
    res.status(403).json({ error: 'Denetim raporlarına erişim yetkiniz yok.' });
    return;
  }

  const reports = db
    .prepare('SELECT * FROM audit_reports ORDER BY report_date DESC, id DESC')
    .all() as Array<Record<string, unknown>>;

  const enriched = reports.map((r) => {
    const replies = db
      .prepare('SELECT * FROM audit_report_replies WHERE report_id = ? ORDER BY id ASC')
      .all(Number(r.id));
    const mins = db
      .prepare('SELECT * FROM audit_minutes WHERE report_id = ? ORDER BY id DESC')
      .all(Number(r.id)) as Array<Record<string, unknown>>;
    return {
      ...r,
      attachments: loadAttachments(parseIds(r.attachment_ids_json)),
      replies,
      minutes: mins.map((m) => ({
        ...m,
        attachments: loadAttachments(parseIds(m.attachment_ids_json)),
      })),
    };
  });

  res.json({ reports: enriched });
});

app.post('/api/audit-reports', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isTopExecutive(user) && user.unit_slug !== 'denetim-birimi') {
    res.status(403).json({ error: 'Denetim raporu oluşturma yetkisi Denetim Birimine aittir.' });
    return;
  }

  const denetimUnit = db
    .prepare(`SELECT * FROM units WHERE slug = 'denetim-birimi'`)
    .get() as { id: number; council_id: number; name: string };
  const council = db
    .prepare('SELECT name FROM councils WHERE id = ?')
    .get(denetimUnit.council_id) as { name: string };

  const { title, report_date, description, body_text, attachment_ids } = req.body as {
    title?: string;
    report_date?: string;
    description?: string;
    body_text?: string;
    attachment_ids?: number[];
  };

  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Rapor başlığı zorunludur.' });
    return;
  }
  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const info = db
    .prepare(
      `INSERT INTO audit_reports (council_id, unit_id, title, report_date, description, body_text, author_id, author_name, attachment_ids_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      denetimUnit.council_id,
      denetimUnit.id,
      cleanTitle,
      String(report_date || new Date().toISOString().slice(0, 10)),
      String(description || '').trim(),
      String(body_text || '').trim(),
      user.id,
      user.full_name,
      JSON.stringify(ids)
    );

  const reportId = Number(info.lastInsertRowid);

  // Notify İcra Birimi & Yüksek İdare Kurulu Başkanı
  const icraUnit = db.prepare(`SELECT id FROM units WHERE slug = 'icra-birimi'`).get() as
    | { id: number }
    | undefined;
  const targets = [
    ...(icraUnit ? getUnitStakeholderIds(icraUnit.id) : []),
    ...getCouncilChairIds(denetimUnit.council_id),
  ];
  notifyUsers(
    targets,
    'rapor_yanit',
    'Yeni Denetim Raporu',
    `Denetim Birimi yeni rapor gönderdi: ${cleanTitle}`,
    'unit'
  );

  recordHighCouncilLog({
    actor: user,
    actionType: 'Denetim Raporu Gönderildi',
    description: `${cleanTitle} — İcra Birimi ve Yüksek İdare Kurulu Başkanlığına iletildi.`,
    councilName: council.name,
    unitName: denetimUnit.name,
    relatedEntityType: 'audit_report',
    relatedEntityId: reportId,
    attachmentIds: ids,
  });

  res.json({ ok: true, id: reportId });
});

app.post('/api/audit-reports/:id/reply', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (
    !isTopExecutive(user) &&
    user.unit_slug !== 'icra-birimi' &&
    user.unit_slug !== 'denetim-birimi' &&
    user.scope !== 'council_chair'
  ) {
    res.status(403).json({ error: 'Bu rapora yanıt verme yetkiniz yok.' });
    return;
  }

  const reportId = Number(req.params.id);
  const report = db.prepare('SELECT * FROM audit_reports WHERE id = ?').get(reportId) as
    | { id: number; title: string; author_id: number; council_id: number }
    | undefined;
  if (!report) {
    res.status(404).json({ error: 'Rapor bulunamadı.' });
    return;
  }

  const { reply_text } = req.body as { reply_text?: string };
  const cleanText = String(reply_text || '').trim();
  if (!cleanText) {
    res.status(400).json({ error: 'Yanıt metni boş olamaz.' });
    return;
  }

  db.prepare(
    `INSERT INTO audit_report_replies (report_id, author_id, author_name, author_title, reply_text)
     VALUES (?, ?, ?, ?, ?)`
  ).run(reportId, user.id, user.full_name, user.custom_title || user.role_title, cleanText);

  const denetimUnit = db.prepare(`SELECT id FROM units WHERE slug = 'denetim-birimi'`).get() as
    | { id: number }
    | undefined;
  notifyUsers(
    [
      report.author_id,
      ...(denetimUnit ? getUnitStakeholderIds(denetimUnit.id) : []),
      ...getCouncilChairIds(report.council_id),
    ].filter((id) => id !== user.id),
    'rapor_yanit',
    'Denetim Raporuna Yanıt',
    `"${report.title}" raporuna ${user.full_name} yanıt verdi.`,
    'unit'
  );

  recordHighCouncilLog({
    actor: user,
    actionType: 'Denetim Raporu Yanıtlandı',
    description: `"${report.title}" raporuna yanıt: ${cleanText.slice(0, 150)}`,
    relatedEntityType: 'audit_report',
    relatedEntityId: reportId,
  });

  res.json({ ok: true });
});

app.post('/api/minutes', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isTopExecutive(user) && user.unit_slug !== 'icra-birimi') {
    res.status(403).json({ error: 'Tutanak oluşturma yetkisi İcra Birimine aittir.' });
    return;
  }

  const { report_id, title, minute_date, body_text, attachment_ids } = req.body as {
    report_id?: number;
    title?: string;
    minute_date?: string;
    body_text?: string;
    attachment_ids?: number[];
  };

  const report = db.prepare('SELECT * FROM audit_reports WHERE id = ?').get(Number(report_id)) as
    | { id: number; title: string; council_id: number; author_id: number }
    | undefined;
  if (!report) {
    res.status(404).json({ error: 'İlişkilendirilecek denetim raporu bulunamadı.' });
    return;
  }

  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body_text || '').trim();
  if (!cleanTitle || !cleanBody) {
    res.status(400).json({ error: 'Tutanak başlığı ve metni zorunludur.' });
    return;
  }

  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const info = db
    .prepare(
      `INSERT INTO audit_minutes (report_id, title, minute_date, body_text, author_id, author_name, attachment_ids_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      report.id,
      cleanTitle,
      String(minute_date || new Date().toISOString().slice(0, 10)),
      cleanBody,
      user.id,
      user.full_name,
      JSON.stringify(ids)
    );

  const denetimUnit = db.prepare(`SELECT id FROM units WHERE slug = 'denetim-birimi'`).get() as
    | { id: number }
    | undefined;
  notifyUsers(
    [
      ...(denetimUnit ? getUnitStakeholderIds(denetimUnit.id) : []),
      ...getCouncilChairIds(report.council_id),
    ],
    'rapor_yanit',
    'Yeni İcra Tutanağı Oluşturuldu',
    `"${report.title}" raporu için tutanak hazırlandı: ${cleanTitle}`,
    'unit'
  );

  recordHighCouncilLog({
    actor: user,
    actionType: 'İcra Tutanağı Oluşturuldu',
    description: `Rapor #${report.id} ("${report.title}") -> Tutanak: ${cleanTitle}`,
    councilName: 'Yüksek İdare Kurulu',
    unitName: 'İcra Birimi',
    relatedEntityType: 'audit_minute',
    relatedEntityId: Number(info.lastInsertRowid),
    attachmentIds: ids,
  });

  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

// =========================================================================
// MARKETING GOALS & STRATEGIES (REKLAM VE KAMPANYA YÖNETİM BİRİMİ)
// =========================================================================

app.get('/api/marketing/data', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const mktUnit = db
    .prepare(`SELECT id, council_id FROM units WHERE slug = 'reklam-ve-kampanya'`)
    .get() as { id: number; council_id: number };
  if (!canAccessUnit(user, mktUnit.id, mktUnit.council_id)) {
    res.status(403).json({ error: 'Bu alana erişim yetkiniz yok.' });
    return;
  }

  const goals = db
    .prepare('SELECT * FROM marketing_goals WHERE unit_id = ? ORDER BY target_date DESC, id DESC')
    .all(mktUnit.id);
  const strategiesRaw = db
    .prepare(
      'SELECT * FROM marketing_strategies WHERE unit_id = ? ORDER BY campaign_date DESC, id DESC'
    )
    .all(mktUnit.id) as Array<Record<string, unknown>>;

  res.json({
    goals,
    strategies: strategiesRaw.map((s) => ({
      ...s,
      attachments: loadAttachments(parseIds(s.attachment_ids_json)),
    })),
  });
});

app.post('/api/marketing/goals', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const mktUnit = db
    .prepare(`SELECT id, council_id, name FROM units WHERE slug = 'reklam-ve-kampanya'`)
    .get() as { id: number; council_id: number; name: string };
  if (!canEditUnit(user, mktUnit.id)) {
    res.status(403).json({ error: 'Hedef ekleme yetkiniz yok.' });
    return;
  }
  const { title, description, target_date, status, completion_rate } = req.body as {
    title?: string;
    description?: string;
    target_date?: string;
    status?: string;
    completion_rate?: number;
  };
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Hedef başlığı zorunludur.' });
    return;
  }
  const tDate = String(target_date || new Date().toISOString().slice(0, 10));
  const info = db
    .prepare(
      `INSERT INTO marketing_goals (unit_id, period_month, title, description, target_date, status, completion_rate, author_id, author_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      mktUnit.id,
      tDate.slice(0, 7),
      cleanTitle,
      String(description || '').trim(),
      tDate,
      String(status || 'Devam ediyor'),
      Math.min(100, Math.max(0, Number(completion_rate || 0))),
      user.id,
      user.full_name
    );

  recordHighCouncilLog({
    actor: user,
    actionType: 'Kampanya Hedefi Eklendi',
    description: `${cleanTitle} (Tamamlanma: %${Number(completion_rate || 0)})`,
    councilName: 'Ticari Faaliyetler ve Üretim Kurulu',
    unitName: mktUnit.name,
    relatedEntityType: 'marketing_goal',
    relatedEntityId: Number(info.lastInsertRowid),
  });

  res.json({ ok: true });
});

app.patch('/api/marketing/goals/:id', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const mktUnit = db
    .prepare(`SELECT id FROM units WHERE slug = 'reklam-ve-kampanya'`)
    .get() as { id: number };
  if (!canEditUnit(user, mktUnit.id)) {
    res.status(403).json({ error: 'Hedef güncelleme yetkiniz yok.' });
    return;
  }
  const { status, completion_rate } = req.body as { status?: string; completion_rate?: number };
  db.prepare(`UPDATE marketing_goals SET status = ?, completion_rate = ? WHERE id = ?`).run(
    String(status || 'Devam ediyor'),
    Math.min(100, Math.max(0, Number(completion_rate || 0))),
    Number(req.params.id)
  );
  res.json({ ok: true });
});

app.post('/api/marketing/strategies', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const mktUnit = db
    .prepare(`SELECT id, name FROM units WHERE slug = 'reklam-ve-kampanya'`)
    .get() as { id: number; name: string };
  if (!canEditUnit(user, mktUnit.id)) {
    res.status(403).json({ error: 'Strateji ekleme yetkiniz yok.' });
    return;
  }
  const { title, description, campaign_date, attachment_ids } = req.body as {
    title?: string;
    description?: string;
    campaign_date?: string;
    attachment_ids?: number[];
  };
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Strateji başlığı zorunludur.' });
    return;
  }
  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const info = db
    .prepare(
      `INSERT INTO marketing_strategies (unit_id, title, description, campaign_date, author_id, author_name, attachment_ids_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      mktUnit.id,
      cleanTitle,
      String(description || '').trim(),
      String(campaign_date || new Date().toISOString().slice(0, 10)),
      user.id,
      user.full_name,
      JSON.stringify(ids)
    );

  recordHighCouncilLog({
    actor: user,
    actionType: 'Reklam Stratejisi Kaydedildi',
    description: `${cleanTitle}`,
    councilName: 'Ticari Faaliyetler ve Üretim Kurulu',
    unitName: mktUnit.name,
    relatedEntityType: 'marketing_strategy',
    relatedEntityId: Number(info.lastInsertRowid),
    attachmentIds: ids,
  });

  res.json({ ok: true });
});

// =========================================================================
// BUDGET & FINANCIAL LEDGER (BÜTÇE VE KAYNAK YÖNETİM BİRİMİ)
// =========================================================================

app.get('/api/finance/entries', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const budgetUnit = db
    .prepare(`SELECT id, council_id FROM units WHERE slug = 'butce-ve-kaynak'`)
    .get() as { id: number; council_id: number };
  if (!canAccessUnit(user, budgetUnit.id, budgetUnit.council_id)) {
    res.status(403).json({ error: 'Mali kayıtlara erişim yetkiniz yok.' });
    return;
  }

  const periodMonth = req.query.period_month ? String(req.query.period_month) : null;
  const rows = (
    periodMonth
      ? db
          .prepare(
            `SELECT f.*, c.name AS related_council_name, u.name AS related_unit_name
             FROM financial_entries f
             LEFT JOIN councils c ON c.id = f.related_council_id
             LEFT JOIN units u ON u.id = f.related_unit_id
             WHERE f.period_month = ?
             ORDER BY f.entry_date DESC, f.id DESC`
          )
          .all(periodMonth)
      : db
          .prepare(
            `SELECT f.*, c.name AS related_council_name, u.name AS related_unit_name
             FROM financial_entries f
             LEFT JOIN councils c ON c.id = f.related_council_id
             LEFT JOIN units u ON u.id = f.related_unit_id
             ORDER BY f.period_month DESC, f.entry_date DESC, f.id DESC`
          )
          .all()
  ) as Array<Record<string, unknown>>;

  const entries = rows.map((row) => ({
    ...row,
    attachments: loadAttachments(parseIds(row.attachment_ids_json)),
    revisions: db
      .prepare('SELECT * FROM financial_revisions WHERE entry_id = ? ORDER BY id DESC')
      .all(Number(row.id)),
  }));

  const periods = db
    .prepare('SELECT DISTINCT period_month FROM financial_entries ORDER BY period_month DESC')
    .all() as Array<{ period_month: string }>;

  res.json({ entries, periods: periods.map((p) => p.period_month) });
});

app.post('/api/finance/entries', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const budgetUnit = db
    .prepare(`SELECT id, name FROM units WHERE slug = 'butce-ve-kaynak'`)
    .get() as { id: number; name: string };
  if (!canEditUnit(user, budgetUnit.id)) {
    res.status(403).json({ error: 'Mali kayıt oluşturma yetkiniz yok.' });
    return;
  }

  const {
    entry_type,
    source_or_place,
    category,
    description,
    amount,
    entry_date,
    related_council_id,
    related_unit_id,
    attachment_ids,
  } = req.body as {
    entry_type?: 'gelir' | 'gider';
    source_or_place?: string;
    category?: string;
    description?: string;
    amount?: number;
    entry_date?: string;
    related_council_id?: number | null;
    related_unit_id?: number | null;
    attachment_ids?: number[];
  };

  if (entry_type !== 'gelir' && entry_type !== 'gider') {
    res.status(400).json({ error: 'Kayıt türü gelir veya gider olmalıdır.' });
    return;
  }
  const cleanSource = String(source_or_place || '').trim();
  const numAmount = Number(amount || 0);
  if (!cleanSource || numAmount <= 0) {
    res.status(400).json({ error: 'Kaynak/yer ve sıfırdan büyük tutar zorunludur.' });
    return;
  }

  const dateStr = String(entry_date || new Date().toISOString().slice(0, 10));
  const periodMonth = dateStr.slice(0, 7);
  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];

  const info = db
    .prepare(
      `INSERT INTO financial_entries (
         period_month, entry_type, source_or_place, category, description, amount,
         entry_date, related_council_id, related_unit_id, author_id, author_name, attachment_ids_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      periodMonth,
      entry_type,
      cleanSource,
      String(category || (entry_type === 'gelir' ? 'Genel Gelir' : 'Genel Gider')).trim(),
      String(description || '').trim(),
      numAmount,
      dateStr,
      related_council_id ? Number(related_council_id) : null,
      related_unit_id ? Number(related_unit_id) : null,
      user.id,
      user.full_name,
      JSON.stringify(ids)
    );

  recordHighCouncilLog({
    actor: user,
    actionType: entry_type === 'gelir' ? 'Gelir Kaydı Eklendi' : 'Gider Kaydı Eklendi',
    description: `[${periodMonth}] ${cleanSource} — ${numAmount.toFixed(2)} TL (${description || ''})`,
    councilName: 'Ticari Faaliyetler ve Üretim Kurulu',
    unitName: budgetUnit.name,
    relatedEntityType: 'financial_entry',
    relatedEntityId: Number(info.lastInsertRowid),
    attachmentIds: ids,
  });

  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.patch('/api/finance/entries/:id', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const budgetUnit = db
    .prepare(`SELECT id, name FROM units WHERE slug = 'butce-ve-kaynak'`)
    .get() as { id: number; name: string };
  if (!canEditUnit(user, budgetUnit.id)) {
    res.status(403).json({ error: 'Mali kayıt düzenleme yetkiniz yok.' });
    return;
  }

  const entryId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM financial_entries WHERE id = ?').get(entryId) as
    | {
        id: number;
        source_or_place: string;
        category: string;
        description: string;
        amount: number;
        entry_date: string;
      }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Mali kayıt bulunamadı.' });
    return;
  }

  const { source_or_place, category, description, amount, entry_date, reason } = req.body as {
    source_or_place?: string;
    category?: string;
    description?: string;
    amount?: number;
    entry_date?: string;
    reason?: string;
  };

  const nextDate = String(entry_date || existing.entry_date);
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO financial_revisions (
         entry_id, previous_source_or_place, previous_category, previous_description,
         previous_amount, previous_date, editor_id, editor_name, reason
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      existing.id,
      existing.source_or_place,
      existing.category,
      existing.description,
      existing.amount,
      existing.entry_date,
      user.id,
      user.full_name,
      String(reason || 'Mali kayıt revizyonu').trim()
    );

    db.prepare(
      `UPDATE financial_entries
       SET period_month = ?, source_or_place = ?, category = ?, description = ?,
           amount = ?, entry_date = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      nextDate.slice(0, 7),
      String(source_or_place || existing.source_or_place).trim(),
      String(category ?? existing.category).trim(),
      String(description ?? existing.description).trim(),
      amount !== undefined ? Number(amount) : existing.amount,
      nextDate,
      existing.id
    );
  });
  tx();

  recordHighCouncilLog({
    actor: user,
    actionType: 'Mali Kayıt Revize Edildi',
    description: `Kayıt #${existing.id}: Eski tutar ${existing.amount} TL -> Yeni tutar ${amount ?? existing.amount} TL (Neden: ${reason || 'Belirtilmedi'})`,
    councilName: 'Ticari Faaliyetler ve Üretim Kurulu',
    unitName: budgetUnit.name,
    relatedEntityType: 'financial_entry',
    relatedEntityId: existing.id,
  });

  res.json({ ok: true });
});

// =========================================================================
// INTELLIGENCE REPORTS & EMERGENCY BROADCASTS (KORUMA VE İSTİHBARAT KURULU)
// =========================================================================

app.get('/api/intelligence/reports', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const unitId = req.query.unit_id ? Number(req.query.unit_id) : null;
  const inboxMode = req.query.inbox === 'crisis';

  const intelCouncil = db
    .prepare(`SELECT id FROM councils WHERE slug = 'koruma-ve-istihbarat'`)
    .get() as { id: number };
  const crisisUnit = db
    .prepare(`SELECT id FROM units WHERE slug = 'guvenlik-ve-kriz'`)
    .get() as { id: number };

  if (inboxMode) {
    if (
      !isFullViewer(user) &&
      user.unit_id !== crisisUnit.id &&
      !(user.scope === 'council_chair' && user.council_id === intelCouncil.id)
    ) {
      res.status(403).json({ error: 'Gelen istihbarat raporlarına erişim yetkiniz yok.' });
      return;
    }
    const rows = db
      .prepare(
        `SELECT * FROM intelligence_reports
         WHERE sent_to_crisis_unit = 1 AND source_unit_id != ?
         ORDER BY report_date DESC, id DESC`
      )
      .all(crisisUnit.id) as Array<Record<string, unknown>>;
    res.json({
      reports: rows.map((r) => ({
        ...r,
        attachments: loadAttachments(parseIds(r.attachment_ids_json)),
      })),
    });
    return;
  }

  let rows: Array<Record<string, unknown>> = [];
  if (unitId) {
    if (!canAccessUnit(user, unitId, intelCouncil.id)) {
      res.status(403).json({ error: 'Bu istihbarat biriminin raporlarına erişim yetkiniz yok.' });
      return;
    }
    rows = db
      .prepare('SELECT * FROM intelligence_reports WHERE source_unit_id = ? ORDER BY report_date DESC, id DESC')
      .all(unitId) as Array<Record<string, unknown>>;
  } else if (isFullViewer(user) || (user.scope === 'council_chair' && user.council_id === intelCouncil.id)) {
    rows = db
      .prepare('SELECT * FROM intelligence_reports ORDER BY report_date DESC, id DESC')
      .all() as Array<Record<string, unknown>>;
  } else if (user.unit_id) {
    rows = db
      .prepare('SELECT * FROM intelligence_reports WHERE source_unit_id = ? ORDER BY report_date DESC, id DESC')
      .all(user.unit_id) as Array<Record<string, unknown>>;
  }

  res.json({
    reports: rows.map((r) => ({
      ...r,
      attachments: loadAttachments(parseIds(r.attachment_ids_json)),
    })),
  });
});

app.post('/api/intelligence/reports', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const {
    source_unit_id,
    title,
    report_date,
    body_text,
    sent_to_crisis_unit,
    sent_to_council_chair,
    attachment_ids,
  } = req.body as {
    source_unit_id?: number;
    title?: string;
    report_date?: string;
    body_text?: string;
    sent_to_crisis_unit?: boolean;
    sent_to_council_chair?: boolean;
    attachment_ids?: number[];
  };

  const targetUnitId = source_unit_id ?? user.unit_id;
  if (!targetUnitId || !canEditUnit(user, targetUnitId)) {
    res.status(403).json({ error: 'Bu istihbarat birimi adına rapor kaydetme yetkiniz yok.' });
    return;
  }
  const unit = getUnitById(targetUnitId)!;
  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body_text || '').trim();
  if (!cleanTitle || !cleanBody) {
    res.status(400).json({ error: 'Rapor başlığı ve metni zorunludur.' });
    return;
  }

  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const toCrisis = sent_to_crisis_unit ? 1 : 0;
  const toChair = sent_to_council_chair ? 1 : 0;
  const isPrivateCrisis = unit.slug === 'guvenlik-ve-kriz' ? 1 : 0;

  const info = db
    .prepare(
      `INSERT INTO intelligence_reports (
         source_unit_id, source_unit_name, title, report_date, body_text,
         sent_to_crisis_unit, sent_to_council_chair, is_private_to_crisis,
         author_id, author_name, attachment_ids_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      unit.id,
      unit.name,
      cleanTitle,
      String(report_date || new Date().toISOString().slice(0, 10)),
      cleanBody,
      toCrisis,
      toChair,
      isPrivateCrisis,
      user.id,
      user.full_name,
      JSON.stringify(ids)
    );

  if (toCrisis) {
    const crisisUnit = db
      .prepare(`SELECT id FROM units WHERE slug = 'guvenlik-ve-kriz'`)
      .get() as { id: number };
    notifyUsers(
      getUnitStakeholderIds(crisisUnit.id),
      'rapor_yanit',
      'Yeni İstihbarat Raporu İletildi',
      `${unit.name}: ${cleanTitle}`,
      'unit'
    );
  }
  if (toChair) {
    notifyUsers(
      getCouncilChairIds(unit.council_id),
      'mesaj',
      'Kurul Başkanına İstihbarat Raporu',
      `${unit.name}: ${cleanTitle}`,
      'unit'
    );
  }

  recordHighCouncilLog({
    actor: user,
    actionType: 'İstihbarat Raporu Kaydedildi',
    description: `${unit.name} — ${cleanTitle}${toCrisis ? ' (Kriz Birimine İletildi)' : ''}`,
    councilName: unit.council_name,
    unitName: unit.name,
    relatedEntityType: 'intelligence_report',
    relatedEntityId: Number(info.lastInsertRowid),
    attachmentIds: ids,
  });

  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.get('/api/emergencies', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT eb.*,
              (SELECT COUNT(*) FROM emergency_reads er WHERE er.broadcast_id = eb.id) AS read_count,
              EXISTS(SELECT 1 FROM emergency_reads er WHERE er.broadcast_id = eb.id AND er.user_id = ?) AS is_read_by_me
       FROM emergency_broadcasts eb
       ORDER BY CASE WHEN eb.status = 'aktif' THEN 0 ELSE 1 END, eb.id DESC`
    )
    .all(user.id) as Array<Record<string, unknown>>;

  res.json({
    emergencies: rows.map((r) => ({
      ...r,
      attachments: loadAttachments(parseIds(r.attachment_ids_json)),
    })),
  });
});

app.post('/api/emergencies', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!canSendEmergency(user)) {
    recordSecurityEvent(
      'YETKISIZ_ACIL_BILDIRI_DENEMESI',
      'Acil durum bildirisi yayınlama yetkisi olmadan istek gönderildi.',
      { id: user.id, username: user.username },
      String(req.ip || '')
    );
    res.status(403).json({
      error: 'Acil Durum Bildirisi yalnızca Güvenlik ve Kriz Yönetim Birimi ve Üst Yönetim tarafından yayınlanabilir.',
    });
    return;
  }

  const { title, body_text, attachment_ids } = req.body as {
    title?: string;
    body_text?: string;
    attachment_ids?: number[];
  };
  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body_text || '').trim();
  if (!cleanTitle || !cleanBody) {
    res.status(400).json({ error: 'Bildiri başlığı ve metni zorunludur.' });
    return;
  }
  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const info = db
    .prepare(
      `INSERT INTO emergency_broadcasts (title, body_text, sender_id, sender_name, sender_title, status, attachment_ids_json)
       VALUES (?, ?, ?, ?, ?, 'aktif', ?)`
    )
    .run(
      cleanTitle,
      cleanBody,
      user.id,
      user.full_name,
      user.custom_title || user.role_title,
      JSON.stringify(ids)
    );

  const broadcastId = Number(info.lastInsertRowid);
  const created = db
    .prepare('SELECT * FROM emergency_broadcasts WHERE id = ?')
    .get(broadcastId) as Record<string, unknown>;
  const enriched = { ...created, attachments: loadAttachments(ids), read_count: 0, is_read_by_me: 0 };

  notifyUsers(
    getAllActiveUserIds(),
    'acil',
    `ACİL DURUM: ${cleanTitle}`,
    cleanBody.slice(0, 180),
    'emergencies'
  );
  broadcastWsAll('emergency:created', enriched);

  recordHighCouncilLog({
    actor: user,
    actionType: 'ACİL DURUM BİLDİRİSİ YAYINLANDI',
    description: `${cleanTitle} — ${cleanBody.slice(0, 200)}`,
    councilName: user.council_name || 'Koruma ve İstihbarat Kurulu',
    unitName: user.unit_name || 'Güvenlik ve Kriz Yönetim Birimi',
    relatedEntityType: 'emergency',
    relatedEntityId: broadcastId,
    attachmentIds: ids,
  });

  res.json({ emergency: enriched });
});

app.post('/api/emergencies/:id/ack', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const id = Number(req.params.id);
  db.prepare(`INSERT OR IGNORE INTO emergency_reads (broadcast_id, user_id) VALUES (?, ?)`).run(
    id,
    user.id
  );
  res.json({ ok: true });
});

app.post('/api/emergencies/:id/close', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!canSendEmergency(user)) {
    res.status(403).json({ error: 'Acil durum bildirisini sonlandırma yetkiniz yok.' });
    return;
  }
  const id = Number(req.params.id);
  db.prepare(
    `UPDATE emergency_broadcasts SET status = 'sona_erdi', closed_at = datetime('now') WHERE id = ?`
  ).run(id);
  broadcastWsAll('emergency:closed', { id });
  recordHighCouncilLog({
    actor: user,
    actionType: 'Acil Durum Bildirisi Sona Erdirildi',
    description: `Acil Durum Bildirisi #${id} sonlandırıldı.`,
    relatedEntityType: 'emergency',
    relatedEntityId: id,
  });
  res.json({ ok: true });
});

// =========================================================================
// DIRECTIVES (TALİMAT GÖNDER & GELEN TALİMATLAR)
// =========================================================================

app.get('/api/directives', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const allRows = db
    .prepare(
      `SELECT d.*, tc.name AS target_council_name, tu.name AS target_unit_name
       FROM directives d
       LEFT JOIN councils tc ON tc.id = d.target_council_id
       LEFT JOIN units tu ON tu.id = d.target_unit_id
       ORDER BY d.id DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const visible = allRows.filter((d) => {
    if (isFullViewer(user)) return true;
    if (Number(d.sender_id) === user.id) return true;
    if (d.target_type === 'council' && d.target_council_id != null) {
      return user.scope === 'council_chair' && user.council_id === Number(d.target_council_id);
    }
    if (d.target_type === 'unit' && d.target_unit_id != null) {
      return (
        user.unit_id === Number(d.target_unit_id) ||
        (user.scope === 'council_chair' && canAccessUnit(user, Number(d.target_unit_id)))
      );
    }
    return false;
  });

  res.json({
    directives: visible.map((d) => ({
      ...d,
      attachments: loadAttachments(parseIds(d.attachment_ids_json)),
    })),
  });
});

app.post('/api/directives', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!canSendDirectives(user)) {
    res.status(403).json({ error: 'Talimat gönderme yetkiniz bulunmamaktadır.' });
    return;
  }

  const { target_type, target_ids, title, body_text, attachment_ids } = req.body as {
    target_type?: 'council' | 'unit';
    target_ids?: number[];
    title?: string;
    body_text?: string;
    attachment_ids?: number[];
  };

  if (target_type !== 'council' && target_type !== 'unit') {
    res.status(400).json({ error: 'Hedef türü kurul veya birim olmalıdır.' });
    return;
  }

  const uniqueTargets = [...new Set((target_ids || []).map(Number))].filter((n) => n > 0);
  if (!uniqueTargets.length) {
    res.status(400).json({ error: 'En az bir hedef kurul veya birim seçmelisiniz.' });
    return;
  }

  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body_text || '').trim();
  if (!cleanTitle || !cleanBody) {
    res.status(400).json({ error: 'Talimat başlığı ve metni zorunludur.' });
    return;
  }

  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const createdIds: number[] = [];

  for (const tid of uniqueTargets) {
    let targetName = '';
    let recipientUsers: number[] = [];
    if (target_type === 'council') {
      const c = db.prepare('SELECT id, name FROM councils WHERE id = ?').get(tid) as
        | { id: number; name: string }
        | undefined;
      if (!c) continue;
      targetName = c.name;
      recipientUsers = getCouncilChairIds(c.id);
    } else {
      const u = getUnitById(tid);
      if (!u) continue;
      targetName = u.name;
      const headUsers = db
        .prepare(
          `SELECT id FROM users WHERE is_active = 1 AND is_archived = 0 AND unit_id = ?`
        )
        .all(u.id) as Array<{ id: number }>;
      recipientUsers = headUsers.map((h) => h.id);
    }

    const info = db
      .prepare(
        `INSERT INTO directives (
           sender_id, sender_name, sender_title, sender_unit_id, sender_unit_name,
           target_type, target_council_id, target_unit_id, title, body_text, attachment_ids_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.id,
        user.full_name,
        user.custom_title || user.role_title,
        user.unit_id ?? null,
        user.unit_name ?? null,
        target_type,
        target_type === 'council' ? tid : null,
        target_type === 'unit' ? tid : null,
        cleanTitle,
        cleanBody,
        JSON.stringify(ids)
      );

    const dirId = Number(info.lastInsertRowid);
    createdIds.push(dirId);

    notifyUsers(
      recipientUsers,
      'talimat',
      `Gelen Talimat: ${cleanTitle}`,
      `${user.full_name} (${user.unit_name || user.role_title}) tarafından iletildi.`,
      'directives'
    );

    recordHighCouncilLog({
      actor: user,
      actionType: 'Talimat Gönderildi',
      description: `Hedef (${target_type === 'council' ? 'Kurul' : 'Birim'}): ${targetName} — ${cleanTitle}`,
      relatedEntityType: 'directive',
      relatedEntityId: dirId,
      attachmentIds: ids,
    });
  }

  res.json({ ok: true, count: createdIds.length });
});

app.post('/api/directives/:id/read', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const id = Number(req.params.id);
  const d = db.prepare('SELECT * FROM directives WHERE id = ?').get(id) as
    | {
        id: number;
        target_type: string;
        target_council_id: number | null;
        target_unit_id: number | null;
      }
    | undefined;
  if (!d) {
    res.status(404).json({ error: 'Talimat bulunamadı.' });
    return;
  }
  const canRead =
    isFullViewer(user) ||
    (d.target_type === 'council' && d.target_council_id === user.council_id) ||
    (d.target_type === 'unit' && d.target_unit_id === user.unit_id);

  if (!canRead) {
    res.status(403).json({ error: 'Bu talimatı işaretleme yetkiniz yok.' });
    return;
  }

  db.prepare(
    `UPDATE directives SET is_read = 1, read_at = datetime('now'), read_by_name = ? WHERE id = ?`
  ).run(user.full_name, id);
  res.json({ ok: true });
});

// =========================================================================
// INTER-COUNCIL & UNIT-TO-CHAIR CORRESPONDENCE (YAZIŞMA SİSTEMİ)
// =========================================================================

app.get('/api/correspondence', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT m.*, sc.name AS sender_council_name, su.name AS sender_unit_name, rc.name AS recipient_council_name
       FROM correspondence m
       LEFT JOIN councils sc ON sc.id = m.sender_council_id
       LEFT JOIN units su ON su.id = m.sender_unit_id
       JOIN councils rc ON rc.id = m.recipient_council_id
       ORDER BY m.id DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const visible = rows.filter((m) => {
    if (isFullViewer(user)) return true;
    if (Number(m.sender_id) === user.id) return true;
    if (user.scope === 'council_chair' && user.council_id === Number(m.recipient_council_id)) {
      return true;
    }
    return false;
  });

  res.json({
    messages: visible.map((m) => ({
      ...m,
      attachments: loadAttachments(parseIds(m.attachment_ids_json)),
    })),
  });
});

app.post('/api/correspondence', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const { recipient_council_id, title, body_text, attachment_ids } = req.body as {
    recipient_council_id?: number;
    title?: string;
    body_text?: string;
    attachment_ids?: number[];
  };

  let targetCouncilId = Number(recipient_council_id || 0);
  // Unit heads can send correspondence to their own council chair
  if (user.scope === 'unit_head') {
    if (!user.council_id) {
      res.status(403).json({ error: 'Bağlı olduğunuz kurul bulunamadı.' });
      return;
    }
    if (targetCouncilId && targetCouncilId !== user.council_id) {
      res.status(403).json({
        error: 'Birim başkanları yalnızca kendi kurul başkanlarına resmi yazı gönderebilir.',
      });
      return;
    }
    targetCouncilId = user.council_id;
  }

  const council = db.prepare('SELECT id, name FROM councils WHERE id = ?').get(targetCouncilId) as
    | { id: number; name: string }
    | undefined;
  if (!council) {
    res.status(404).json({ error: 'Alıcı kurul bulunamadı.' });
    return;
  }

  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body_text || '').trim();
  if (!cleanTitle || !cleanBody) {
    res.status(400).json({ error: 'Yazı başlığı ve mesaj metni zorunludur.' });
    return;
  }

  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const info = db
    .prepare(
      `INSERT INTO correspondence (
         sender_id, sender_name, sender_title, sender_council_id, sender_unit_id,
         recipient_council_id, title, body_text, attachment_ids_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      user.id,
      user.full_name,
      user.custom_title || user.role_title,
      user.council_id ?? null,
      user.unit_id ?? null,
      council.id,
      cleanTitle,
      cleanBody,
      JSON.stringify(ids)
    );

  notifyUsers(
    getCouncilChairIds(council.id),
    'mesaj',
    `Gelen Yazışma: ${cleanTitle}`,
    `${user.full_name} (${user.custom_title || user.role_title}) tarafından gönderildi.`,
    'correspondence'
  );

  recordHighCouncilLog({
    actor: user,
    actionType: 'Kurul Yazışması Gönderildi',
    description: `${user.full_name} -> ${council.name}: ${cleanTitle}`,
    relatedEntityType: 'correspondence',
    relatedEntityId: Number(info.lastInsertRowid),
    attachmentIds: ids,
  });

  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.post('/api/correspondence/:id/read', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const id = Number(req.params.id);
  const m = db.prepare('SELECT * FROM correspondence WHERE id = ?').get(id) as
    | { recipient_council_id: number }
    | undefined;
  if (!m) {
    res.status(404).json({ error: 'Yazışma bulunamadı.' });
    return;
  }
  if (!canAccessCouncil(user, m.recipient_council_id)) {
    res.status(403).json({ error: 'Bu yazışmayı okundu işaretleme yetkiniz yok.' });
    return;
  }
  db.prepare(`UPDATE correspondence SET is_read = 1, read_at = datetime('now') WHERE id = ?`).run(id);
  res.json({ ok: true });
});

// =========================================================================
// NOTIFICATIONS (ORTAK BİLDİRİM ALANI)
// =========================================================================

app.get('/api/notifications', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  checkDueShipmentReminders(user);
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100')
    .all(user.id);
  res.json({ notifications: rows });
});

app.post('/api/notifications/:id/read', authenticateMiddleware, (req: AuthRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    Number(req.params.id),
    req.user!.id
  );
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', authenticateMiddleware, (req: AuthRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

// =========================================================================
// TASKS (GÖREV VE FAALİYET TAKİP SİSTEMİ)
// =========================================================================

app.get('/api/tasks', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT t.*, c.name AS council_name, u.name AS unit_name
       FROM tasks t
       LEFT JOIN councils c ON c.id = t.council_id
       LEFT JOIN units u ON u.id = t.unit_id
       ORDER BY t.due_date ASC, t.id DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const visible = rows.filter((t) => {
    if (isFullViewer(user)) return true;
    if (Number(t.assignee_user_id) === user.id || Number(t.created_by_id) === user.id) return true;
    if (user.scope === 'council_chair' && t.council_id && Number(t.council_id) === user.council_id) {
      return true;
    }
    return false;
  });

  res.json({
    tasks: visible.map((t) => ({
      ...t,
      attachments: loadAttachments(parseIds(t.attachment_ids_json)),
    })),
  });
});

app.post('/api/tasks', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isTopExecutive(user) && user.scope !== 'council_chair') {
    res.status(403).json({ error: 'Görev atama yetkisi Üst Yönetim ve Kurul Başkanlarına aittir.' });
    return;
  }

  const {
    title,
    description,
    assignee_user_id,
    council_id,
    unit_id,
    start_date,
    due_date,
    attachment_ids,
  } = req.body as {
    title?: string;
    description?: string;
    assignee_user_id?: number;
    council_id?: number | null;
    unit_id?: number | null;
    start_date?: string;
    due_date?: string;
    attachment_ids?: number[];
  };

  const assignee = getUserById(Number(assignee_user_id));
  if (!assignee) {
    res.status(404).json({ error: 'Görevlendirilen kullanıcı bulunamadı.' });
    return;
  }
  if (
    user.scope === 'council_chair' &&
    assignee.council_id !== user.council_id &&
    Number(council_id) !== user.council_id
  ) {
    res.status(403).json({ error: 'Kurul başkanları yalnızca kendi kurullarına bağlı yetkililere görev atayabilir.' });
    return;
  }

  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Görev başlığı zorunludur.' });
    return;
  }

  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const resolvedCouncilId = council_id ?? assignee.council_id ?? null;
  const resolvedUnitId = unit_id ?? assignee.unit_id ?? null;

  const info = db
    .prepare(
      `INSERT INTO tasks (
         title, description, assignee_user_id, assignee_name, assignee_title,
         council_id, unit_id, start_date, due_date, status, created_by_id, created_by_name, attachment_ids_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Yeni', ?, ?, ?)`
    )
    .run(
      cleanTitle,
      String(description || '').trim(),
      assignee.id,
      assignee.full_name,
      assignee.custom_title || assignee.role_title,
      resolvedCouncilId,
      resolvedUnitId,
      String(start_date || new Date().toISOString().slice(0, 10)),
      String(due_date || new Date().toISOString().slice(0, 10)),
      user.id,
      user.full_name,
      JSON.stringify(ids)
    );

  notifyUsers(
    [assignee.id],
    'gorev',
    `Yeni Görev: ${cleanTitle}`,
    `${user.full_name} tarafından size yeni görev atandı. Son teslim: ${due_date || '-'}`,
    'tasks'
  );

  recordHighCouncilLog({
    actor: user,
    actionType: 'Görev Oluşturuldu',
    description: `${cleanTitle} -> Görevli: ${assignee.full_name} (Teslim: ${due_date || '-'})`,
    relatedEntityType: 'task',
    relatedEntityId: Number(info.lastInsertRowid),
    attachmentIds: ids,
  });

  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.patch('/api/tasks/:id', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const taskId = Number(req.params.id);
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
    | {
        id: number;
        title: string;
        assignee_user_id: number;
        created_by_id: number;
        council_id: number | null;
      }
    | undefined;
  if (!task) {
    res.status(404).json({ error: 'Görev bulunamadı.' });
    return;
  }
  const canUpdate =
    isTopExecutive(user) ||
    task.assignee_user_id === user.id ||
    task.created_by_id === user.id ||
    (user.scope === 'council_chair' && task.council_id === user.council_id);

  if (!canUpdate) {
    res.status(403).json({ error: 'Bu görevi güncelleme yetkiniz yok.' });
    return;
  }

  const { status } = req.body as { status?: string };
  const allowed = ['Yeni', 'Devam ediyor', 'Tamamlandı', 'Gecikti'];
  if (!status || !allowed.includes(status)) {
    res.status(400).json({ error: 'Geçersiz görev durumu.' });
    return;
  }

  db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(status, taskId);
  recordHighCouncilLog({
    actor: user,
    actionType: 'Görev Durumu Güncellendi',
    description: `Görev "${task.title}" -> ${status}`,
    relatedEntityType: 'task',
    relatedEntityId: taskId,
  });
  res.json({ ok: true });
});

// =========================================================================
// DIGITAL ARCHIVE (DİJİTAL ARŞİV VE BELGE YÖNETİMİ)
// =========================================================================

app.get('/api/archive', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const includeArchived = req.query.include_archived === '1' && isFullViewer(user);

  const rows = db
    .prepare(
      `SELECT a.*, c.name AS council_name, u.name AS unit_name
       FROM archive_documents a
       LEFT JOIN councils c ON c.id = a.council_id
       LEFT JOIN units u ON u.id = a.unit_id
       ${includeArchived ? '' : 'WHERE a.is_archived = 0'}
       ORDER BY a.doc_date DESC, a.id DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const visible = rows.filter((a) => {
    if (isFullViewer(user)) return true;
    if (a.visibility === 'all') return true;
    if (a.visibility === 'executive') return false;
    if (a.visibility === 'council' && a.council_id) {
      return user.council_id === Number(a.council_id);
    }
    if (a.visibility === 'unit' && a.unit_id) {
      return canAccessUnit(user, Number(a.unit_id), a.council_id ? Number(a.council_id) : null);
    }
    return false;
  });

  res.json({
    documents: visible.map((d) => ({
      ...d,
      attachments: loadAttachments(parseIds(d.attachment_ids_json)),
    })),
  });
});

app.post('/api/archive', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const { title, category, description, doc_date, council_id, unit_id, visibility, attachment_ids } =
    req.body as {
      title?: string;
      category?: string;
      description?: string;
      doc_date?: string;
      council_id?: number | null;
      unit_id?: number | null;
      visibility?: string;
      attachment_ids?: number[];
    };

  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Belge başlığı zorunludur.' });
    return;
  }
  const ids = Array.isArray(attachment_ids) ? attachment_ids.map(Number) : [];
  const vis = isFullViewer(user)
    ? String(visibility || 'all')
    : user.scope === 'council_chair'
      ? String(visibility === 'executive' ? 'council' : visibility || 'council')
      : String(visibility === 'all' ? 'unit' : visibility || 'unit');

  const resolvedCouncilId = isFullViewer(user) ? council_id ?? null : user.council_id;
  const resolvedUnitId = isFullViewer(user)
    ? unit_id ?? null
    : user.scope === 'council_chair'
      ? unit_id ?? null
      : user.unit_id;

  const info = db
    .prepare(
      `INSERT INTO archive_documents (
         title, category, description, doc_date, council_id, unit_id, visibility,
         uploader_id, uploader_name, attachment_ids_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      cleanTitle,
      String(category || 'Topluluk Belgeleri'),
      String(description || '').trim(),
      String(doc_date || new Date().toISOString().slice(0, 10)),
      resolvedCouncilId,
      resolvedUnitId,
      vis,
      user.id,
      user.full_name,
      JSON.stringify(ids)
    );

  recordHighCouncilLog({
    actor: user,
    actionType: 'Dijital Arşiv Kaydı',
    description: `${cleanTitle} (${category || 'Belge'}) arşive eklendi.`,
    relatedEntityType: 'archive_document',
    relatedEntityId: Number(info.lastInsertRowid),
    attachmentIds: ids,
  });

  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.post('/api/archive/:id/archive', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  const docId = Number(req.params.id);
  const docRow = db.prepare('SELECT * FROM archive_documents WHERE id = ?').get(docId) as
    | { id: number; title: string; uploader_id: number }
    | undefined;
  if (!docRow) {
    res.status(404).json({ error: 'Belge bulunamadı.' });
    return;
  }
  if (!isTopExecutive(user) && docRow.uploader_id !== user.id) {
    res.status(403).json({ error: 'Bu belgeyi arşivden kaldırma yetkiniz yok.' });
    return;
  }
  db.prepare('UPDATE archive_documents SET is_archived = 1 WHERE id = ?').run(docId);
  recordHighCouncilLog({
    actor: user,
    actionType: 'Arşiv Belgesi Pasifleştirildi',
    description: `"${docRow.title}" kalıcı silinmeden arşivlendi.`,
    relatedEntityType: 'archive_document',
    relatedEntityId: docId,
  });
  res.json({ ok: true });
});

// =========================================================================
// HIGH COUNCIL ARCHIVE & MONTHLY PDF / ZIP EXPORTS
// =========================================================================

app.get('/api/high-council/logs', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isFullViewer(user)) {
    recordSecurityEvent(
      'YETKISIZ_YUKSEK_KONSEY_ERISIMI',
      'Yüksek Konsey kayıtlarına yetkisiz erişim denemesi.',
      { id: user.id, username: user.username },
      String(req.ip || '')
    );
    res.status(403).json({ error: 'Yüksek Konsey kayıtlarına yalnızca Yüksek Konsey ve Üst Yönetim erişebilir.' });
    return;
  }

  const periodMonth = req.query.period_month ? String(req.query.period_month) : null;
  const rows = (
    periodMonth
      ? db
          .prepare(
            `SELECT * FROM high_council_logs WHERE substr(event_date, 1, 7) = ? ORDER BY id DESC LIMIT 500`
          )
          .all(periodMonth)
      : db.prepare(`SELECT * FROM high_council_logs ORDER BY id DESC LIMIT 500`).all()
  ) as Array<Record<string, unknown>>;

  res.json({
    logs: rows.map((l) => ({
      ...l,
      attachments: loadAttachments(parseIds(l.attachment_ids_json)),
    })),
  });
});

app.get('/api/high-council/monthly-summary', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isFullViewer(user)) {
    res.status(403).json({ error: 'Yetkisiz erişim.' });
    return;
  }
  const periodMonth = String(req.query.period_month || new Date().toISOString().slice(0, 7));
  const data = collectMonthlyArchiveData(periodMonth);

  const monthsRows = db
    .prepare(
      `SELECT DISTINCT substr(event_date, 1, 7) AS m FROM high_council_logs
       UNION
       SELECT DISTINCT period_month AS m FROM financial_entries
       ORDER BY m DESC`
    )
    .all() as Array<{ m: string }>;
  const availableMonths = [...new Set([periodMonth, ...monthsRows.map((r) => r.m).filter(Boolean)])];

  res.json({ summary: data, availableMonths });
});

app.get('/api/high-council/export/pdf', authenticateMiddleware, async (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isFullViewer(user)) {
    res.status(403).json({ error: 'Yetkisiz erişim.' });
    return;
  }
  const periodMonth = String(req.query.period_month || new Date().toISOString().slice(0, 7));
  const data = collectMonthlyArchiveData(periodMonth);
  const pdf = await buildMonthlyPdfBuffer(data);

  recordHighCouncilLog({
    actor: user,
    actionType: 'Aylık Yüksek Konsey PDF İndirildi',
    description: `${data.title} PDF raporu indirildi.`,
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="Yuksek_Konsey_${periodMonth}.pdf"`
  );
  res.send(pdf);
});

app.get('/api/high-council/export/zip', authenticateMiddleware, async (req: AuthRequest, res) => {
  const user = req.user!;
  if (!isFullViewer(user)) {
    res.status(403).json({ error: 'Yetkisiz erişim.' });
    return;
  }
  const periodMonth = String(req.query.period_month || new Date().toISOString().slice(0, 7));
  const data = collectMonthlyArchiveData(periodMonth);

  recordHighCouncilLog({
    actor: user,
    actionType: 'Aylık Yüksek Konsey ZIP Arşivi İndirildi',
    description: `${data.title} ekli belgelerle ZIP formatında indirildi.`,
  });

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="Yuksek_Konsey_Arsiv_${periodMonth}.zip"`
  );
  await streamMonthlyZipArchive(data, res);
});

// =========================================================================
// DASHBOARD AGGREGATION (ROLE-SCOPED)
// =========================================================================

app.get('/api/dashboard', authenticateMiddleware, (req: AuthRequest, res) => {
  const user = req.user!;
  checkDueShipmentReminders(user);

  const unreadNotifications = (
    db
      .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0')
      .get(user.id) as { c: number }
  ).c;

  const activeEmergencies = db
    .prepare(
      `SELECT eb.*, EXISTS(SELECT 1 FROM emergency_reads er WHERE er.broadcast_id = eb.id AND er.user_id = ?) AS is_read_by_me
       FROM emergency_broadcasts eb WHERE eb.status = 'aktif' ORDER BY eb.id DESC`
    )
    .all(user.id) as Array<Record<string, unknown>>;

  const myOpenTasks = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM tasks WHERE assignee_user_id = ? AND status != 'Tamamlandı'`
      )
      .get(user.id) as { c: number }
  ).c;

  const currentMonth = new Date().toISOString().slice(0, 7);
  let unitMonthlyDevelopments = 0;
  let unitMonthlySalesCount = 0;
  let unitMonthlyRevenue = 0;

  if (user.unit_id) {
    unitMonthlyDevelopments = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM developments WHERE unit_id = ? AND substr(event_date, 1, 7) = ?`
        )
        .get(user.unit_id, currentMonth) as { c: number }
    ).c;
    const sAgg = db
      .prepare(
        `SELECT COUNT(*) AS c, COALESCE(SUM(amount_received), 0) AS total
         FROM sales WHERE unit_id = ? AND substr(sale_date, 1, 7) = ?`
      )
      .get(user.unit_id, currentMonth) as { c: number; total: number };
    unitMonthlySalesCount = sAgg.c;
    unitMonthlyRevenue = sAgg.total;
  }

  let scopedDevelopments: Array<Record<string, unknown>> = [];
  if (isFullViewer(user)) {
    scopedDevelopments = db
      .prepare(
        `SELECT d.*, c.name AS council_name, u.name AS unit_name
         FROM developments d JOIN councils c ON c.id = d.council_id JOIN units u ON u.id = d.unit_id
         ORDER BY d.id DESC LIMIT 8`
      )
      .all() as Array<Record<string, unknown>>;
  } else if (user.scope === 'council_chair' && user.council_id) {
    scopedDevelopments = db
      .prepare(
        `SELECT d.*, c.name AS council_name, u.name AS unit_name
         FROM developments d JOIN councils c ON c.id = d.council_id JOIN units u ON u.id = d.unit_id
         WHERE d.council_id = ? ORDER BY d.id DESC LIMIT 8`
      )
      .all(user.council_id) as Array<Record<string, unknown>>;
  } else if (user.unit_id) {
    scopedDevelopments = db
      .prepare(
        `SELECT d.*, c.name AS council_name, u.name AS unit_name
         FROM developments d JOIN councils c ON c.id = d.council_id JOIN units u ON u.id = d.unit_id
         WHERE d.unit_id = ? ORDER BY d.id DESC LIMIT 8`
      )
      .all(user.unit_id) as Array<Record<string, unknown>>;
  }

  res.json({
    unreadNotifications,
    activeEmergencies: activeEmergencies.map((e) => ({
      ...e,
      attachments: loadAttachments(parseIds(e.attachment_ids_json)),
    })),
    myOpenTasks,
    unitMonthlyDevelopments,
    unitMonthlySalesCount,
    unitMonthlyRevenue,
    recentDevelopments: scopedDevelopments,
  });
});

// =========================================================================
// VITE MIDDLEWARE & STATIC SERVING
// =========================================================================

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`THE WITCHES COMMUNITY PORTAL listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup error:', err);
  process.exit(1);
});
