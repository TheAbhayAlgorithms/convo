import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../lib/auth.js';
import {
  broadcastRealtimeEvent,
  getConversationScopeKey,
  getRealtimeChannelName,
} from '../../../../lib/realtime-server.js';

export async function POST(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const conversationKey = typeof body?.conversationKey === 'string' ? body.conversationKey.trim() : '';
    const lastReadId = Number.parseInt(body?.lastReadId, 10) || 0;

    if (!conversationKey || lastReadId <= 0) {
      return NextResponse.json({ error: 'Valid conversationKey and lastReadId are required' }, { status: 400 });
    }

    let isRemovedMember = false;
    if (conversationKey.startsWith('group:')) {
      const groupId = conversationKey.slice('group:'.length);
      const membership = await db.get(
        'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
        [groupId, currentUser.user_id]
      );
      if (!membership || (membership.status !== 'accepted' && membership.status !== 'removed')) {
        return NextResponse.json({ error: 'Not a member of this group' }, { status: 403 });
      }
      isRemovedMember = membership.status === 'removed';
    } else if (!conversationKey.startsWith('dm:')) {
      return NextResponse.json({ error: 'Invalid conversationKey' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const existing = await db.get(
      'SELECT last_read_id FROM conversation_reads WHERE user_id = ? AND conversation_key = ?',
      [currentUser.user_id, conversationKey]
    );

    let effectiveReadId = lastReadId;
    if (!existing) {
      await db.run(
        'INSERT INTO conversation_reads (user_id, conversation_key, last_read_id, updated_at) VALUES (?, ?, ?, ?)',
        [currentUser.user_id, conversationKey, lastReadId, now]
      );
    } else if (lastReadId > Number(existing.last_read_id || 0)) {
      await db.run(
        'UPDATE conversation_reads SET last_read_id = ?, updated_at = ? WHERE user_id = ? AND conversation_key = ?',
        [lastReadId, now, currentUser.user_id, conversationKey]
      );
    } else {
      effectiveReadId = Number(existing.last_read_id || 0);
    }

    const scopeKey = conversationKey.startsWith('group:')
      ? getConversationScopeKey('group', conversationKey.slice('group:'.length))
      : getConversationScopeKey('dm', currentUser.user_id, conversationKey.slice('dm:'.length));

    if (!isRemovedMember) {
      await broadcastRealtimeEvent(getRealtimeChannelName(scopeKey), 'read', {
        userId: currentUser.user_id,
        displayName: currentUser.display_name,
        lastReadId: effectiveReadId,
      });
    }

    return NextResponse.json({ ok: true, lastReadId: effectiveReadId });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
