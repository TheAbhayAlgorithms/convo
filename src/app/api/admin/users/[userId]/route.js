import { NextResponse } from 'next/server';
import { getDb } from '../../../../../lib/db.js';
import { deleteUserSessions, requireAdminFromRequest } from '../../../../../lib/auth.js';

export async function PATCH(request, context) {
  try {
    const db = getDb();
    if (!(await requireAdminFromRequest(request, db))) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 });
    }

    const { userId: targetId } = await context.params;
    const user = await db.get('SELECT user_id, display_name, is_active FROM users WHERE user_id = ?', [targetId]);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const body = await request.json().catch(() => ({}));
    const nextDisplayName =
      typeof body?.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 50)
        : user.display_name;

    const nextActive =
      typeof body?.isActive === 'boolean' ? (body.isActive ? 1 : 0) : user.is_active;

    await db.run('UPDATE users SET display_name = ?, is_active = ? WHERE user_id = ?', [
      nextDisplayName,
      nextActive,
      user.user_id,
    ]);

    if (nextActive === 0) {
      await deleteUserSessions(db, user.user_id);
    }

    return NextResponse.json({
      user: {
        userId: user.user_id,
        displayName: nextDisplayName,
        isActive: Boolean(nextActive),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request, context) {
  try {
    const db = getDb();
    if (!(await requireAdminFromRequest(request, db))) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 });
    }

    const { userId: targetId } = await context.params;
    const user = await db.get('SELECT user_id FROM users WHERE user_id = ?', [targetId]);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    await db.run('DELETE FROM users WHERE user_id = ?', [user.user_id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
