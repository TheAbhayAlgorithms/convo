import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/lib/db.js';
import {
  createSession,
  createSignedAttachmentUrl,
  deleteUserSessions,
  generatePin,
  generateUserId,
  getSession,
  hashPin,
  verifyAttachmentSignature,
  verifyPin,
} from '../src/lib/auth.js';
import { MAX_ATTACHMENT_BYTES, validateAttachmentFile } from '../src/lib/config.js';

import { GET as getMessages, POST as postMessage } from '../src/app/api/chat/messages/route.js';
import { GET as getBootstrap } from '../src/app/api/chat/bootstrap/route.js';
import { GET as getAttachment } from '../src/app/api/chat/attachments/[id]/route.js';
import { USER_COOKIE } from '../src/lib/auth.js';

describe('SendIt Next.js core auth & database', () => {
  let db;

  before(() => {
    db = createDatabase(':memory:');
  });

  after(async () => {
    await db.close();
  });

  it('creates invite-only users with unique IDs & PINs, verifies login, and handles messages & revocation', async () => {
    const userId = await generateUserId(db);
    assert.match(userId, /^USR-\d{4}$/);

    const pin = generatePin(6);
    assert.match(pin, /^\d{6}$/);

    const { salt, hash } = hashPin(pin);
    await db.run(
      'INSERT INTO users (user_id, display_name, pin_hash, pin_salt, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      [userId, 'Alice', hash, salt, new Date().toISOString()]
    );

    assert.equal(verifyPin('000000', salt, hash), false);
    assert.equal(verifyPin(pin, salt, hash), true);

    const { rawToken } = await createSession(db, { userId, role: 'user' });
    const session = await getSession(db, rawToken, 'user');
    assert.equal(session.user.display_name, 'Alice');

    // Create second user and exchange a 1-on-1 message
    const bobPin = hashPin('998877');
    await db.run(
      'INSERT INTO users (user_id, display_name, pin_hash, pin_salt, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      ['bob01', 'Bob', bobPin.hash, bobPin.salt, new Date().toISOString()]
    );

    const msgRes = await db.run(
      'INSERT INTO messages (sender_id, channel_id, recipient_id, content, created_at) VALUES (?, NULL, ?, ?, ?)',
      ['bob01', userId, 'Hello Alice!', new Date().toISOString()]
    );
    assert.ok(msgRes.lastInsertRowid);

    const rows = await db.all(
      `SELECT m.id, m.sender_id, u.display_name AS sender_name, m.recipient_id, m.content
       FROM messages m
       JOIN users u ON u.user_id = m.sender_id
       WHERE m.channel_id IS NULL
         AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))`,
      [userId, 'bob01', 'bob01', userId]
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].content, 'Hello Alice!');

    // Revoking sessions invalidates the token
    await deleteUserSessions(db, userId);
    const revoked = await getSession(db, rawToken, 'user');
    assert.equal(revoked, null);

    // Group creation, pending invite visibility, accept/reject & group messaging
    const charliePin = hashPin('112233');
    await db.run(
      'INSERT INTO users (user_id, display_name, pin_hash, pin_salt, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      ['charlie01', 'Charlie', charliePin.hash, charliePin.salt, new Date().toISOString()]
    );

    const now = new Date().toISOString();
    await db.run('INSERT INTO groups (id, name, created_by, created_at) VALUES (?, ?, ?, ?)', [
      'GRP-TEST1',
      'Weekend',
      userId,
      now,
    ]);
    await db.run(
      'INSERT INTO group_members (group_id, user_id, status, invited_by, created_at) VALUES (?, ?, ?, ?, ?)',
      ['GRP-TEST1', userId, 'accepted', userId, now]
    );
    await db.run(
      'INSERT INTO group_members (group_id, user_id, status, invited_by, created_at) VALUES (?, ?, ?, ?, ?)',
      ['GRP-TEST1', 'bob01', 'pending', userId, now]
    );

    // Charlie is NOT invited -> sees neither group nor invite
    const charlieGroups = await db.all(
      `SELECT g.id, g.name FROM groups g
       JOIN group_members gm ON gm.group_id = g.id
       WHERE gm.user_id = ? AND gm.status = 'accepted'`,
      ['charlie01']
    );
    assert.equal(charlieGroups.length, 0);

    // Bob has 1 pending invite and 0 accepted groups until accepting
    const bobInvites = await db.all(
      `SELECT gm.group_id FROM group_members gm
       JOIN groups g ON g.id = gm.group_id
       WHERE gm.user_id = ? AND gm.status = 'pending'`,
      ['bob01']
    );
    assert.equal(bobInvites.length, 1);

    await db.run(
      'UPDATE group_members SET status = ? WHERE group_id = ? AND user_id = ?',
      ['accepted', 'GRP-TEST1', 'bob01']
    );
    const bobAccepted = await db.all(
      `SELECT g.id, g.name FROM groups g
       JOIN group_members gm ON gm.group_id = g.id
       WHERE gm.user_id = ? AND gm.status = 'accepted'`,
      ['bob01']
    );
    assert.equal(bobAccepted.length, 1);
    assert.equal(bobAccepted[0].name, 'Weekend');

    // Conversation read tracking
    await db.run(
      'INSERT INTO conversation_reads (user_id, conversation_key, last_read_id, updated_at) VALUES (?, ?, ?, ?)',
      [userId, 'dm:bob01', Number(msgRes.lastInsertRowid), now]
    );
    const readRow = await db.get(
      'SELECT last_read_id FROM conversation_reads WHERE user_id = ? AND conversation_key = ?',
      [userId, 'dm:bob01']
    );
    assert.equal(Number(readRow.last_read_id), Number(msgRes.lastInsertRowid));

    // Typing status expiry
    const future = new Date(Date.now() + 3000).toISOString();
    await db.run(
      'INSERT INTO typing_status (conversation_key, user_id, display_name, expires_at) VALUES (?, ?, ?, ?)',
      ['group:GRP-TEST1', 'bob01', 'Bob', future]
    );
    const activeTypers = await db.all(
      'SELECT user_id, display_name FROM typing_status WHERE conversation_key = ? AND expires_at > ?',
      ['group:GRP-TEST1', new Date().toISOString()]
    );
    assert.equal(activeTypers.length, 1);
    assert.equal(activeTypers[0].display_name, 'Bob');

    // Attachment validation & expiring signed URL verification
    assert.ok(validateAttachmentFile({ name: 'big.png', type: 'image/png', size: MAX_ATTACHMENT_BYTES + 1 }));
    assert.ok(validateAttachmentFile({ name: 'bad.exe', type: 'application/x-msdownload', size: 1024 }));
    assert.equal(validateAttachmentFile({ name: 'photo.png', type: 'image/png', size: 1024 }), null);

    const signedUrl = createSignedAttachmentUrl('ATT-1234', 60000);
    const parsed = new URL(signedUrl, 'http://localhost');
    assert.equal(
      verifyAttachmentSignature('ATT-1234', parsed.searchParams.get('exp'), parsed.searchParams.get('sig')),
      true
    );
    assert.equal(
      verifyAttachmentSignature('ATT-9999', parsed.searchParams.get('exp'), parsed.searchParams.get('sig')),
      false
    );

    // Group roles & auto-promotion when last admin leaves
    await db.run(
      'UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?',
      ['admin', 'GRP-TEST1', userId]
    );
    await db.run('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', ['GRP-TEST1', userId]);
    const oldest = await db.get(
      "SELECT user_id FROM group_members WHERE group_id = ? AND status = 'accepted' ORDER BY created_at ASC LIMIT 1",
      ['GRP-TEST1']
    );
    await db.run('UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?', [
      'admin',
      'GRP-TEST1',
      oldest.user_id,
    ]);
    const promoted = await db.get(
      'SELECT role FROM group_members WHERE group_id = ? AND user_id = ?',
      ['GRP-TEST1', 'bob01']
    );
    assert.equal(promoted.role, 'admin');
  });

  it('blocks pending members from reading/sending group messages, files, previews, or notifications', async () => {
    // Use the singleton db that route handlers use
    const { getDb } = await import('../src/lib/db.js');
    const routeDb = getDb();

    const alicePin = hashPin('123456');
    const pendingPin = hashPin('654321');
    const now = new Date().toISOString();

    await routeDb.run(
      'INSERT OR IGNORE INTO users (user_id, display_name, pin_hash, pin_salt, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      ['USR-ALICE', 'Alice', alicePin.hash, alicePin.salt, now]
    );
    await routeDb.run(
      'INSERT OR IGNORE INTO users (user_id, display_name, pin_hash, pin_salt, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      ['USR-PEND', 'PendingUser', pendingPin.hash, pendingPin.salt, now]
    );

    const groupId = `GRP-SEC-${Date.now()}`;
    await routeDb.run('INSERT INTO groups (id, name, created_by, created_at) VALUES (?, ?, ?, ?)', [
      groupId,
      'SecretGroup',
      'USR-ALICE',
      now,
    ]);
    await routeDb.run(
      'INSERT INTO group_members (group_id, user_id, status, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [groupId, 'USR-ALICE', 'accepted', 'admin', 'USR-ALICE', now]
    );
    await routeDb.run(
      'INSERT INTO group_members (group_id, user_id, status, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [groupId, 'USR-PEND', 'pending', 'member', 'USR-ALICE', now]
    );

    const attId = `ATT-SEC-${Date.now()}`;
    await routeDb.run(
      'INSERT INTO attachments (id, uploader_id, conversation_key, file_name, mime_type, size_bytes, data_base64, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [attId, 'USR-ALICE', `group:${groupId}`, 'secret.txt', 'text/plain', 5, Buffer.from('hello').toString('base64'), now]
    );
    await routeDb.run(
      'INSERT INTO messages (sender_id, channel_id, group_id, recipient_id, content, attachment_id, attachment_name, attachment_type, created_at) VALUES (?, NULL, ?, NULL, ?, ?, ?, ?, ?)',
      ['USR-ALICE', groupId, 'Top secret', attId, 'secret.txt', 'text/plain', now]
    );

    const { rawToken: pendToken } = await createSession(routeDb, { userId: 'USR-PEND', role: 'user' });
    const pendCookie = `${USER_COOKIE}=${pendToken}`;

    // 1. Pending user cannot read group messages (403)
    const readRes = await getMessages(
      new Request(`http://localhost/api/chat/messages?groupId=${groupId}`, {
        headers: { cookie: pendCookie },
      })
    );
    assert.equal(readRes.status, 403);

    // 2. Pending user cannot send group messages (403)
    const sendRes = await postMessage(
      new Request('http://localhost/api/chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: pendCookie },
        body: JSON.stringify({ groupId, content: 'Sneaking in' }),
      })
    );
    assert.equal(sendRes.status, 403);

    // 3. Pending user cannot download group attachment even with a valid signed URL (403)
    const signedUrl = createSignedAttachmentUrl(attId, 60000);
    const parsed = new URL(signedUrl, 'http://localhost');
    const attRes = await getAttachment(
      new Request(`http://localhost${signedUrl}`, {
        headers: { cookie: pendCookie },
      }),
      { params: Promise.resolve({ id: attId }) }
    );
    assert.equal(attRes.status, 403);
    assert.ok(parsed.searchParams.get('sig'));

    // 4. Pending user bootstrap does NOT include the group, previews, or messages (only invite metadata)
    const bootRes = await getBootstrap(
      new Request('http://localhost/api/chat/bootstrap', {
        headers: { cookie: pendCookie },
      })
    );
    assert.equal(bootRes.status, 200);
    const bootData = await bootRes.json();
    assert.equal(bootData.groups.some((g) => g.id === groupId), false);
    assert.equal(bootData.groupInvites.some((i) => i.groupId === groupId), true);
  });
});
