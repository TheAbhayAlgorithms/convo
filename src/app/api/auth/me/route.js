import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { requireUserFromRequest } from '../../../../lib/auth.js';

export async function GET(request) {
  const db = getDb();
  const user = await requireUserFromRequest(request, db);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  return NextResponse.json({
    user: {
      userId: user.user_id,
      displayName: user.display_name,
    },
  });
}
