import { NextResponse } from 'next/server';
import { getDb } from '../../../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../../../lib/auth.js';

export async function POST(request, context) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { groupId } = await context.params;
    const body = await request.json().catch(() => ({}));
    const action = body?.action === 'accept' ? 'accepted' : body?.action === 'reject' ? 'rejected' : null;

    if (!action) {
      return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }

    const membership = await db.get(
      'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
      [groupId, currentUser.user_id]
    );

    if (!membership || membership.status !== 'pending') {
      return NextResponse.json({ error: 'Pending group invite not found' }, { status: 404 });
    }

    await db.run(
      'UPDATE group_members SET status = ? WHERE group_id = ? AND user_id = ?',
      [action, groupId, currentUser.user_id]
    );

    return NextResponse.json({ ok: true, status: action });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
