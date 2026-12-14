import { NextResponse } from 'next/server';
import { getDb } from '../../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../../lib/auth.js';
import {
  broadcastRealtimeEvent,
  getConversationScopeKey,
  getRealtimeChannelName,
  getUserRealtimeChannel,
} from '../../../../../lib/realtime-server.js';

export async function GET(request, context) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { groupId } = await context.params;
    const myMembership = await db.get(
      'SELECT status, role FROM group_members WHERE group_id = ? AND user_id = ?',
      [groupId, currentUser.user_id]
    );
    if (!myMembership || myMembership.status !== 'accepted') {
      return NextResponse.json({ error: 'You are not a member of this group' }, { status: 403 });
    }

    const group = await db.get('SELECT id, name, created_by, created_at FROM groups WHERE id = ?', [groupId]);
    if (!group) {
      return NextResponse.json({ error: 'Group not found' }, { status: 404 });
    }

    const memberRows = await db.all(
      `SELECT gm.user_id, u.display_name, gm.role, gm.status, gm.created_at
       FROM group_members gm
       JOIN users u ON u.user_id = gm.user_id
       WHERE gm.group_id = ? AND gm.status IN ('accepted', 'pending')
       ORDER BY gm.created_at ASC`,
      [groupId]
    );

    return NextResponse.json({
      group: {
        id: group.id,
        name: group.name,
        createdBy: group.created_by,
        myRole: myMembership.role || 'member',
      },
      members: memberRows.map((m) => ({
        userId: m.user_id,
        displayName: m.display_name,
        avatarUrl: null,
        role: m.role || 'member',
        status: m.status,
        joinedAt: m.created_at,
      })),
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(request, context) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { groupId } = await context.params;
    const myMembership = await db.get(
      'SELECT status, role FROM group_members WHERE group_id = ? AND user_id = ?',
      [groupId, currentUser.user_id]
    );
    if (!myMembership || myMembership.status !== 'accepted' || myMembership.role !== 'admin') {
      return NextResponse.json({ error: 'Only group admins can edit this group' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));

    if (typeof body?.name === 'string') {
      const nextName = body.name.trim();
      if (!nextName || nextName.length > 50) {
        return NextResponse.json({ error: 'Group name must be 1-50 characters' }, { status: 400 });
      }
      await db.run('UPDATE groups SET name = ? WHERE id = ?', [nextName, groupId]);
    }

    if (Array.isArray(body?.addMemberIds)) {
      const now = new Date().toISOString();
      for (const rawId of body.addMemberIds) {
        const targetId = typeof rawId === 'string' ? rawId.trim() : '';
        if (!targetId) continue;
        const peer = await db.get('SELECT user_id, is_active FROM users WHERE user_id = ?', [targetId]);
        if (!peer || !peer.is_active) continue;

        const existing = await db.get(
          'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
          [groupId, peer.user_id]
        );
        if (!existing) {
          await db.run(
            'INSERT INTO group_members (group_id, user_id, status, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            [groupId, peer.user_id, 'pending', 'member', currentUser.user_id, now]
          );
        } else if (existing.status === 'rejected' || existing.status === 'removed') {
          await db.run(
            'UPDATE group_members SET status = ?, invited_by = ?, created_at = ?, removed_at = NULL WHERE group_id = ? AND user_id = ?',
            ['pending', currentUser.user_id, now, groupId, peer.user_id]
          );
        }
      }
    }

    return NextResponse.json({ ok: true });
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

    const { groupId } = await context.params;
    const { searchParams } = new URL(request.url);
    const deleteGroup = searchParams.get('deleteGroup') === 'true';
    const targetId = (searchParams.get('userId') || currentUser.user_id).trim();

    const myMembership = await db.get(
      'SELECT status, role FROM group_members WHERE group_id = ? AND user_id = ?',
      [groupId, currentUser.user_id]
    );
    if (!myMembership || myMembership.status !== 'accepted') {
      return NextResponse.json({ error: 'You are not a member of this group' }, { status: 403 });
    }

    if (deleteGroup) {
      if (myMembership.role !== 'admin') {
        return NextResponse.json({ error: 'Only group admins can delete this group' }, { status: 403 });
      }
      const memberRows = await db.all('SELECT user_id FROM group_members WHERE group_id = ?', [groupId]);
      await db.run('DELETE FROM conversation_reads WHERE conversation_key = ?', [`group:${groupId}`]);
      await db.run('DELETE FROM typing_status WHERE conversation_key = ?', [`group:${groupId}`]);
      await db.run('DELETE FROM groups WHERE id = ?', [groupId]);

      await Promise.all([
        broadcastRealtimeEvent(
          getRealtimeChannelName(getConversationScopeKey('group', groupId)),
          'group_deleted',
          { groupId }
        ),
        ...memberRows.map((m) =>
          broadcastRealtimeEvent(getUserRealtimeChannel(m.user_id), 'group_deleted', { groupId })
        ),
      ]);

      return NextResponse.json({ ok: true, deletedGroup: true });
    }

    const isSelfLeave = targetId.toLowerCase() === currentUser.user_id.toLowerCase();
    if (!isSelfLeave && myMembership.role !== 'admin') {
      return NextResponse.json({ error: 'Only group admins can remove members' }, { status: 403 });
    }

    const targetMembership = await db.get(
      'SELECT user_id, role FROM group_members WHERE group_id = ? AND user_id = ?',
      [groupId, targetId]
    );
    if (!targetMembership) {
      return NextResponse.json({ error: 'Member not found' }, { status: 404 });
    }

    if (isSelfLeave) {
      await db.run('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', [groupId, targetId]);
    } else {
      const removedAt = new Date().toISOString();
      await db.run(
        "UPDATE group_members SET status = 'removed', role = 'member', removed_at = ? WHERE group_id = ? AND user_id = ?",
        [removedAt, groupId, targetId]
      );
      await broadcastRealtimeEvent(getUserRealtimeChannel(targetId), 'group_member_removed', {
        groupId,
        removedAt,
      });
    }

    // If an admin left (or was removed) and no accepted admins remain, promote the longest-standing accepted member
    if (targetMembership.role === 'admin') {
      const remainingAdmins = await db.all(
        "SELECT user_id FROM group_members WHERE group_id = ? AND status = 'accepted' AND role = 'admin'",
        [groupId]
      );
      if (remainingAdmins.length === 0) {
        const oldestMember = await db.get(
          "SELECT user_id FROM group_members WHERE group_id = ? AND status = 'accepted' ORDER BY created_at ASC LIMIT 1",
          [groupId]
        );
        if (oldestMember) {
          await db.run(
            'UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?',
            ['admin', groupId, oldestMember.user_id]
          );
        }
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
