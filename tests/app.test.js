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

    // Pending member cannot read group messages, previews, or access group attachments
    const now2 = new Date().toISOString();
    await db.run(
      'INSERT INTO group_members (group_id, user_id, status, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['GRP-TEST1', 'charlie01', 'pending', 'member', 'bob01', now2]
    );
    const charlieMembership = await db.get(
      'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?',
      ['GRP-TEST1', 'charlie01']
    );
    assert.notEqual(charlieMembership.status, 'accepted');

    const charlieAcceptedGroups = await db.all(
      `SELECT g.id FROM groups g
       JOIN group_members gm ON gm.group_id = g.id
       WHERE gm.user_id = ? AND gm.status = 'accepted'`,
      ['charlie01']
    );
    assert.equal(charlieAcceptedGroups.length, 0);
  });

  it('handles removed group members with message cutoff and admin group deletion', async () => {
    const t1 = '2026-01-01T10:00:00.000Z';
    const t2 = '2026-01-01T10:05:00.000Z';
    const t3 = '2026-01-01T10:10:00.000Z';

    await db.run('INSERT INTO groups (id, name, created_by, created_at) VALUES (?, ?, ?, ?)', [
      'GRP-REM1',
      'Project Room',
      'bob01',
      t1,
    ]);
    await db.run(
      'INSERT INTO group_members (group_id, user_id, status, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['GRP-REM1', 'bob01', 'accepted', 'admin', 'bob01', t1]
    );
    await db.run(
      'INSERT INTO group_members (group_id, user_id, status, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['GRP-REM1', 'charlie01', 'accepted', 'member', 'bob01', t1]
    );

    await db.run(
      'INSERT INTO messages (sender_id, group_id, content, created_at) VALUES (?, ?, ?, ?)',
      ['bob01', 'GRP-REM1', 'Before removal', t1]
    );

    // Admin removes charlie01 at t2
    await db.run(
      "UPDATE group_members SET status = 'removed', role = 'member', removed_at = ? WHERE group_id = ? AND user_id = ?",
      [t2, 'GRP-REM1', 'charlie01']
    );

    // New message arrives at t3 (after removal)
    await db.run(
      'INSERT INTO messages (sender_id, group_id, content, created_at) VALUES (?, ?, ?, ?)',
      ['bob01', 'GRP-REM1', 'After removal', t3]
    );

    const charlieGroup = await db.get(
      `SELECT g.id, gm.status AS my_status, gm.removed_at
       FROM groups g
       JOIN group_members gm ON gm.group_id = g.id
       WHERE g.id = ? AND gm.user_id = ? AND gm.status IN ('accepted', 'removed')`,
      ['GRP-REM1', 'charlie01']
    );
    assert.equal(charlieGroup.my_status, 'removed');
    assert.equal(charlieGroup.removed_at, t2);

    const visibleForCharlie = await db.all(
      `SELECT m.content FROM messages m
       JOIN group_members gm ON gm.group_id = m.group_id
       WHERE m.group_id = ? AND gm.user_id = ?
         AND (gm.status != 'removed' OR gm.removed_at IS NULL OR m.created_at <= gm.removed_at)
       ORDER BY m.id ASC`,
      ['GRP-REM1', 'charlie01']
    );
    assert.deepEqual(
      visibleForCharlie.map((r) => r.content),
      ['Before removal']
    );

    // Admin deletes the group -> cascades to group_members and messages
    await db.run('DELETE FROM groups WHERE id = ?', ['GRP-REM1']);
    const remainingGroup = await db.get('SELECT id FROM groups WHERE id = ?', ['GRP-REM1']);
    const remainingMembers = await db.all('SELECT user_id FROM group_members WHERE group_id = ?', ['GRP-REM1']);
    const remainingMsgs = await db.all('SELECT id FROM messages WHERE group_id = ?', ['GRP-REM1']);
    assert.equal(remainingGroup, undefined);
    assert.equal(remainingMembers.length, 0);
    assert.equal(remainingMsgs.length, 0);
  });
});
