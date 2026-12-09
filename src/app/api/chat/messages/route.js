import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { createSignedAttachmentUrl, requireUserFromRequest } from '../../../../lib/auth.js';
import {
  broadcastRealtimeEvent,
  getConversationScopeKey,
  getRealtimeChannelName,
  getUserRealtimeChannel,
} from '../../../../lib/realtime-server.js';

function mapMessageRow(r) {
  let attachment = null;
  if (r.attachment_id) {
    attachment = {
      id: r.attachment_id,
      name: r.attachment_name || 'file',
      mimeType: r.attachment_type || 'application/octet-stream',
      dataUrl: createSignedAttachmentUrl(r.attachment_id),
    };
  } else if (r.attachment_data) {
    attachment = {
      name: r.attachment_name || 'file',
      mimeType: r.attachment_type || 'application/octet-stream',
      dataUrl: r.attachment_data,
    };
  }

  return {
    id: r.id,
    senderId: r.sender_id,
    senderName: r.sender_name,
    groupId: r.group_id || null,
    recipientId: r.recipient_id || null,
    content: r.content,
    attachment,
    createdAt: r.created_at,
  };
}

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
    const afterId = Math.max(0, Number.parseInt(searchParams.get('afterId') || '0', 10) || 0);
    const beforeId = Math.max(0, Number.parseInt(searchParams.get('beforeId') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, Number.parseInt(searchParams.get('limit') || '30', 10) || 30));

    if (!dmWith && !groupId) {
      return NextResponse.json({ error: 'Provide dmWith or groupId' }, { status: 400 });
    }

    const nowIso = new Date().toISOString();
    let rows;
    let typingUsers = [];
    let readReceipts = { peerLastReadId: 0, groupReads: [] };

    if (groupId) {
      const membership = await db.get(
        'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
        [groupId, currentUser.user_id]
      );
      if (!membership || membership.status !== 'accepted') {
        return NextResponse.json({ error: 'You are not a member of this group' }, { status: 403 });
      }

      const msgQuery =
        afterId > 0
          ? db.all(
              `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.recipient_id,
                      m.content, m.attachment_id, m.attachment_name, m.attachment_type, m.attachment_data, m.created_at
               FROM messages m
               JOIN users u ON u.user_id = m.sender_id
               WHERE m.group_id = ? AND m.id > ?
               ORDER BY m.id ASC
               LIMIT ?`,
              [groupId, afterId, limit]
            )
          : beforeId > 0
            ? db.all(
                `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.recipient_id,
                        m.content, m.attachment_id, m.attachment_name, m.attachment_type, m.attachment_data, m.created_at
                 FROM messages m
                 JOIN users u ON u.user_id = m.sender_id
                 WHERE m.group_id = ? AND m.id < ?
                 ORDER BY m.id DESC
                 LIMIT ?`,
                [groupId, beforeId, limit]
              )
            : db.all(
                `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.recipient_id,
                        m.content, m.attachment_id, m.attachment_name, m.attachment_type, m.attachment_data, m.created_at
                 FROM messages m
                 JOIN users u ON u.user_id = m.sender_id
                 WHERE m.group_id = ?
                 ORDER BY m.id DESC
                 LIMIT ?`,
                [groupId, limit]
              );

      const [typingRows, groupReadRows, fetchedRows] = await Promise.all([
        db.all(
          'SELECT user_id, display_name FROM typing_status WHERE conversation_key = ? AND expires_at > ? AND user_id != ?',
          [`group:${groupId}`, nowIso, currentUser.user_id]
        ),
        db.all(
          `SELECT cr.user_id, u.display_name, cr.last_read_id
           FROM conversation_reads cr
           JOIN users u ON u.user_id = cr.user_id
           WHERE cr.conversation_key = ? AND cr.user_id != ?`,
          [`group:${groupId}`, currentUser.user_id]
        ),
        msgQuery,
      ]);

      typingUsers = typingRows.map((t) => ({ userId: t.user_id, displayName: t.display_name }));
      readReceipts.groupReads = groupReadRows.map((r) => ({
        userId: r.user_id,
        displayName: r.display_name,
        lastReadId: Number(r.last_read_id || 0),
      }));
      rows = fetchedRows;

      if (afterId > 0) {
        return NextResponse.json({
          messages: rows.map(mapMessageRow),
          hasMore: false,
          typingUsers,
          readReceipts,
        });
      }
      return NextResponse.json({
        messages: rows.reverse().map(mapMessageRow),
        hasMore: rows.length === limit,
        typingUsers,
        readReceipts,
      });
    } else {
      const peer = await db.get('SELECT user_id FROM users WHERE user_id = ?', [dmWith]);
      if (!peer) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }

      const msgQuery =
        afterId > 0
          ? db.all(
              `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.recipient_id,
                      m.content, m.attachment_id, m.attachment_name, m.attachment_type, m.attachment_data, m.created_at
               FROM messages m
               JOIN users u ON u.user_id = m.sender_id
               WHERE m.channel_id IS NULL AND m.group_id IS NULL AND m.id > ?
                 AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
               ORDER BY m.id ASC
               LIMIT ?`,
              [afterId, currentUser.user_id, peer.user_id, peer.user_id, currentUser.user_id, limit]
            )
          : beforeId > 0
            ? db.all(
                `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.recipient_id,
                        m.content, m.attachment_id, m.attachment_name, m.attachment_type, m.attachment_data, m.created_at
                 FROM messages m
                 JOIN users u ON u.user_id = m.sender_id
                 WHERE m.channel_id IS NULL AND m.group_id IS NULL AND m.id < ?
                   AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
                 ORDER BY m.id DESC
                 LIMIT ?`,
                [beforeId, currentUser.user_id, peer.user_id, peer.user_id, currentUser.user_id, limit]
              )
            : db.all(
                `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.recipient_id,
                        m.content, m.attachment_id, m.attachment_name, m.attachment_type, m.attachment_data, m.created_at
                 FROM messages m
                 JOIN users u ON u.user_id = m.sender_id
                 WHERE m.channel_id IS NULL AND m.group_id IS NULL
                   AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
                 ORDER BY m.id DESC
                 LIMIT ?`,
                [currentUser.user_id, peer.user_id, peer.user_id, currentUser.user_id, limit]
              );

      const [typingRows, peerRead, fetchedRows] = await Promise.all([
        db.all(
          'SELECT user_id, display_name FROM typing_status WHERE conversation_key = ? AND expires_at > ? AND user_id != ?',
          [`dm:${currentUser.user_id}:from:${peer.user_id}`, nowIso, currentUser.user_id]
        ),
        db.get(
          'SELECT last_read_id FROM conversation_reads WHERE user_id = ? AND conversation_key = ?',
          [peer.user_id, `dm:${currentUser.user_id}`]
        ),
        msgQuery,
      ]);

      typingUsers = typingRows.map((t) => ({ userId: t.user_id, displayName: t.display_name }));
      readReceipts.peerLastReadId = Number(peerRead?.last_read_id || 0);
      rows = fetchedRows;

      if (afterId > 0) {
        return NextResponse.json({
          messages: rows.map(mapMessageRow),
          hasMore: false,
          typingUsers,
          readReceipts,
        });
      }
      return NextResponse.json({
        messages: rows.reverse().map(mapMessageRow),
        hasMore: rows.length === limit,
        typingUsers,
        readReceipts,
      });
    }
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
    const attachmentId = typeof body?.attachmentId === 'string' ? body.attachmentId.trim() : '';

    let attName = null;
    let attType = null;
    if (attachmentId) {
      const att = await db.get(
        'SELECT id, file_name, mime_type, size_bytes, conversation_key FROM attachments WHERE id = ?',
        [attachmentId]
      );
      if (!att) {
        return NextResponse.json({ error: 'Attachment not found' }, { status: 404 });
      }
      attName = att.file_name;
      attType = att.mime_type;
    }

    if ((!content && !attachmentId) || content.length > 2000) {
      return NextResponse.json({ error: 'Provide a message or attachment (max 2000 chars)' }, { status: 400 });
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

      const [result, acceptedMembers] = await Promise.all([
        db.run(
          'INSERT INTO messages (sender_id, channel_id, group_id, recipient_id, content, attachment_id, attachment_name, attachment_type, created_at) VALUES (?, NULL, ?, NULL, ?, ?, ?, ?, ?)',
          [currentUser.user_id, groupId, content, attachmentId || null, attName, attType, createdAt]
        ),
        db.all(
          "SELECT user_id FROM group_members WHERE group_id = ? AND status = 'accepted'",
          [groupId]
        ),
      ]);

      const msgPayload = mapMessageRow({
        id: Number(result.lastInsertRowid),
        sender_id: currentUser.user_id,
        sender_name: currentUser.display_name,
        group_id: groupId,
        recipient_id: null,
        content,
        attachment_id: attachmentId || null,
        attachment_name: attName,
        attachment_type: attType,
        created_at: createdAt,
      });

      const convChannel = getRealtimeChannelName(getConversationScopeKey('group', groupId));
      await Promise.allSettled([
        broadcastRealtimeEvent(convChannel, 'message', { message: msgPayload }),
        ...acceptedMembers.map((m) =>
          broadcastRealtimeEvent(getUserRealtimeChannel(m.user_id), 'sidebar_message', {
            targetType: 'group',
            targetId: groupId,
            message: msgPayload,
          })
        ),
      ]);

      return NextResponse.json({ message: msgPayload }, { status: 201 });
    }

    const peer = await db.get('SELECT user_id, is_active FROM users WHERE user_id = ?', [recipientId]);
    if (!peer || !peer.is_active) {
      return NextResponse.json({ error: 'Recipient not found' }, { status: 404 });
    }

    const result = await db.run(
      'INSERT INTO messages (sender_id, channel_id, group_id, recipient_id, content, attachment_id, attachment_name, attachment_type, created_at) VALUES (?, NULL, NULL, ?, ?, ?, ?, ?, ?)',
      [currentUser.user_id, peer.user_id, content, attachmentId || null, attName, attType, createdAt]
    );

    const msgPayload = mapMessageRow({
      id: Number(result.lastInsertRowid),
      sender_id: currentUser.user_id,
      sender_name: currentUser.display_name,
      group_id: null,
      recipient_id: peer.user_id,
      content,
      attachment_id: attachmentId || null,
      attachment_name: attName,
      attachment_type: attType,
      created_at: createdAt,
    });

    const convChannel = getRealtimeChannelName(
      getConversationScopeKey('dm', currentUser.user_id, peer.user_id)
    );
    await Promise.allSettled([
      broadcastRealtimeEvent(convChannel, 'message', { message: msgPayload }),
      broadcastRealtimeEvent(getUserRealtimeChannel(peer.user_id), 'sidebar_message', {
        targetType: 'dm',
        targetId: currentUser.user_id,
        message: msgPayload,
      }),
      broadcastRealtimeEvent(getUserRealtimeChannel(currentUser.user_id), 'sidebar_message', {
        targetType: 'dm',
        targetId: peer.user_id,
        message: msgPayload,
      }),
    ]);

    return NextResponse.json({ message: msgPayload }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
