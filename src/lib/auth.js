import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const USER_COOKIE = 'sendit_session';
export const ADMIN_COOKIE = 'sendit_admin';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export function hashPin(pin, existingSalt = null) {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPin(pin, salt, expectedHash) {
  const { hash } = hashPin(pin, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function generateUserId(db) {
  for (let i = 0; i < 20; i++) {
    const num = crypto.randomInt(1000, 9999);
    const candidate = `USR-${num}`;
    if (!(await db.get('SELECT 1 FROM users WHERE user_id = ?', [candidate]))) return candidate;
  }
  return `USR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export function generatePin(length = 6) {
  let pin = '';
  for (let i = 0; i < length; i++) {
    pin += crypto.randomInt(0, 10).toString();
  }
  return pin;
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createSession(db, { userId = null, role }) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await db.run(
    'INSERT INTO sessions (token_hash, user_id, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    [tokenHash, userId, role, now.toISOString(), expiresAt.toISOString()]
  );

  return { rawToken, expiresAt };
}

export async function getSession(db, rawToken, expectedRole) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const tokenHash = hashToken(rawToken);
  const session = await db.get(
    'SELECT token_hash, user_id, role, expires_at FROM sessions WHERE token_hash = ?',
    [tokenHash]
  );

  if (!session || session.role !== expectedRole) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    await db.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
    return null;
  }

  if (expectedRole === 'user') {
    const user = await db.get(
      'SELECT user_id, display_name, is_active FROM users WHERE user_id = ?',
      [session.user_id]
    );
    if (!user || !user.is_active) {
      await db.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
      return null;
    }
    return { ...session, user };
  }

  return session;
}

export async function deleteSession(db, rawToken) {
  if (!rawToken) return;
  await db.run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(rawToken)]);
}

export async function deleteUserSessions(db, userId) {
  await db.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
}

export function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

const DEFAULT_DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'sendit-data')
  : path.join(process.cwd(), 'data');

export function resolveAdminSecret(dataDir = DEFAULT_DATA_DIR) {
  if (process.env.ADMIN_SECRET && process.env.ADMIN_SECRET.trim().length > 0) {
    return process.env.ADMIN_SECRET.trim();
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const secretFile = path.join(dataDir, 'admin.secret');
  if (fs.existsSync(secretFile)) {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing) return existing;
  }
  const generated = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(secretFile, `${generated}\n`, { mode: 0o600 });
  return generated;
}

export function verifyAdminSecret(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function requireUserFromRequest(request, db) {
  const cookies = parseCookies(request.headers.get('cookie') || '');
  const session = await getSession(db, cookies[USER_COOKIE], 'user');
  return session ? session.user : null;
}

export async function requireAdminFromRequest(request, db) {
  const cookies = parseCookies(request.headers.get('cookie') || '');
  return getSession(db, cookies[ADMIN_COOKIE], 'admin');
}

export function cookieOptions(expiresAt) {
  return {
    httpOnly: true,
    path: '/',
    sameSite: 'lax',
    maxAge: Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)),
  };
}

export function createSignedAttachmentUrl(attachmentId, ttlMs = 1000 * 60 * 60) {
  const exp = Date.now() + ttlMs;
  const secret = resolveAdminSecret();
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${attachmentId}:${exp}`)
    .digest('hex');
  return `/api/chat/attachments/${encodeURIComponent(attachmentId)}?exp=${exp}&sig=${sig}`;
}

export function verifyAttachmentSignature(attachmentId, expStr, sig) {
  const exp = Number.parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp <= Date.now() || typeof sig !== 'string') return false;
  const secret = resolveAdminSecret();
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${attachmentId}:${exp}`)
    .digest('hex');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
