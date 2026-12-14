import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import pg from 'pg';
import { createJsonDatabase } from './json-db.js';

const { Pool } = pg;
const require = createRequire(import.meta.url);

function loadSqlite() {
  try {
    return require('node:sqlite').DatabaseSync;
  } catch {
    return null;
  }
}

const DEFAULT_DB_PATH = process.env.VERCEL
  ? path.join('/tmp', 'sendit-data', 'sendit.db')
  : path.join(process.cwd(), 'data', 'sendit.db');

function toPostgresSql(rawSql) {
  let idx = 0;
  let sql = rawSql.replace(/\?/g, () => `$${++idx}`);
  const isMessagesTable = /\b(?:UPDATE|FROM|INTO)\s+messages\b/i.test(rawSql);
  sql = sql
    .replace(/\b(m\.sender_id|m\.recipient_id|sender_id|u\.user_id|gm\.user_id|cr\.user_id|ts\.user_id|user_id)\s*=\s*(\$\d+)/g, 'LOWER($1) = LOWER($2)')
    .replace(
      isMessagesTable
        ? /\b(m\.channel_id|m\.group_id|gm\.group_id|g\.id|channels\.id)\s*=\s*(\$\d+)/g
        : /\b(m\.channel_id|m\.group_id|gm\.group_id|g\.id|channels\.id|(?<!\.)id)\s*=\s*(\$\d+)/g,
      'LOWER($1) = LOWER($2)'
    )
    .replace(/\b(cr\.conversation_key|ts\.conversation_key|conversation_key)\s*=\s*(\$\d+)/g, 'LOWER($1) = LOWER($2)');
  return sql;
}

function createPostgresAdapter(connectionString) {
  const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 8000,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });

  let readyPromise = null;

  async function ensureReady() {
    if (!readyPromise) {
      readyPromise = (async () => {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS users (
            user_id TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            pin_hash TEXT NOT NULL,
            pin_salt TEXT NOT NULL,
            pin_code TEXT,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            last_seen_at TEXT
          );

          ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_code TEXT;
          ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_data TEXT;
          ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_mime TEXT;
          ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_updated_at TEXT;

          CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT REFERENCES users(user_id) ON DELETE CASCADE,
            role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS channels (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS groups (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            created_by TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS group_members (
            group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'removed')),
            role TEXT NOT NULL DEFAULT 'member',
            invited_by TEXT,
            removed_at TEXT,
            created_at TEXT NOT NULL,
            PRIMARY KEY (group_id, user_id)
          );

          ALTER TABLE group_members ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member';
          ALTER TABLE group_members ADD COLUMN IF NOT EXISTS removed_at TEXT;
          ALTER TABLE group_members DROP CONSTRAINT IF EXISTS group_members_status_check;
          ALTER TABLE group_members ADD CONSTRAINT group_members_status_check CHECK (status IN ('pending', 'accepted', 'rejected', 'removed'));
          UPDATE group_members gm
          SET role = 'admin'
          FROM groups g
          WHERE LOWER(gm.group_id) = LOWER(g.id) AND LOWER(gm.user_id) = LOWER(g.created_by) AND gm.role = 'member';

          CREATE TABLE IF NOT EXISTS messages (
            id SERIAL PRIMARY KEY,
            sender_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            channel_id TEXT REFERENCES channels(id) ON DELETE CASCADE,
            group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,
            recipient_id TEXT REFERENCES users(user_id) ON DELETE CASCADE,
            content TEXT NOT NULL,
            attachment_name TEXT,
            attachment_type TEXT,
            attachment_data TEXT,
            created_at TEXT NOT NULL
          );

          ALTER TABLE messages ADD COLUMN IF NOT EXISTS group_id TEXT REFERENCES groups(id) ON DELETE CASCADE;
          ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_name TEXT;
          ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_type TEXT;
          ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_data TEXT;

          CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, id);
          CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(group_id, id);
          CREATE INDEX IF NOT EXISTS idx_messages_dm ON messages(sender_id, recipient_id, id);
          CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

          CREATE TABLE IF NOT EXISTS conversation_reads (
            user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            conversation_key TEXT NOT NULL,
            last_read_id INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, conversation_key)
          );
          CREATE INDEX IF NOT EXISTS idx_conversation_reads_user ON conversation_reads(user_id);

          CREATE TABLE IF NOT EXISTS typing_status (
            conversation_key TEXT NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            display_name TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            PRIMARY KEY (conversation_key, user_id)
          );
          CREATE INDEX IF NOT EXISTS idx_typing_status_conv ON typing_status(conversation_key, expires_at);

          CREATE TABLE IF NOT EXISTS attachments (
            id TEXT PRIMARY KEY,
            uploader_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            conversation_key TEXT NOT NULL,
            file_name TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            data_base64 TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL;
          ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL;
          ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at TEXT;
          ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at TEXT;
          CREATE INDEX IF NOT EXISTS idx_messages_reply_to ON messages (reply_to_id) WHERE reply_to_id IS NOT NULL;

          CREATE TABLE IF NOT EXISTS message_reactions (
            message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            emoji TEXT NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (message_id, user_id, emoji)
          );
          CREATE INDEX IF NOT EXISTS idx_message_reactions_msg ON message_reactions(message_id);
          CREATE INDEX IF NOT EXISTS idx_attachments_conv ON attachments(conversation_key);
          CREATE INDEX IF NOT EXISTS idx_messages_group_id_desc ON messages (LOWER(group_id), id DESC) WHERE group_id IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_messages_group_created ON messages (LOWER(group_id), created_at DESC, id DESC) WHERE group_id IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_messages_dm_sender_recipient ON messages (LOWER(sender_id), LOWER(recipient_id), id DESC) WHERE group_id IS NULL AND channel_id IS NULL;
          CREATE INDEX IF NOT EXISTS idx_messages_dm_recipient_sender ON messages (LOWER(recipient_id), LOWER(sender_id), id DESC) WHERE group_id IS NULL AND channel_id IS NULL;
          CREATE INDEX IF NOT EXISTS idx_group_members_user_status ON group_members (LOWER(user_id), status, LOWER(group_id));
          CREATE INDEX IF NOT EXISTS idx_conversation_reads_conv ON conversation_reads (LOWER(conversation_key), LOWER(user_id));
          CREATE INDEX IF NOT EXISTS idx_conversation_reads_user_lower ON conversation_reads (LOWER(user_id));
          CREATE INDEX IF NOT EXISTS idx_users_active_name ON users (is_active, display_name);

          CREATE TABLE IF NOT EXISTS push_subscriptions (
            endpoint TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            p256dh TEXT NOT NULL,
            auth TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(LOWER(user_id));

          CREATE TABLE IF NOT EXISTS announcements (
            id SERIAL PRIMARY KEY,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS call_signals (
            id SERIAL PRIMARY KEY,
            target_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_call_signals_target ON call_signals(LOWER(target_user_id), id);

          CREATE TABLE IF NOT EXISTS call_logs (
            id SERIAL PRIMARY KEY,
            call_id TEXT NOT NULL UNIQUE,
            caller_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            callee_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            status TEXT NOT NULL CHECK (status IN ('ringing', 'connected', 'missed', 'declined', 'ended')),
            started_at TEXT NOT NULL,
            connected_at TEXT,
            ended_at TEXT,
            duration_seconds INTEGER NOT NULL DEFAULT 0
          );
          CREATE INDEX IF NOT EXISTS idx_call_logs_caller ON call_logs(LOWER(caller_id), id DESC);
          CREATE INDEX IF NOT EXISTS idx_call_logs_callee ON call_logs(LOWER(callee_id), id DESC);
        `);
      })();
    }
    return readyPromise;
  }

  return {
    kind: 'postgres',
    ensureReady,
    async get(sql, params = []) {
      await ensureReady();
      const res = await pool.query(toPostgresSql(sql), params);
      return res.rows[0];
    },
    async all(sql, params = []) {
      await ensureReady();
      const res = await pool.query(toPostgresSql(sql), params);
      return res.rows;
    },
    async run(sql, params = []) {
      await ensureReady();
      let pgSql = toPostgresSql(sql);
      if (/^\s*INSERT\s+INTO\s+messages\b/i.test(pgSql) && !/\bRETURNING\b/i.test(pgSql)) {
        pgSql += ' RETURNING id';
      }
      const res = await pool.query(pgSql, params);
      return {
        changes: res.rowCount ?? 0,
        lastInsertRowid: res.rows[0]?.id,
      };
    },
    async close() {
      await pool.end();
    },
  };
}

function wrapSyncDatabase(syncDb, kind) {
  return {
    kind,
    async ensureReady() {},
    async get(sql, params = []) {
      return syncDb.prepare(sql).get(...params);
    },
    async all(sql, params = []) {
      return syncDb.prepare(sql).all(...params);
    },
    async run(sql, params = []) {
      return syncDb.prepare(sql).run(...params);
    },
    async close() {
      syncDb.close();
    },
  };
}

export function createDatabase(dbPath = DEFAULT_DB_PATH, options = {}) {
  const connectionString =
    options.connectionString ?? (dbPath === ':memory:' ? null : process.env.DATABASE_URL);

  if (connectionString && connectionString.trim().length > 0) {
    return createPostgresAdapter(connectionString.trim());
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const DatabaseSync = loadSqlite();
  if (!DatabaseSync) {
    return wrapSyncDatabase(createJsonDatabase(dbPath), 'json');
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY COLLATE NOCASE,
      display_name TEXT NOT NULL,
      pin_hash TEXT NOT NULL,
      pin_salt TEXT NOT NULL,
      pin_code TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_seen_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT,
      role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY COLLATE NOCASE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY COLLATE NOCASE,
      name TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (created_by) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_members (
      group_id TEXT NOT NULL COLLATE NOCASE,
      user_id TEXT NOT NULL COLLATE NOCASE,
      status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'removed')),
      role TEXT NOT NULL DEFAULT 'member',
      invited_by TEXT,
      removed_at TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id TEXT NOT NULL,
      channel_id TEXT,
      group_id TEXT,
      recipient_id TEXT,
      content TEXT NOT NULL,
      attachment_name TEXT,
      attachment_type TEXT,
      attachment_data TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (sender_id) REFERENCES users(user_id) ON DELETE CASCADE,
      FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (recipient_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, id);
    CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(group_id, id);
    CREATE INDEX IF NOT EXISTS idx_messages_dm ON messages(sender_id, recipient_id, id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS conversation_reads (
      user_id TEXT NOT NULL COLLATE NOCASE,
      conversation_key TEXT NOT NULL COLLATE NOCASE,
      last_read_id INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, conversation_key),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_conversation_reads_user ON conversation_reads(user_id);

    CREATE TABLE IF NOT EXISTS typing_status (
      conversation_key TEXT NOT NULL COLLATE NOCASE,
      user_id TEXT NOT NULL COLLATE NOCASE,
      display_name TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (conversation_key, user_id),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_typing_status_conv ON typing_status(conversation_key, expires_at);

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY COLLATE NOCASE,
      uploader_id TEXT NOT NULL COLLATE NOCASE,
      conversation_key TEXT NOT NULL COLLATE NOCASE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      data_base64 TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (uploader_id) REFERENCES users(user_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_attachments_conv ON attachments(conversation_key);
    CREATE INDEX IF NOT EXISTS idx_messages_dm_rev ON messages(recipient_id, sender_id, id);
    CREATE INDEX IF NOT EXISTS idx_messages_group_created ON messages(group_id, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_group_members_user_status ON group_members(user_id, status, group_id);
    CREATE INDEX IF NOT EXISTS idx_conversation_reads_conv ON conversation_reads(conversation_key, user_id);
    CREATE INDEX IF NOT EXISTS idx_users_active_name ON users(is_active, display_name);

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id INTEGER NOT NULL,
      user_id TEXT NOT NULL COLLATE NOCASE,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_message_reactions_msg ON message_reactions(message_id);

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      user_id TEXT NOT NULL COLLATE NOCASE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS call_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_user_id TEXT NOT NULL COLLATE NOCASE,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (target_user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_call_signals_target ON call_signals(target_user_id, id);

    CREATE TABLE IF NOT EXISTS call_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      call_id TEXT NOT NULL UNIQUE,
      caller_id TEXT NOT NULL COLLATE NOCASE,
      callee_id TEXT NOT NULL COLLATE NOCASE,
      status TEXT NOT NULL CHECK (status IN ('ringing', 'connected', 'missed', 'declined', 'ended')),
      started_at TEXT NOT NULL,
      connected_at TEXT,
      ended_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (caller_id) REFERENCES users(user_id) ON DELETE CASCADE,
      FOREIGN KEY (callee_id) REFERENCES users(user_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_call_logs_caller ON call_logs(caller_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_call_logs_callee ON call_logs(callee_id, id DESC);
  `);

  const userCols = db.prepare('PRAGMA table_info(users)').all();
  if (!userCols.some((c) => c.name === 'pin_code')) {
    db.exec('ALTER TABLE users ADD COLUMN pin_code TEXT;');
  }
  if (!userCols.some((c) => c.name === 'avatar_data')) {
    db.exec('ALTER TABLE users ADD COLUMN avatar_data TEXT;');
    db.exec('ALTER TABLE users ADD COLUMN avatar_mime TEXT;');
    db.exec('ALTER TABLE users ADD COLUMN avatar_updated_at TEXT;');
  }

  const msgCols = db.prepare('PRAGMA table_info(messages)').all();
  if (!msgCols.some((c) => c.name === 'group_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN group_id TEXT;');
  }
  if (!msgCols.some((c) => c.name === 'attachment_name')) {
    db.exec('ALTER TABLE messages ADD COLUMN attachment_name TEXT;');
    db.exec('ALTER TABLE messages ADD COLUMN attachment_type TEXT;');
    db.exec('ALTER TABLE messages ADD COLUMN attachment_data TEXT;');
  }
  if (!msgCols.some((c) => c.name === 'attachment_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN attachment_id TEXT;');
  }
  if (!msgCols.some((c) => c.name === 'reply_to_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN reply_to_id INTEGER;');
  }
  if (!msgCols.some((c) => c.name === 'edited_at')) {
    db.exec('ALTER TABLE messages ADD COLUMN edited_at TEXT;');
  }
  if (!msgCols.some((c) => c.name === 'deleted_at')) {
    db.exec('ALTER TABLE messages ADD COLUMN deleted_at TEXT;');
  }

  const gmCols = db.prepare('PRAGMA table_info(group_members)').all();
  if (!gmCols.some((c) => c.name === 'role')) {
    db.exec("ALTER TABLE group_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member';");
    db.exec(`
      UPDATE group_members
      SET role = 'admin'
      WHERE EXISTS (
        SELECT 1 FROM groups g
        WHERE g.id = group_members.group_id AND g.created_by = group_members.user_id
      );
    `);
  }
  if (!gmCols.some((c) => c.name === 'removed_at')) {
    db.exec('ALTER TABLE group_members ADD COLUMN removed_at TEXT;');
  }
  const gmSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'group_members'")
    .get();
  if (gmSchemaRow?.sql && !gmSchemaRow.sql.includes("'removed'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec(`
      ALTER TABLE group_members RENAME TO _group_members_old;
      CREATE TABLE group_members (
        group_id TEXT NOT NULL COLLATE NOCASE,
        user_id TEXT NOT NULL COLLATE NOCASE,
        status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'removed')),
        role TEXT NOT NULL DEFAULT 'member',
        invited_by TEXT,
        removed_at TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (group_id, user_id),
        FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
      );
      INSERT INTO group_members (group_id, user_id, status, role, invited_by, removed_at, created_at)
      SELECT group_id, user_id, status, role, invited_by, removed_at, created_at FROM _group_members_old;
      DROP TABLE _group_members_old;
      CREATE INDEX IF NOT EXISTS idx_group_members_user_status ON group_members(user_id, status, group_id);
    `);
    db.exec('PRAGMA foreign_keys = ON;');
  }

  return wrapSyncDatabase(db, 'sqlite');
}

export function getDb() {
  if (!globalThis.__senditDb) {
    globalThis.__senditDb = createDatabase();
  }
  return globalThis.__senditDb;
}
