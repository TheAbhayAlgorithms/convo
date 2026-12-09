import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { createSignedAttachmentUrl, requireUserFromRequest } from '../../../../lib/auth.js';
import { validateAttachmentFile } from '../../../../lib/config.js';

export async function POST(request) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get('file');
    const groupId = String(formData.get('groupId') || '').trim();
    const recipientId = String(formData.get('recipientId') || '').trim();

    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    const validationError = validateAttachmentFile({
      name: file.name || 'file',
      type: file.type || '',
      size: file.size || 0,
    });
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    if (!groupId && !recipientId) {
      return NextResponse.json({ error: 'Provide groupId or recipientId' }, { status: 400 });
    }

    let conversationKey;
    if (groupId) {
      const membership = await db.get(
        'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
        [groupId, currentUser.user_id]
      );
      if (!membership || membership.status !== 'accepted') {
        return NextResponse.json({ error: 'You are not a member of this group' }, { status: 403 });
      }
      conversationKey = `group:${groupId}`;
    } else {
      const peer = await db.get('SELECT user_id, is_active FROM users WHERE user_id = ?', [recipientId]);
      if (!peer || !peer.is_active) {
        return NextResponse.json({ error: 'Recipient not found' }, { status: 404 });
      }
      const pair = [currentUser.user_id.toLowerCase(), peer.user_id.toLowerCase()].sort();
      conversationKey = `dm:${pair[0]}:${pair[1]}`;
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const dataBase64 = buffer.toString('base64');
    const attachmentId = `ATT-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    const fileName = String(file.name || 'file').slice(0, 140);
    const mimeType = String(file.type || 'application/octet-stream').slice(0, 120);
    const createdAt = new Date().toISOString();

    await db.run(
      'INSERT INTO attachments (id, uploader_id, conversation_key, file_name, mime_type, size_bytes, data_base64, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [attachmentId, currentUser.user_id, conversationKey, fileName, mimeType, buffer.length, dataBase64, createdAt]
    );

    return NextResponse.json(
      {
        attachment: {
          id: attachmentId,
          name: fileName,
          mimeType,
          sizeBytes: buffer.length,
          url: createSignedAttachmentUrl(attachmentId),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Upload failed' }, { status: 500 });
  }
}
