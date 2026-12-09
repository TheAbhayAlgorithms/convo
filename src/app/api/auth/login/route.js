import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { cookieOptions, createSession, USER_COOKIE, verifyPin } from '../../../../lib/auth.js';

export async function POST(request) {
  try {
    const db = getDb();
    const body = await request.json().catch(() => ({}));
    const userIdInput = typeof body?.userId === 'string' ? body.userId.trim() : '';
    const pinInput = typeof body?.pin === 'string' ? body.pin.trim() : '';

    if (!userIdInput || !pinInput) {
      return NextResponse.json({ error: 'User ID and PIN are required' }, { status: 400 });
    }

    const user = await db.get(
      'SELECT user_id, display_name, pin_hash, pin_salt, is_active FROM users WHERE user_id = ?',
      [userIdInput]
    );

    if (!user || !verifyPin(pinInput, user.pin_salt, user.pin_hash)) {
      return NextResponse.json({ error: 'Invalid User ID or PIN' }, { status: 401 });
    }

    if (!user.is_active) {
      return NextResponse.json({ error: 'This account has been disabled by the administrator' }, { status: 403 });
    }

    const now = new Date().toISOString();
    await db.run('UPDATE users SET last_seen_at = ? WHERE user_id = ?', [now, user.user_id]);

    const { rawToken, expiresAt } = await createSession(db, { userId: user.user_id, role: 'user' });
    const res = NextResponse.json({
      user: {
        userId: user.user_id,
        displayName: user.display_name,
      },
    });
    res.cookies.set(USER_COOKIE, rawToken, cookieOptions(expiresAt));
    return res;
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
