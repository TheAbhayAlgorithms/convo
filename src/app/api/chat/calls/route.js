import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../lib/auth.js';

export async function GET(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const rows = await db.all(
      `SELECT cl.id, cl.call_id, cl.caller_id, cl.callee_id, cl.status,
              cl.started_at, cl.connected_at, cl.ended_at, cl.duration_seconds,
              uc.display_name AS caller_name, ue.display_name AS callee_name
       FROM call_logs cl
       LEFT JOIN users uc ON uc.user_id = cl.caller_id
       LEFT JOIN users ue ON ue.user_id = cl.callee_id
       WHERE LOWER(cl.caller_id) = LOWER(?) OR LOWER(cl.callee_id) = LOWER(?)
       ORDER BY cl.id DESC
       LIMIT 50`,
      [currentUser.user_id, currentUser.user_id]
    );

    const myIdLower = currentUser.user_id.toLowerCase();
    const calls = rows.map((r) => {
      const isOutgoing = String(r.caller_id || '').toLowerCase() === myIdLower;
      return {
        id: Number(r.id),
        callId: r.call_id,
        direction: isOutgoing ? 'outgoing' : 'incoming',
        peerId: isOutgoing ? r.callee_id : r.caller_id,
        peerName: isOutgoing ? r.callee_name || r.callee_id : r.caller_name || r.caller_id,
        status: r.status,
        startedAt: r.started_at,
        durationSeconds: Number(r.duration_seconds || 0),
      };
    });

    return NextResponse.json({ calls });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
