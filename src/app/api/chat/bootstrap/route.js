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

    const groupRows = await db.all(
      `SELECT g.id, g.name, g.created_at,
        (SELECT COUNT(*) FROM group_members m2 WHERE m2.group_id = g.id AND m2.status = 'accepted') AS member_count
       FROM groups g
       JOIN group_members gm ON gm.group_id = g.id
       WHERE gm.user_id = ? AND gm.status = 'accepted'
       ORDER BY g.created_at DESC`,
      [currentUser.user_id]
    );

    const groups = groupRows.map((g) => ({
      id: g.id,
      name: g.name,
      memberCount: Number(g.member_count || 1),
    }));

    const inviteRows = await db.all(
      `SELECT gm.group_id, g.name AS group_name, u.display_name AS invited_by_name, gm.created_at
       FROM group_members gm
       JOIN groups g ON g.id = gm.group_id
       LEFT JOIN users u ON u.user_id = gm.invited_by
       WHERE gm.user_id = ? AND gm.status = 'pending'
       ORDER BY gm.created_at DESC`,
      [currentUser.user_id]
    );

    const groupInvites = inviteRows.map((inv) => ({
      groupId: inv.group_id,
      groupName: inv.group_name,
      invitedByName: inv.invited_by_name || 'Someone',
    }));

    const dmInbox = await db.all(
      `SELECT sender_id, id FROM messages
       WHERE recipient_id = ? AND group_id IS NULL AND channel_id IS NULL
       ORDER BY id DESC
       LIMIT 100`,
      [currentUser.user_id]
    );

    const groupInbox = await db.all(
      `SELECT m.group_id, m.id FROM messages m
       JOIN group_members gm ON gm.group_id = m.group_id
       WHERE gm.user_id = ? AND gm.status = 'accepted' AND m.sender_id != ?
       ORDER BY m.id DESC
       LIMIT 100`,
      [currentUser.user_id, currentUser.user_id]
    );

    return NextResponse.json({
      user: {
        userId: currentUser.user_id,
        displayName: currentUser.display_name,
      },
      users,
      groups,
      groupInvites,
      recentIncoming: {
        dms: dmInbox.map((r) => ({ senderId: r.sender_id, id: Number(r.id) })),
        groups: groupInbox.map((r) => ({ groupId: r.group_id, id: Number(r.id) })),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
