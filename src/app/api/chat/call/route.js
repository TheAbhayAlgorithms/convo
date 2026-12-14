import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../lib/auth.js';
import { broadcastRealtimeEvent, getUserRealtimeChannel } from '../../../../lib/realtime-server.js';

const ALLOWED_TYPES = new Set(['offer', 'answer', 'ice', 'hangup', 'reject', 'busy']);

export async function POST(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const targetUserId = typeof body?.targetUserId === 'string' ? body.targetUserId.trim() : '';
    const type = typeof body?.type === 'string' ? body.type.trim() : '';
    const callId = typeof body?.callId === 'string' ? body.callId.trim() : '';

    if (!targetUserId || !callId || !ALLOWED_TYPES.has(type)) {
      return NextResponse.json({ error: 'Invalid call signal' }, { status: 400 });
    }

    if (targetUserId.toLowerCase() === currentUser.user_id.toLowerCase()) {
      return NextResponse.json({ error: 'Cannot call yourself' }, { status: 400 });
    }

    const peer = await db.get('SELECT user_id, is_active FROM users WHERE user_id = ?', [targetUserId]);
    if (!peer || !peer.is_active) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    await broadcastRealtimeEvent(getUserRealtimeChannel(peer.user_id), 'call_signal', {
      callId,
      type,
      fromUserId: currentUser.user_id,
      fromDisplayName: currentUser.display_name,
      sdp: body?.sdp || null,
      candidate: body?.candidate || null,
      e2eePubKey: body?.e2eePubKey || null,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
