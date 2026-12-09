import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { ADMIN_COOKIE, deleteSession, parseCookies } from '../../../../lib/auth.js';

export async function POST(request) {
  const db = getDb();
  const cookies = parseCookies(request.headers.get('cookie') || '');
  await deleteSession(db, cookies[ADMIN_COOKIE]);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, '', { httpOnly: true, path: '/', sameSite: 'lax', maxAge: 0 });
  return res;
}
