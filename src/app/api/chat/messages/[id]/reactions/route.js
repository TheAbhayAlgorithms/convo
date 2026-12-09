import { NextResponse } from 'next/server';
import { getDb } from '../../../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../../../lib/auth.js';
import {
  broadcastRealtimeEvent,
  getConversationScopeKey,
  getRealtimeChannelName,
} from '../../../../../../lib/realtime-server.js';

function summarizeReactions(rows) {
  const byEmoji = new Map();
  for (const r of rows) {
    if (!byEmoji.has(r.emoji)) {
      byEmoji.set(r.emoji, []);
    }
    byEmoji.get(r.emoji).push(r.user_id);
  }
  return Array.from(byEmoji.entries()).map(([emoji, userIds]) => ({
    emoji,
    count: userIds.length,
    userIds,
  }));
}

export async function POST(request, context) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { id: rawId } = await context.params;
    const messageId = Number.parseInt(rawId, 10);
    if (!Number.isFinite(messageId) || messageId <= 0) {
      return NextResponse.json({ error: 'Invalid message ID' }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const emoji = typeof body?.emoji === 'string' ? body.emoji.trim() : '';
    if (!emoji || emoji.length > 16) {
      return NextResponse.json({ error: 'Valid emoji is required' }, { status: 400 });
    }

    const msg = await db.get(
      'SELECT m.id, m.sender_id, m.group_id, m.recipient_id, m.deleted_at FROM messages m WHERE m.id = ?',
      [messageId]
    );
    if (!msg) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }
    if (msg.deleted_at) {
      return NextResponse.json({ error: 'Cannot react to a deleted message' }, { status: 400 });
    }

    if (msg.group_id) {
      const membership = await db.get(
        'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
        [msg.group_id, currentUser.user_id]
      );
      if (!membership || membership.status !== 'accepted') {
        return NextResponse.json({ error: 'You are not a member of this group' }, { status: 403 });
      }
    } else {
      const me = currentUser.user_id.toLowerCase();
      const s = String(msg.sender_id || '').toLowerCase();
      const r = String(msg.recipient_id || '').toLowerCase();
      if (me !== s && me !== r) {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 });
      }
    }

    const existing = await db.get(
      'SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
      [messageId, currentUser.user_id, emoji]
    );

    if (existing) {
      await db.run(
        'DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
        [messageId, currentUser.user_id, emoji]
      );
    } else {
      await db.run(
        'INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
        [messageId, currentUser.user_id, emoji, new Date().toISOString()]
      );
    }

    const rows = await db.all(
      'SELECT user_id, emoji FROM message_reactions WHERE message_id = ?',
      [messageId]
    );
    const reactions = summarizeReactions(rows);

    const convScope = msg.group_id
      ? getConversationScopeKey('group', msg.group_id)
      : getConversationScopeKey('dm', msg.sender_id, msg.recipient_id);

    await broadcastRealtimeEvent(getRealtimeChannelName(convScope), 'reactions_updated', {
      messageId,
      reactions,
    });

    return NextResponse.json({ ok: true, messageId, reactions });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
