import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../lib/auth.js';

export async function GET(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const dmWith = (searchParams.get('dmWith') || '').trim();
    const groupId = (searchParams.get('groupId') || '').trim();
    const limit = Math.min(100, Math.max(1, Number.parseInt(searchParams.get('limit') || '50', 10) || 50));

    if (!dmWith && !groupId) {
      return NextResponse.json({ error: 'Provide dmWith or groupId' }, { status: 400 });
    }

    let rows;
    if (groupId) {
      const membership = await db.get(
        'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
        [groupId, currentUser.user_id]
      );
      if (!membership || membership.status !== 'accepted') {
        return NextResponse.json({ error: 'You are not a member of this group' }, { status: 403 });
      }

      rows = await db.all(
        `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.recipient_id, m.content, m.created_at
         FROM messages m
         JOIN users u ON u.user_id = m.sender_id
         WHERE m.group_id = ?
         ORDER BY m.id DESC
         LIMIT ?`,
        [groupId, limit]
      );
    } else {
      const peer = await db.get('SELECT user_id FROM users WHERE user_id = ?', [dmWith]);
      if (!peer) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }

      rows = await db.all(
        `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.recipient_id, m.content, m.created_at
         FROM messages m
         JOIN users u ON u.user_id = m.sender_id
         WHERE m.channel_id IS NULL AND m.group_id IS NULL
           AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
         ORDER BY m.id DESC
         LIMIT ?`,
        [currentUser.user_id, peer.user_id, peer.user_id, currentUser.user_id, limit]
      );
    }

    const messages = rows.reverse().map((r) => ({
      id: r.id,
      senderId: r.sender_id,
      senderName: r.sender_name,
      groupId: r.group_id || null,
      recipientId: r.recipient_id || null,
      content: r.content,
      createdAt: r.created_at,
    }));

    return NextResponse.json({ messages });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const content = typeof body?.content === 'string' ? body.content.trim() : '';
    if (!content || content.length > 2000) {
      return NextResponse.json({ error: 'Message content must be 1-2000 characters' }, { status: 400 });
    }

    const groupId = typeof body?.groupId === 'string' ? body.groupId.trim() : '';
    const recipientId = typeof body?.recipientId === 'string' ? body.recipientId.trim() : '';
    if (!groupId && !recipientId) {
      return NextResponse.json({ error: 'Provide groupId or recipientId' }, { status: 400 });
    }

    const createdAt = new Date().toISOString();
    await db.run('UPDATE users SET last_seen_at = ? WHERE user_id = ?', [createdAt, currentUser.user_id]);

    if (groupId) {
      const membership = await db.get(
        'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
        [groupId, currentUser.user_id]
      );
      if (!membership || membership.status !== 'accepted') {
        return NextResponse.json({ error: 'You are not a member of this group' }, { status: 403 });
      }

      const result = await db.run(
        'INSERT INTO messages (sender_id, channel_id, group_id, recipient_id, content, created_at) VALUES (?, NULL, ?, NULL, ?, ?)',
        [currentUser.user_id, groupId, content, createdAt]
      );

      return NextResponse.json(
        {
          message: {
            id: Number(result.lastInsertRowid),
            senderId: currentUser.user_id,
            senderName: currentUser.display_name,
            groupId,
            recipientId: null,
            content,
            createdAt,
          },
        },
        { status: 201 }
      );
    }

    const peer = await db.get('SELECT user_id, is_active FROM users WHERE user_id = ?', [recipientId]);
    if (!peer || !peer.is_active) {
      return NextResponse.json({ error: 'Recipient not found' }, { status: 404 });
    }

    const result = await db.run(
      'INSERT INTO messages (sender_id, channel_id, recipient_id, content, created_at) VALUES (?, NULL, ?, ?, ?)',
      [currentUser.user_id, peer.user_id, content, createdAt]
    );

    return NextResponse.json(
      {
        message: {
          id: Number(result.lastInsertRowid),
          senderId: currentUser.user_id,
          senderName: currentUser.display_name,
          groupId: null,
          recipientId: peer.user_id,
          content,
          createdAt,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
