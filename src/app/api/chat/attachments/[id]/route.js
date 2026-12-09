import { NextResponse } from 'next/server';
import { getDb } from '../../../../../lib/db.js';
import { requireUserFromRequest, verifyAttachmentSignature } from '../../../../../lib/auth.js';

export async function GET(request, context) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const exp = searchParams.get('exp') || '';
    const sig = searchParams.get('sig') || '';

    if (!verifyAttachmentSignature(id, exp, sig)) {
      return NextResponse.json({ error: 'Invalid or expired attachment link' }, { status: 403 });
    }

    const att = await db.get(
      'SELECT id, uploader_id, conversation_key, file_name, mime_type, size_bytes, data_base64 FROM attachments WHERE id = ?',
      [id]
    );

    if (!att) {
      return NextResponse.json({ error: 'Attachment not found' }, { status: 404 });
    }

    const convKey = String(att.conversation_key || '');
    if (convKey.startsWith('group:')) {
      const groupId = convKey.slice('group:'.length);
      const membership = await db.get(
        'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
        [groupId, currentUser.user_id]
      );
      if (!membership || membership.status !== 'accepted') {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 });
      }
    } else if (convKey.startsWith('dm:')) {
      const parts = convKey.split(':');
      const meLower = currentUser.user_id.toLowerCase();
      if (parts[1] !== meLower && parts[2] !== meLower) {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 });
      }
    } else {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const buffer = Buffer.from(att.data_base64, 'base64');
    const isInline = String(att.mime_type || '').startsWith('image/');
    const safeName = String(att.file_name || 'file').replace(/["\r\n]/g, '_');

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': att.mime_type || 'application/octet-stream',
        'Content-Length': String(buffer.length),
        'Content-Disposition': `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
        'Cache-Control': 'private, max-age=300',
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Failed to serve attachment' }, { status: 500 });
  }
}
