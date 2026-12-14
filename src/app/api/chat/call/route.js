import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../lib/auth.js';
import { broadcastRealtimeEvent, getUserRealtimeChannel } from '../../../../lib/realtime-server.js';
import { sendWebPushToUsers } from '../../../../lib/push.js';

const ALLOWED_TYPES = new Set(['offer', 'answer', 'ice', 'hangup', 'reject', 'busy']);

export async function GET(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const afterId = Math.max(0, Number.parseInt(searchParams.get('afterId') || '0', 10) || 0);
    const cutoff = new Date(Date.now() - 60000).toISOString();

    const rows = await db.all(
      `SELECT id, payload_json
       FROM call_signals
       WHERE LOWER(target_user_id) = LOWER(?) AND id > ? AND created_at >= ?
       ORDER BY id ASC
       LIMIT 50`,
      [currentUser.user_id, afterId, cutoff]
    );

    const signals = [];
    let lastId = afterId;
    for (const r of rows) {
      if (Number(r.id) > lastId) lastId = Number(r.id);
      try {
        signals.push({ id: Number(r.id), ...JSON.parse(r.payload_json) });
      } catch {
        // Ignore malformed signal row
      }
    }

    return NextResponse.json({ signals, lastId });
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

    const signalPayload = {
      callId,
      type,
      fromUserId: currentUser.user_id,
      fromDisplayName: currentUser.display_name,
      sdp: body?.sdp || null,
      candidate: body?.candidate || null,
      e2eePubKey: body?.e2eePubKey || null,
      e2eeInsertable: Boolean(body?.e2eeInsertable),
    };

    const now = new Date().toISOString();
    const pruneBefore = new Date(Date.now() - 120000).toISOString();
    const inserted = await db.run(
      'INSERT INTO call_signals (target_user_id, payload_json, created_at) VALUES (?, ?, ?)',
      [peer.user_id, JSON.stringify(signalPayload), now]
    );
    const signalWithId = { id: Number(inserted.lastInsertRowid || 0), ...signalPayload };

    await Promise.allSettled([
      db.run('DELETE FROM call_signals WHERE created_at < ?', [pruneBefore]),
      broadcastRealtimeEvent(getUserRealtimeChannel(peer.user_id), 'call_signal', signalWithId),
      type === 'offer'
        ? sendWebPushToUsers(db, [peer.user_id], {
            msgId: `call-${callId}`,
            title: currentUser.display_name,
            body: 'Incoming encrypted voice call',
            target: { type: 'dm', id: currentUser.user_id },
          })
        : Promise.resolve(),
    ]);

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
