import { NextResponse } from 'next/server';
import { getDb } from '../../../../lib/db.js';
import { deleteSession, parseCookies, USER_COOKIE } from '../../../../lib/auth.js';

export async function POST(request) {
  const db = getDb();
  const cookies = parseCookies(request.headers.get('cookie') || '');
  await deleteSession(db, cookies[USER_COOKIE]);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(USER_COOKIE, '', { httpOnly: true, path: '/', sameSite: 'lax', maxAge: 0 });
  return res;
}
