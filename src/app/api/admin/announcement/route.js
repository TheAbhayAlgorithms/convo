import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireAdminFromRequest } from '../../../../lib/auth.js';

export async function GET(request) {
  try {
    const db = getDb();
    if (!(await requireAdminFromRequest(request, db))) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 });
    }
    const row = await db.get('SELECT id, message, created_at FROM announcements ORDER BY id DESC LIMIT 1');
    return NextResponse.json({
      announcement: row ? { id: row.id, message: row.message, createdAt: row.created_at } : null,
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const db = getDb();
    if (!(await requireAdminFromRequest(request, db))) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 });
    }
    const body = await request.json().catch(() => ({}));
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!message || message.length > 500) {
      return NextResponse.json({ error: 'Announcement must be 1-500 characters' }, { status: 400 });
    }

    const createdAt = new Date().toISOString();
    await db.run('DELETE FROM announcements');
    const res = await db.run('INSERT INTO announcements (message, created_at) VALUES (?, ?)', [
      message,
      createdAt,
    ]);

    return NextResponse.json({
      announcement: {
        id: Number(res.lastInsertRowid || 1),
        message,
        createdAt,
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const db = getDb();
    if (!(await requireAdminFromRequest(request, db))) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 });
    }
    await db.run('DELETE FROM announcements');
    return NextResponse.json({ ok: true, announcement: null });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
