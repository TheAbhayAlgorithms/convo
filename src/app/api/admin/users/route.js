import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import {
  generatePin,
  generateUserId,
  hashPin,
  requireAdminFromRequest,
} from '../../../../lib/auth.js';

function isRecentlyOnline(lastSeenAt) {
  if (!lastSeenAt) return false;
  return Date.now() - new Date(lastSeenAt).getTime() < 15000;
}

export async function GET(request) {
  try {
    const db = getDb();
    if (!(await requireAdminFromRequest(request, db))) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 });
    }

    const rows = await db.all(
      'SELECT user_id, display_name, pin_code, is_active, created_at, last_seen_at FROM users ORDER BY created_at DESC'
    );

    const users = rows.map((u) => ({
      userId: u.user_id,
      displayName: u.display_name,
      pin: u.pin_code || null,
      isActive: Boolean(u.is_active),
      createdAt: u.created_at,
      lastSeenAt: u.last_seen_at,
      online: isRecentlyOnline(u.last_seen_at),
    }));

    return NextResponse.json({ users });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const db = getDb();
    if (!(await requireAdminFromRequest(request, db))) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
    const customUserId = typeof body?.userId === 'string' ? body.userId.trim() : '';
    const customPin = typeof body?.pin === 'string' ? body.pin.trim() : '';

    if (!displayName || displayName.length > 50) {
      return NextResponse.json({ error: 'Display name is required (max 50 characters)' }, { status: 400 });
    }

    let userId = customUserId;
    if (userId) {
      if (!/^[a-zA-Z0-9_-]{3,24}$/.test(userId)) {
        return NextResponse.json(
          { error: 'User ID must be 3-24 characters (letters, numbers, hyphens, underscores)' },
          { status: 400 }
        );
      }
      const exists = await db.get('SELECT 1 FROM users WHERE user_id = ?', [userId]);
      if (exists) {
        return NextResponse.json({ error: `User ID "${userId}" is already taken` }, { status: 409 });
      }
    } else {
      userId = await generateUserId(db);
    }

    let pin = customPin;
    if (pin) {
      if (pin.length < 4 || pin.length > 32) {
        return NextResponse.json({ error: 'PIN / access code must be 4-32 characters' }, { status: 400 });
      }
    } else {
      pin = generatePin(6);
    }

    const { salt, hash } = hashPin(pin);
    const createdAt = new Date().toISOString();

    await db.run(
      'INSERT INTO users (user_id, display_name, pin_hash, pin_salt, pin_code, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
      [userId, displayName, hash, salt, pin, createdAt]
    );

    return NextResponse.json(
      {
        user: {
          userId,
          displayName,
          pin,
          isActive: true,
          createdAt,
          lastSeenAt: null,
          online: false,
        },
        credentials: { userId, pin },
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
