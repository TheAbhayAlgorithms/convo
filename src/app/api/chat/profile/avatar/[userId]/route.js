import { NextResponse } from 'next/server';
import { getDb } from '../../../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../../../lib/auth.js';

export async function GET(request, context) {
  try {
    const db = getDb();
    const currentUser = await requireUserFromRequest(request, db);
    if (!currentUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { userId } = await context.params;
    const row = await db.get(
      'SELECT avatar_data, avatar_mime FROM users WHERE user_id = ?',
      [userId]
    );

    if (!row || !row.avatar_data) {
      return NextResponse.json({ error: 'Avatar not found' }, { status: 404 });
    }

    const buffer = Buffer.from(row.avatar_data, 'base64');
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': row.avatar_mime || 'image/jpeg',
        'Content-Length': String(buffer.length),
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
  }
}
