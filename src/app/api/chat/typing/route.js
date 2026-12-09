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
    const groupId = typeof body?.groupId === 'string' ? body.groupId.trim() : '';
    const recipientId = typeof body?.recipientId === 'string' ? body.recipientId.trim() : '';
    const isTyping = Boolean(body?.isTyping);

    if (!groupId && !recipientId) {
      return NextResponse.json({ error: 'Provide groupId or recipientId' }, { status: 400 });
    }

    let conversationKey;
    if (groupId) {
      const membership = await db.get(
        'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
        [groupId, currentUser.user_id]
      );
      if (!membership || membership.status !== 'accepted') {
        return NextResponse.json({ error: 'Not a member of this group' }, { status: 403 });
      }
      conversationKey = `group:${groupId}`;
    } else {
      // Key from the recipient's perspective so recipient polling `dm:<senderId>` sees it
      conversationKey = `dm:${recipientId}:from:${currentUser.user_id}`;
    }

    if (!isTyping) {
      await db.run(
        'DELETE FROM typing_status WHERE conversation_key = ? AND user_id = ?',
        [conversationKey, currentUser.user_id]
      );
      return NextResponse.json({ ok: true });
    }

    const expiresAt = new Date(Date.now() + 3500).toISOString();
    const existing = await db.get(
      'SELECT expires_at FROM typing_status WHERE conversation_key = ? AND user_id = ?',
      [conversationKey, currentUser.user_id]
    );

    if (existing) {
      await db.run(
        'UPDATE typing_status SET display_name = ?, expires_at = ? WHERE conversation_key = ? AND user_id = ?',
        [currentUser.display_name, expiresAt, conversationKey, currentUser.user_id]
      );
    } else {
      await db.run(
        'INSERT INTO typing_status (conversation_key, user_id, display_name, expires_at) VALUES (?, ?, ?, ?)',
        [conversationKey, currentUser.user_id, currentUser.display_name, expiresAt]
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
