import { NextResponse } from 'next/server';
import { getDb } from '../../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../../lib/auth.js';
import {
  broadcastRealtimeEvent,
  getConversationScopeKey,
  getRealtimeChannelName,
} from '../../../../../lib/realtime-server.js';

async function loadAndAuthorizeOwnMessage(db, messageId, currentUser) {
  const id = Number.parseInt(messageId, 10);
  if (!Number.isFinite(id) || id <= 0) {
    return { error: NextResponse.json({ error: 'Invalid message ID' }, { status: 400 }) };
  }

  const msg = await db.get(
    `SELECT m.id, m.sender_id, m.group_id, m.recipient_id, m.content, m.edited_at, m.deleted_at
     FROM messages m
     WHERE m.id = ?`,
    [id]
  );
  if (!msg) {
    return { error: NextResponse.json({ error: 'Message not found' }, { status: 404 }) };
  }

  if (String(msg.sender_id || '').toLowerCase() !== currentUser.user_id.toLowerCase()) {
    return { error: NextResponse.json({ error: 'You can only modify your own messages' }, { status: 403 }) };
  }

  if (msg.group_id) {
    const membership = await db.get(
      'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
      [msg.group_id, currentUser.user_id]
    );
    if (!membership || membership.status !== 'accepted') {
      return { error: NextResponse.json({ error: 'You are not a member of this group' }, { status: 403 }) };
    }
  }

  return { id, msg };
}

function getConvChannelForMsg(msg, userId) {
  if (msg.group_id) {
    return getRealtimeChannelName(getConversationScopeKey('group', msg.group_id));
  }
  return getRealtimeChannelName(getConversationScopeKey('dm', userId, msg.recipient_id));
}

export async function PATCH(request, context) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { id: rawId } = await context.params;
    const { id, msg, error } = await loadAndAuthorizeOwnMessage(db, rawId, currentUser);
    if (error) return error;

    if (msg.deleted_at) {
      return NextResponse.json({ error: 'Cannot edit a deleted message' }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const content = typeof body?.content === 'string' ? body.content.trim() : '';
    if (!content || content.length > 2000) {
      return NextResponse.json({ error: 'Message must be 1-2000 characters' }, { status: 400 });
    }

    const editedAt = new Date().toISOString();
    const res = await db.run(
      'UPDATE messages SET content = ?, edited_at = ? WHERE id = ? AND sender_id = ?',
      [content, editedAt, id, currentUser.user_id]
    );
    if (!res.changes) {
      return NextResponse.json({ error: 'Unable to update message' }, { status: 403 });
    }

    const updatePayload = { id, content, editedAt, deletedAt: null };
    await broadcastRealtimeEvent(getConvChannelForMsg(msg, currentUser.user_id), 'message_updated', updatePayload);

    return NextResponse.json({ ok: true, ...updatePayload });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request, context) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { id: rawId } = await context.params;
    const { id, msg, error } = await loadAndAuthorizeOwnMessage(db, rawId, currentUser);
    if (error) return error;

    const deletedAt = msg.deleted_at || new Date().toISOString();
    const res = await db.run(
      "UPDATE messages SET content = '', attachment_id = NULL, attachment_name = NULL, attachment_type = NULL, attachment_data = NULL, deleted_at = ? WHERE id = ? AND sender_id = ?",
      [deletedAt, id, currentUser.user_id]
    );
    if (!res.changes) {
      return NextResponse.json({ error: 'Unable to delete message' }, { status: 403 });
    }

    const updatePayload = {
      id,
      content: '',
      attachment: null,
      editedAt: msg.edited_at || null,
      deletedAt,
    };
    await broadcastRealtimeEvent(getConvChannelForMsg(msg, currentUser.user_id), 'message_updated', updatePayload);

    return NextResponse.json({ ok: true, ...updatePayload });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
