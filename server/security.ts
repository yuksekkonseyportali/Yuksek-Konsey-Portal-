import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';
import type { PortalUser, RoleScope } from '../src/types/portal.ts';

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length > 0
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const SESSION_IDLE_MINUTES = 30;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(token).digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export interface AuthRequest extends Request {
  user?: PortalUser;
  sessionTokenHash?: string;
}

export function mapUserRow(row: Record<string, unknown>): PortalUser {
  let permissions: string[] = [];
  try {
    permissions = JSON.parse(String(row.permissions_json || '[]'));
  } catch {
    permissions = [];
  }
  return {
    id: Number(row.id),
    username: String(row.username),
    full_name: String(row.full_name),
    role_key: String(row.role_key),
    role_title: String(row.role_title),
    scope: String(row.scope) as RoleScope,
    council_id: row.council_id != null ? Number(row.council_id) : null,
    council_name: row.council_name != null ? String(row.council_name) : null,
    unit_id: row.unit_id != null ? Number(row.unit_id) : null,
    unit_name: row.unit_name != null ? String(row.unit_name) : null,
    unit_slug: row.unit_slug != null ? String(row.unit_slug) : null,
    custom_title: String(row.custom_title || ''),
    permissions,
    is_active: Number(row.is_active),
    is_archived: Number(row.is_archived),
    must_change_password: Number(row.must_change_password),
    has_active_session: row.has_active_session != null ? Number(row.has_active_session) : undefined,
    last_login_at: row.last_login_at != null ? String(row.last_login_at) : null,
    created_at: String(row.created_at),
  };
}

export function getUserById(userId: number): PortalUser | null {
  const row = db
    .prepare(
      `SELECT u.*, c.name AS council_name, un.name AS unit_name, un.slug AS unit_slug
       FROM users u
       LEFT JOIN councils c ON c.id = u.council_id
       LEFT JOIN units un ON un.id = u.unit_id
       WHERE u.id = ?`
    )
    .get(userId) as Record<string, unknown> | undefined;
  return row ? mapUserRow(row) : null;
}

export function expireStaleSessions() {
  db.prepare(
    `UPDATE sessions
     SET is_active = 0
     WHERE is_active = 1
       AND datetime(last_seen_at, '+${SESSION_IDLE_MINUTES} minutes') < datetime('now')`
  ).run();
}

export function authenticateMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  expireStaleSessions();
  const authHeader = req.headers.authorization;
  let rawToken = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    rawToken = authHeader.slice(7).trim();
  }
  if (!rawToken) {
    res.status(401).json({ error: 'Oturum doğrulanamadı. Lütfen giriş yapın.' });
    return;
  }

  const tokenHash = hashToken(rawToken);
  const session = db
    .prepare(
      `SELECT s.id, s.user_id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.is_active = 1 AND u.is_active = 1 AND u.is_archived = 0`
    )
    .get(tokenHash) as { id: number; user_id: number } | undefined;

  if (!session) {
    res.status(401).json({ error: 'Oturumunuz sona ermiş veya geçersiz. Tekrar giriş yapın.' });
    return;
  }

  db.prepare(`UPDATE sessions SET last_seen_at = datetime('now') WHERE id = ?`).run(session.id);

  const user = getUserById(session.user_id);
  if (!user || !user.is_active || user.is_archived) {
    res.status(403).json({ error: 'Hesabınız pasif veya arşivlenmiş durumda.' });
    return;
  }

  req.user = user;
  req.sessionTokenHash = tokenHash;
  next();
}

export function isTopExecutive(user: PortalUser): boolean {
  return user.scope === 'top_executive';
}

export function isHighCouncil(user: PortalUser): boolean {
  return user.scope === 'high_council';
}

export function isFullViewer(user: PortalUser): boolean {
  return isTopExecutive(user) || isHighCouncil(user);
}

export function canAccessCouncil(user: PortalUser, councilId: number): boolean {
  if (isFullViewer(user)) return true;
  if (user.scope === 'council_chair' && user.council_id === councilId) return true;
  return false;
}

export function canAccessUnit(user: PortalUser, unitId: number, councilId?: number | null): boolean {
  if (isFullViewer(user)) return true;
  if (user.scope === 'unit_head' && user.unit_id === unitId) return true;
  if (user.scope === 'council_chair') {
    if (councilId != null) return user.council_id === councilId;
    const unit = db.prepare('SELECT council_id FROM units WHERE id = ?').get(unitId) as
      | { council_id: number }
      | undefined;
    return unit ? user.council_id === unit.council_id : false;
  }
  return false;
}

export function canEditUnit(user: PortalUser, unitId: number): boolean {
  if (isTopExecutive(user)) return true;
  if (user.scope === 'unit_head' && user.unit_id === unitId) return true;
  return false;
}

export function canSendEmergency(user: PortalUser): boolean {
  return isTopExecutive(user) || user.unit_slug === 'guvenlik-ve-kriz';
}

export function canSendDirectives(user: PortalUser): boolean {
  return (
    isTopExecutive(user) ||
    user.scope === 'council_chair' ||
    user.unit_slug === 'reklam-ve-kampanya' ||
    user.unit_slug === 'ic-istihbarat' ||
    user.unit_slug === 'dis-istihbarat' ||
    user.unit_slug === 'guvenlik-ve-kriz'
  );
}

export function recordSecurityEvent(
  eventType: string,
  detail: string,
  user?: { id?: number; username?: string },
  ip?: string
) {
  db.prepare(
    `INSERT INTO security_events (user_id, username, event_type, detail, ip_address)
     VALUES (?, ?, ?, ?, ?)`
  ).run(user?.id ?? null, user?.username ?? '', eventType, detail, ip ?? '');
}

export function recordHighCouncilLog(params: {
  actor: PortalUser | null;
  actionType: string;
  description: string;
  councilName?: string;
  unitName?: string;
  relatedEntityType?: string;
  relatedEntityId?: number;
  attachmentIds?: number[];
}) {
  const now = new Date();
  const eventDate = now.toISOString().slice(0, 10);
  const eventTime = now.toTimeString().slice(0, 8);
  db.prepare(
    `INSERT INTO high_council_logs (
       actor_id, actor_name, actor_username, actor_title,
       council_name, unit_name, action_type, event_date, event_time,
       description, related_entity_type, related_entity_id, attachment_ids_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.actor?.id ?? null,
    params.actor?.full_name ?? 'Sistem',
    params.actor?.username ?? 'sistem',
    params.actor ? params.actor.custom_title || params.actor.role_title : 'Otomatik Kayıt',
    params.councilName ?? params.actor?.council_name ?? 'Üst Yönetim',
    params.unitName ?? params.actor?.unit_name ?? 'Merkez',
    params.actionType,
    eventDate,
    eventTime,
    params.description,
    params.relatedEntityType ?? null,
    params.relatedEntityId ?? null,
    JSON.stringify(params.attachmentIds ?? [])
  );
}
