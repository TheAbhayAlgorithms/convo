import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { createSignedAttachmentUrl, requireUserFromRequest } from '../../../../lib/auth.js';
import { sendWebPushToUsers } from '../../../../lib/push.js';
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

  const replyTo =
    r.reply_to_id && r.reply_sender_id
      ? {
          id: Number(r.reply_to_id),
          senderId: r.reply_sender_id,
          senderName: r.reply_sender_name || r.reply_sender_id,
          content: r.reply_content || '',
          attachmentName: r.reply_attachment_name || null,
          attachmentType: r.reply_attachment_type || null,
        }
      : null;

  return {
    id: r.id,
    senderId: r.sender_id,
    senderName: r.sender_name,
    senderAvatarUrl: null,
    groupId: r.group_id || null,
    recipientId: r.recipient_id || null,
    content: r.deleted_at ? '' : r.content,
    attachment: r.deleted_at ? null : attachment,
    replyTo,
    editedAt: r.edited_at || null,
    deletedAt: r.deleted_at || null,
    reactions: [],
    createdAt: r.created_at,
  };
}

async function attachReactionsToMessages(db, messages) {
  if (!messages || messages.length === 0) return messages;
  const ids = messages.map((m) => Number(m.id)).filter((id) => Number.isFinite(id) && id > 0);
  if (ids.length === 0) return messages;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await db.all(
    `SELECT message_id, user_id, emoji FROM message_reactions WHERE message_id IN (${placeholders})`,
    ids
  );
  const byMsg = new Map();
  for (const r of rows) {
    const mid = Number(r.message_id);
    if (!byMsg.has(mid)) byMsg.set(mid, new Map());
    const emojiMap = byMsg.get(mid);
    if (!emojiMap.has(r.emoji)) emojiMap.set(r.emoji, []);
    emojiMap.get(r.emoji).push(r.user_id);
  }
  return messages.map((m) => {
    const emojiMap = byMsg.get(Number(m.id));
    if (!emojiMap) return m;
    return {
      ...m,
      reactions: Array.from(emojiMap.entries()).map(([emoji, userIds]) => ({
        emoji,
        count: userIds.length,
        userIds,
      })),
    };
  });
}

const MSG_SELECT_COLS = `
  m.id, m.sender_id, u.display_name AS sender_name,
  m.group_id, m.recipient_id,
  m.content, m.attachment_id, m.attachment_name, m.attachment_type, m.attachment_data,
  m.reply_to_id, r.sender_id AS reply_sender_id, ru.display_name AS reply_sender_name,
  r.content AS reply_content, r.attachment_name AS reply_attachment_name, r.attachment_type AS reply_attachment_type,
  m.edited_at, m.deleted_at, m.created_at
`;
const MSG_FROM_JOINS = `
  FROM messages m
  JOIN users u ON u.user_id = m.sender_id
  LEFT JOIN messages r ON r.id = m.reply_to_id
  LEFT JOIN users ru ON ru.user_id = r.sender_id
`;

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
    const q = (searchParams.get('q') || '').trim().slice(0, 100);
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
        'SELECT status, removed_at FROM group_members WHERE group_id = ? AND user_id = ?',
        [groupId, currentUser.user_id]
      );
      if (!membership || (membership.status !== 'accepted' && membership.status !== 'removed')) {
        return NextResponse.json({ error: 'You are not a member of this group' }, { status: 403 });
      }

      const isRemoved = membership.status === 'removed';
      const cutoff = isRemoved && membership.removed_at ? membership.removed_at : null;

      if (q) {
        const pattern = `%${q}%`;
        const searchSql = cutoff
          ? `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
             WHERE m.group_id = ? AND m.created_at <= ? AND m.deleted_at IS NULL
               AND (LOWER(m.content) LIKE LOWER(?) OR LOWER(COALESCE(m.attachment_name, '')) LIKE LOWER(?))
             ORDER BY m.id DESC
             LIMIT 30`
          : `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
             WHERE m.group_id = ? AND m.deleted_at IS NULL
               AND (LOWER(m.content) LIKE LOWER(?) OR LOWER(COALESCE(m.attachment_name, '')) LIKE LOWER(?))
             ORDER BY m.id DESC
             LIMIT 30`;
        const searchParamsList = cutoff ? [groupId, cutoff, pattern, pattern] : [groupId, pattern, pattern];
        const searchRows = await db.all(searchSql, searchParamsList);
        const mapped = await attachReactionsToMessages(db, searchRows.map(mapMessageRow));
        return NextResponse.json({ messages: mapped, query: q });
      }

      const msgQuery =
        afterId > 0
          ? db.all(
              cutoff
                ? `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
                   WHERE m.group_id = ? AND m.id > ? AND m.created_at <= ?
                   ORDER BY m.id ASC
                   LIMIT ?`
                : `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
                   WHERE m.group_id = ? AND m.id > ?
                   ORDER BY m.id ASC
                   LIMIT ?`,
              cutoff ? [groupId, afterId, cutoff, limit] : [groupId, afterId, limit]
            )
          : beforeId > 0
            ? db.all(
                cutoff
                  ? `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
                     WHERE m.group_id = ? AND m.id < ? AND m.created_at <= ?
                     ORDER BY m.id DESC
                     LIMIT ?`
                  : `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
                     WHERE m.group_id = ? AND m.id < ?
                     ORDER BY m.id DESC
                     LIMIT ?`,
                cutoff ? [groupId, beforeId, cutoff, limit] : [groupId, beforeId, limit]
              )
            : db.all(
                cutoff
                  ? `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
                     WHERE m.group_id = ? AND m.created_at <= ?
                     ORDER BY m.id DESC
                     LIMIT ?`
                  : `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
                     WHERE m.group_id = ?
                     ORDER BY m.id DESC
                     LIMIT ?`,
                cutoff ? [groupId, cutoff, limit] : [groupId, limit]
              );

      const [typingRows, groupReadRows, fetchedRows] = await Promise.all([
        isRemoved
          ? Promise.resolve([])
          : db.all(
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
        const mapped = await attachReactionsToMessages(db, rows.map(mapMessageRow));
        return NextResponse.json({
          messages: mapped,
          hasMore: false,
          typingUsers,
          readReceipts,
          membershipStatus: membership.status,
          removedAt: membership.removed_at || null,
        });
      }
      const mapped = await attachReactionsToMessages(db, rows.reverse().map(mapMessageRow));
      return NextResponse.json({
        messages: mapped,
        hasMore: rows.length === limit,
        typingUsers,
        readReceipts,
        membershipStatus: membership.status,
        removedAt: membership.removed_at || null,
      });
    } else {
      const peer = await db.get('SELECT user_id FROM users WHERE user_id = ?', [dmWith]);
      if (!peer) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }

      if (q) {
        const pattern = `%${q}%`;
        const searchRows = await db.all(
          `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
           WHERE m.channel_id IS NULL AND m.group_id IS NULL AND m.deleted_at IS NULL
             AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
             AND (LOWER(m.content) LIKE LOWER(?) OR LOWER(COALESCE(m.attachment_name, '')) LIKE LOWER(?))
           ORDER BY m.id DESC
           LIMIT 30`,
          [currentUser.user_id, peer.user_id, peer.user_id, currentUser.user_id, pattern, pattern]
        );
        const mapped = await attachReactionsToMessages(db, searchRows.map(mapMessageRow));
        return NextResponse.json({ messages: mapped, query: q });
      }

      const msgQuery =
        afterId > 0
          ? db.all(
              `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
               WHERE m.channel_id IS NULL AND m.group_id IS NULL AND m.id > ?
                 AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
               ORDER BY m.id ASC
               LIMIT ?`,
              [afterId, currentUser.user_id, peer.user_id, peer.user_id, currentUser.user_id, limit]
            )
          : beforeId > 0
            ? db.all(
                `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
                 WHERE m.channel_id IS NULL AND m.group_id IS NULL AND m.id < ?
                   AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
                 ORDER BY m.id DESC
                 LIMIT ?`,
                [beforeId, currentUser.user_id, peer.user_id, peer.user_id, currentUser.user_id, limit]
              )
            : db.all(
                `SELECT ${MSG_SELECT_COLS} ${MSG_FROM_JOINS}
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
        const mapped = await attachReactionsToMessages(db, rows.map(mapMessageRow));
        return NextResponse.json({
          messages: mapped,
          hasMore: false,
          typingUsers,
          readReceipts,
        });
      }
      const mapped = await attachReactionsToMessages(db, rows.reverse().map(mapMessageRow));
      return NextResponse.json({
        messages: mapped,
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

    const groupId = typeof body?.groupId === 'string' ? body.groupId.trim() : '';
    const recipientId = typeof body?.recipientId === 'string' ? body.recipientId.trim() : '';
    const replyToIdRaw = Number.parseInt(body?.replyToId, 10) || 0;
    if (!groupId && !recipientId) {
      return NextResponse.json({ error: 'Provide groupId or recipientId' }, { status: 400 });
    }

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
      const expectedKey = groupId
        ? `group:${groupId.toLowerCase()}`
        : `dm:${[currentUser.user_id.toLowerCase(), recipientId.toLowerCase()].sort().join(':')}`;
      if (String(att.conversation_key || '').toLowerCase() !== expectedKey) {
        return NextResponse.json({ error: 'Attachment does not belong to this conversation' }, { status: 403 });
      }
      attName = att.file_name;
      attType = att.mime_type;
    }

    if ((!content && !attachmentId) || content.length > 2000) {
      return NextResponse.json({ error: 'Provide a message or attachment (max 2000 chars)' }, { status: 400 });
    }

    const createdAt = new Date().toISOString();
    await db.run('UPDATE users SET last_seen_at = ? WHERE user_id = ?', [createdAt, currentUser.user_id]);

    let replyRow = null;
    if (replyToIdRaw > 0) {
      replyRow = await db.get(
        `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.recipient_id, m.channel_id,
                m.content, m.attachment_name, m.attachment_type
         FROM messages m
         JOIN users u ON u.user_id = m.sender_id
         WHERE m.id = ?`,
        [replyToIdRaw]
      );
      if (!replyRow) {
        return NextResponse.json({ error: 'Reply target message not found' }, { status: 400 });
      }
      if (groupId) {
        if (!replyRow.group_id || replyRow.group_id.toLowerCase() !== groupId.toLowerCase()) {
          return NextResponse.json({ error: 'Reply target does not belong to this group' }, { status: 400 });
        }
      } else {
        const a = currentUser.user_id.toLowerCase();
        const b = recipientId.toLowerCase();
        const s = String(replyRow.sender_id || '').toLowerCase();
        const r = String(replyRow.recipient_id || '').toLowerCase();
        if (replyRow.group_id || replyRow.channel_id || !((s === a && r === b) || (s === b && r === a))) {
          return NextResponse.json({ error: 'Reply target does not belong to this conversation' }, { status: 400 });
        }
      }
    }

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
          'INSERT INTO messages (sender_id, channel_id, group_id, recipient_id, content, attachment_id, attachment_name, attachment_type, reply_to_id, created_at) VALUES (?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?)',
          [
            currentUser.user_id,
            groupId,
            content,
            attachmentId || null,
            attName,
            attType,
            replyRow ? replyRow.id : null,
            createdAt,
          ]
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
        reply_to_id: replyRow ? replyRow.id : null,
        reply_sender_id: replyRow ? replyRow.sender_id : null,
        reply_sender_name: replyRow ? replyRow.sender_name : null,
        reply_content: replyRow ? replyRow.content : null,
        reply_attachment_name: replyRow ? replyRow.attachment_name : null,
        reply_attachment_type: replyRow ? replyRow.attachment_type : null,
        created_at: createdAt,
      });

      const convChannel = getRealtimeChannelName(getConversationScopeKey('group', groupId));
      const groupRow = await db.get('SELECT name FROM groups WHERE id = ?', [groupId]);
      const pushRecipients = acceptedMembers
        .map((m) => m.user_id)
        .filter((uid) => String(uid).toLowerCase() !== currentUser.user_id.toLowerCase());
      const pushText =
        content || (attType?.startsWith('image/') ? 'Photo' : attName || 'Attachment');

      await Promise.allSettled([
        broadcastRealtimeEvent(convChannel, 'message', { message: msgPayload }),
        ...acceptedMembers.map((m) =>
          broadcastRealtimeEvent(getUserRealtimeChannel(m.user_id), 'sidebar_message', {
            targetType: 'group',
            targetId: groupId,
            message: msgPayload,
          })
        ),
        sendWebPushToUsers(db, pushRecipients, {
          msgId: msgPayload.id,
          title: groupRow?.name || groupId,
          body: `${currentUser.display_name}: ${pushText}`,
          target: { type: 'group', id: groupId },
        }),
      ]);

      return NextResponse.json({ message: msgPayload }, { status: 201 });
    }

    const peer = await db.get('SELECT user_id, is_active FROM users WHERE user_id = ?', [recipientId]);
    if (!peer || !peer.is_active) {
      return NextResponse.json({ error: 'Recipient not found' }, { status: 404 });
    }

    const result = await db.run(
      'INSERT INTO messages (sender_id, channel_id, group_id, recipient_id, content, attachment_id, attachment_name, attachment_type, reply_to_id, created_at) VALUES (?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)',
      [
        currentUser.user_id,
        peer.user_id,
        content,
        attachmentId || null,
        attName,
        attType,
        replyRow ? replyRow.id : null,
        createdAt,
      ]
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
      reply_to_id: replyRow ? replyRow.id : null,
      reply_sender_id: replyRow ? replyRow.sender_id : null,
      reply_sender_name: replyRow ? replyRow.sender_name : null,
      reply_content: replyRow ? replyRow.content : null,
      reply_attachment_name: replyRow ? replyRow.attachment_name : null,
      reply_attachment_type: replyRow ? replyRow.attachment_type : null,
      created_at: createdAt,
    });

    const convChannel = getRealtimeChannelName(
      getConversationScopeKey('dm', currentUser.user_id, peer.user_id)
    );
    const pushText =
      content || (attType?.startsWith('image/') ? 'Photo' : attName || 'Attachment');
    const isSelfDm = String(peer.user_id).toLowerCase() === currentUser.user_id.toLowerCase();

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
      isSelfDm
        ? Promise.resolve()
        : sendWebPushToUsers(db, [peer.user_id], {
            msgId: msgPayload.id,
            title: currentUser.display_name,
            body: pushText,
            target: { type: 'dm', id: currentUser.user_id },
          }),
    ]);

    return NextResponse.json({ message: msgPayload }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
