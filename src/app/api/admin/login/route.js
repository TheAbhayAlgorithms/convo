import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import {
  ADMIN_COOKIE,
  cookieOptions,
  createSession,
  resolveAdminSecret,
  verifyAdminSecret,
} from '../../../../lib/auth.js';

export async function POST(request) {
  try {
    const db = getDb();
    const adminSecret = resolveAdminSecret();
    const body = await request.json().catch(() => ({}));
    const secret = typeof body?.secret === 'string' ? body.secret.trim() : '';

    if (!verifyAdminSecret(secret, adminSecret)) {
      return NextResponse.json({ error: 'Invalid admin key' }, { status: 401 });
    }

    const { rawToken, expiresAt } = await createSession(db, { role: 'admin' });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(ADMIN_COOKIE, rawToken, cookieOptions(expiresAt));
    return res;
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
