import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/lib/db.js';
import {
  createSession,
  deleteUserSessions,
  generatePin,
  generateUserId,
  getSession,
  hashPin,
  verifyPin,
} from '../src/lib/auth.js';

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
  });
});
