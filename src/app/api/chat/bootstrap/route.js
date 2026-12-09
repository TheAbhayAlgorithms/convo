import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../lib/auth.js';

function isRecentlyOnline(lastSeenAt) {
  if (!lastSeenAt) return false;
  return Date.now() - new Date(lastSeenAt).getTime() < 15000;
}

export async function GET(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const now = new Date().toISOString();
    await db.run('UPDATE users SET last_seen_at = ? WHERE user_id = ?', [now, currentUser.user_id]);

    const userRows = await db.all(
      'SELECT user_id, display_name, last_seen_at FROM users WHERE is_active = 1 ORDER BY display_name ASC'
    );

    const users = userRows.map((u) => ({
      userId: u.user_id,
      displayName: u.display_name,
      lastSeenAt: u.last_seen_at,
      online: u.user_id === currentUser.user_id ? true : isRecentlyOnline(u.last_seen_at),
    }));

    return NextResponse.json({
      user: {
        userId: currentUser.user_id,
        displayName: currentUser.display_name,
      },
      users,
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
