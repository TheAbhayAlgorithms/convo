import { NextResponse } from 'next/server';
import { getDb } from '../../../../../../lib/db.js';
import {
  deleteUserSessions,
  generatePin,
  hashPin,
  requireAdminFromRequest,
} from '../../../../../../lib/auth.js';

export async function POST(request, context) {
  try {
    const db = getDb();
    if (!(await requireAdminFromRequest(request, db))) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 });
    }

    const { userId: targetId } = await context.params;
    const user = await db.get('SELECT user_id FROM users WHERE user_id = ?', [targetId]);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const body = await request.json().catch(() => ({}));
    const customPin = typeof body?.pin === 'string' ? body.pin.trim() : '';
    let pin = customPin;
    if (pin) {
      if (pin.length < 4 || pin.length > 32) {
        return NextResponse.json({ error: 'PIN / access code must be 4-32 characters' }, { status: 400 });
      }
    } else {
      pin = generatePin(6);
    }

    const { salt, hash } = hashPin(pin);
    await db.run('UPDATE users SET pin_hash = ?, pin_salt = ?, pin_code = ? WHERE user_id = ?', [
      hash,
      salt,
      pin,
      user.user_id,
    ]);
    await deleteUserSessions(db, user.user_id);

    return NextResponse.json({
      credentials: {
        userId: user.user_id,
        pin,
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
