import { NextResponse } from 'next/server';
import { getDb } from '../../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../../lib/auth.js';
import { MAX_ATTACHMENT_BYTES, formatFileSize } from '../../../../../lib/config.js';

export async function POST(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json({ error: 'No image selected' }, { status: 400 });
    }

    const mimeType = String(file.type || '').toLowerCase().split(';')[0].trim();
    if (!mimeType.startsWith('image/')) {
      return NextResponse.json({ error: 'Profile photo must be an image file' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!buffer.length) {
      return NextResponse.json({ error: 'Image file is empty' }, { status: 400 });
    }
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      return NextResponse.json(
        { error: `Image is ${formatFileSize(buffer.length)}, which exceeds the 5 MB limit.` },
        { status: 413 }
      );
    }

    const updatedAt = new Date().toISOString();
    await db.run(
      'UPDATE users SET avatar_data = ?, avatar_mime = ?, avatar_updated_at = ? WHERE user_id = ?',
      [buffer.toString('base64'), mimeType, updatedAt, currentUser.user_id]
    );

    const avatarUrl = `/api/chat/profile/avatar/${encodeURIComponent(currentUser.user_id)}?v=${encodeURIComponent(updatedAt)}`;
    return NextResponse.json({ ok: true, avatarUrl });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    await db.run(
      'UPDATE users SET avatar_data = ?, avatar_mime = ?, avatar_updated_at = ? WHERE user_id = ?',
      [null, null, null, currentUser.user_id]
    );

    return NextResponse.json({ ok: true, avatarUrl: null });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
