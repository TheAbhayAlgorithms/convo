import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../lib/auth.js';

export async function POST(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const memberIds = Array.isArray(body?.memberIds) ? body.memberIds : [];

    if (!name || name.length > 50) {
      return NextResponse.json({ error: 'Group name is required (max 50 characters)' }, { status: 400 });
    }

    const uniqueInvites = [
      ...new Set(
        memberIds
          .filter((id) => typeof id === 'string')
          .map((id) => id.trim())
          .filter((id) => id && id.toLowerCase() !== currentUser.user_id.toLowerCase())
      ),
    ];

    if (uniqueInvites.length === 0) {
      return NextResponse.json({ error: 'Select at least one user to invite' }, { status: 400 });
    }

    const groupId = `GRP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();

    await db.run(
      'INSERT INTO groups (id, name, created_by, created_at) VALUES (?, ?, ?, ?)',
      [groupId, name, currentUser.user_id, now]
    );

    await db.run(
      'INSERT INTO group_members (group_id, user_id, status, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [groupId, currentUser.user_id, 'accepted', 'admin', currentUser.user_id, now]
    );

    for (const targetId of uniqueInvites) {
      const peer = await db.get('SELECT user_id, is_active FROM users WHERE user_id = ?', [targetId]);
      if (peer && peer.is_active) {
        await db.run(
          'INSERT INTO group_members (group_id, user_id, status, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [groupId, peer.user_id, 'pending', 'member', currentUser.user_id, now]
        );
      }
    }

    return NextResponse.json(
      {
        group: {
          id: groupId,
          name,
          memberCount: 1,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
