import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../lib/auth.js';
import {
  getConversationScopeKey,
  getRealtimeChannelName,
  getUserRealtimeChannel,
  isSupabaseRealtimeEnabled,
} from '../../../../lib/realtime-server.js';

function isRecentlyOnline(lastSeenAt) {
  if (!lastSeenAt) return false;
  return Date.now() - new Date(lastSeenAt).getTime() < 15000;
}

function toPreview(m) {
  return {
    id: Number(m.id),
    senderId: m.sender_id,
    senderName: m.sender_name || m.sender_id,
    content: m.deleted_at ? 'This message was deleted' : m.content || '',
    attachmentName: m.deleted_at ? null : m.attachment_name || null,
    attachmentType: m.deleted_at ? null : m.attachment_type || null,
    createdAt: m.created_at,
  };
}

export async function GET(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const now = new Date().toISOString();

    const [, readRows, dmMessages, userRows, groupRows, groupMessages, inviteRows] = await Promise.all([
      db.run('UPDATE users SET last_seen_at = ? WHERE user_id = ?', [now, currentUser.user_id]),
      db.all(
        'SELECT conversation_key, last_read_id FROM conversation_reads WHERE user_id = ?',
        [currentUser.user_id]
      ),
      db.all(
        `SELECT id, sender_id, recipient_id, content, attachment_name, attachment_type, deleted_at, created_at
         FROM messages
         WHERE group_id IS NULL AND channel_id IS NULL AND (sender_id = ? OR recipient_id = ?)
         ORDER BY id DESC
         LIMIT 200`,
        [currentUser.user_id, currentUser.user_id]
      ),
      db.all(
        'SELECT user_id, display_name, last_seen_at, avatar_updated_at FROM users WHERE is_active = 1 ORDER BY display_name ASC'
      ),
      db.all(
        `SELECT g.id, g.name, g.created_at,
          (SELECT COUNT(*) FROM group_members m2 WHERE m2.group_id = g.id AND m2.status = 'accepted') AS member_count,
          (SELECT COUNT(*) FROM group_members m3 WHERE m3.group_id = g.id AND m3.status = 'pending') AS pending_count
         FROM groups g
         JOIN group_members gm ON gm.group_id = g.id
         WHERE gm.user_id = ? AND gm.status = 'accepted'
         ORDER BY g.created_at DESC`,
        [currentUser.user_id]
      ),
      db.all(
        `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.group_id, m.content, m.attachment_name, m.attachment_type, m.deleted_at, m.created_at
         FROM messages m
         JOIN group_members gm ON gm.group_id = m.group_id
         JOIN users u ON u.user_id = m.sender_id
         WHERE gm.user_id = ? AND gm.status = 'accepted'
         ORDER BY m.id DESC
         LIMIT 200`,
        [currentUser.user_id]
      ),
      db.all(
        `SELECT gm.group_id, g.name AS group_name, u.display_name AS invited_by_name, gm.created_at
         FROM group_members gm
         JOIN groups g ON g.id = gm.group_id
         LEFT JOIN users u ON u.user_id = gm.invited_by
         WHERE gm.user_id = ? AND gm.status = 'pending'
         ORDER BY gm.created_at DESC`,
        [currentUser.user_id]
      ),
    ]);

    const readMap = new Map();
    for (const r of readRows) {
      readMap.set(r.conversation_key.toLowerCase(), Number(r.last_read_id || 0));
    }

    const dmLastMap = new Map();
    const dmUnreadMap = new Map();
    const myIdLower = currentUser.user_id.toLowerCase();

    for (const m of dmMessages) {
      const senderLower = String(m.sender_id).toLowerCase();
      const recipientLower = String(m.recipient_id || '').toLowerCase();
      const peerKey = senderLower === myIdLower ? recipientLower : senderLower;
      if (!peerKey) continue;
      if (!dmLastMap.has(peerKey)) {
        dmLastMap.set(peerKey, toPreview(m));
      }
      if (senderLower !== myIdLower) {
        const lastRead = readMap.get(`dm:${peerKey}`) || 0;
        if (Number(m.id) > lastRead) {
          dmUnreadMap.set(peerKey, (dmUnreadMap.get(peerKey) || 0) + 1);
        }
      }
    }

    const users = userRows
      .map((u) => {
        const key = u.user_id.toLowerCase();
        return {
          userId: u.user_id,
          displayName: u.display_name,
          lastSeenAt: u.last_seen_at,
          avatarUrl: u.avatar_updated_at
            ? `/api/chat/profile/avatar/${encodeURIComponent(u.user_id)}?v=${encodeURIComponent(u.avatar_updated_at)}`
            : null,
          online: u.user_id === currentUser.user_id ? true : isRecentlyOnline(u.last_seen_at),
          lastMessage: dmLastMap.get(key) || null,
          unreadCount: dmUnreadMap.get(key) || 0,
          lastReadId: readMap.get(`dm:${key}`) || 0,
          realtimeChannel:
            key === myIdLower
              ? null
              : getRealtimeChannelName(getConversationScopeKey('dm', currentUser.user_id, u.user_id)),
        };
      })
      .sort((a, b) => {
        const ta = a.lastMessage?.createdAt || '';
        const tb = b.lastMessage?.createdAt || '';
        if (ta !== tb) return tb.localeCompare(ta);
        return a.displayName.localeCompare(b.displayName);
      });

    const grpLastMap = new Map();
    const grpUnreadMap = new Map();

    for (const m of groupMessages) {
      const gKey = String(m.group_id).toLowerCase();
      if (!grpLastMap.has(gKey)) {
        grpLastMap.set(gKey, toPreview(m));
      }
      if (String(m.sender_id).toLowerCase() !== myIdLower) {
        const lastRead = readMap.get(`group:${gKey}`) || 0;
        if (Number(m.id) > lastRead) {
          grpUnreadMap.set(gKey, (grpUnreadMap.get(gKey) || 0) + 1);
        }
      }
    }

    const groups = groupRows
      .map((g) => {
        const gKey = g.id.toLowerCase();
        return {
          id: g.id,
          name: g.name,
          memberCount: Number(g.member_count || 1),
          pendingCount: Number(g.pending_count || 0),
          lastMessage: grpLastMap.get(gKey) || null,
          unreadCount: grpUnreadMap.get(gKey) || 0,
          lastReadId: readMap.get(`group:${gKey}`) || 0,
          createdAt: g.created_at,
          realtimeChannel: getRealtimeChannelName(getConversationScopeKey('group', g.id)),
        };
      })
      .sort((a, b) => {
        const ta = a.lastMessage?.createdAt || a.createdAt || '';
        const tb = b.lastMessage?.createdAt || b.createdAt || '';
        return tb.localeCompare(ta);
      });

    const groupInvites = inviteRows.map((inv) => ({
      groupId: inv.group_id,
      groupName: inv.group_name,
      invitedByName: inv.invited_by_name || 'Someone',
    }));

    const meRow = userRows.find((u) => u.user_id.toLowerCase() === myIdLower);

    return NextResponse.json({
      user: {
        userId: currentUser.user_id,
        displayName: currentUser.display_name,
        avatarUrl: meRow?.avatar_updated_at
          ? `/api/chat/profile/avatar/${encodeURIComponent(currentUser.user_id)}?v=${encodeURIComponent(meRow.avatar_updated_at)}`
          : null,
      },
      realtime: {
        enabled: isSupabaseRealtimeEnabled(),
        userChannel: getUserRealtimeChannel(currentUser.user_id),
      },
      users,
      groups,
      groupInvites,
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
