import fs from 'node:fs';
import path from 'node:path';
import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';

const VAPID_FILE = process.env.VERCEL
  ? path.join('/tmp', 'sendit-data', 'vapid.json')
  : path.join(process.cwd(), 'data', 'vapid.json');

function cleanEnv(val) {
  return String(val || '').trim().replace(/^["']|["']$/g, '');
}

export function getVapidConfig() {
  const envPublic = cleanEnv(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY);
  const envPrivate = cleanEnv(process.env.VAPID_PRIVATE_KEY);
  const subject = cleanEnv(process.env.VAPID_SUBJECT) || 'mailto:notifications@openconvo-chat.vercel.app';

  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }

  if (globalThis.__convoVapidKeys) {
    return { ...globalThis.__convoVapidKeys, subject };
  }

  try {
    if (fs.existsSync(VAPID_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
      if (parsed?.publicKey && parsed?.privateKey) {
        globalThis.__convoVapidKeys = parsed;
        return { ...parsed, subject };
      }
    }
  } catch {
    // Regenerate below
  }

  const generated = generateVAPIDKeys();
  globalThis.__convoVapidKeys = generated;
  try {
    fs.mkdirSync(path.dirname(VAPID_FILE), { recursive: true });
    fs.writeFileSync(VAPID_FILE, JSON.stringify(generated, null, 2), 'utf8');
  } catch {
    // Ignore read-only filesystem errors
  }
  return { ...generated, subject };
}

export async function sendWebPushToUsers(db, userIds, payload) {
  const uniqueIds = Array.from(new Set((userIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const { publicKey, privateKey, subject } = getVapidConfig();
  if (!publicKey || !privateKey) return;

  const placeholders = uniqueIds.map(() => 'LOWER(?)').join(', ');
  const subs = await db.all(
    `SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE LOWER(user_id) IN (${placeholders})`,
    uniqueIds
  );
  if (!subs || subs.length === 0) return;

  setVapidDetails(subject, publicKey, privateKey);
  const body = JSON.stringify(payload);

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          body,
          { TTL: 86400 }
        );
      } catch (err) {
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          await db.run('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(() => {});
        }
      }
    })
  );
}
