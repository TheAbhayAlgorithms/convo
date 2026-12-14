import fs from 'node:fs';
import path from 'node:path';

/**
 * Pure-JS JSON-file-backed fallback implementing the subset of node:sqlite's
 * DatabaseSync API used by SendIt, for runtimes where node:sqlite is unavailable.
 */
export function createJsonDatabase(dbPath) {
  const jsonPath = dbPath === ':memory:' ? null : `${dbPath}.json`;

  const hydrateMsg = (st, m) => {
    const sender = st.users.find((u) => eqNoCase(u.user_id, m.sender_id));
    const reply = m.reply_to_id ? st.messages.find((rm) => rm.id === m.reply_to_id) : null;
    const replySender = reply ? st.users.find((u) => eqNoCase(u.user_id, reply.sender_id)) : null;
    return {
      ...m,
      sender_name: sender ? sender.display_name : m.sender_id,
      reply_sender_id: reply ? reply.sender_id : null,
      reply_sender_name: reply ? (replySender ? replySender.display_name : reply.sender_id) : null,
      reply_content: reply ? reply.content : null,
      reply_attachment_name: reply ? reply.attachment_name : null,
      reply_attachment_type: reply ? reply.attachment_type : null,
      sender_avatar_updated_at: sender ? sender.avatar_updated_at || null : null,
    };
  };

  let state = {
    users: [],
    sessions: [],
    channels: [
      {
        id: 'general',
        name: 'general',
        description: 'Workspace-wide announcements and chat',
        created_at: new Date().toISOString(),
      },
    ],
    groups: [],
    group_members: [],
    push_subscriptions: [],
    announcements: [],
    call_signals: [],
    call_logs: [],
    conversation_reads: [],
    typing_status: [],
    attachments: [],
    message_reactions: [],
    messages: [],
    nextMessageId: 1,
  };

  if (jsonPath && fs.existsSync(jsonPath)) {
    try {
      const loaded = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      state = { ...state, ...loaded };
    } catch {
      // Keep default state if file is unreadable
    }
  }

  function persist() {
    if (!jsonPath) return;
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify(state));
  }

  const eqNoCase = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

  return {
    exec() {},
    close() {},
    prepare(rawSql) {
      const sql = rawSql.replace(/\s+/g, ' ').trim();

      return {
        get(...args) {
          if (sql.startsWith('SELECT 1 FROM users WHERE user_id = ?')) {
            return state.users.some((u) => eqNoCase(u.user_id, args[0])) ? { 1: 1 } : undefined;
          }
          if (sql.startsWith('SELECT token_hash, user_id, role, expires_at FROM sessions WHERE token_hash = ?')) {
            return state.sessions.find((s) => s.token_hash === args[0]);
          }
          if (sql.startsWith('SELECT user_id, display_name, is_active FROM users WHERE user_id = ?')) {
            return state.users.find((u) => eqNoCase(u.user_id, args[0]));
          }
          if (sql.startsWith('SELECT avatar_data, avatar_mime FROM users WHERE user_id = ?')) {
            return state.users.find((u) => eqNoCase(u.user_id, args[0]));
          }
          if (sql.startsWith('SELECT user_id, display_name, pin_hash, pin_salt, is_active FROM users WHERE user_id = ?')) {
            return state.users.find((u) => eqNoCase(u.user_id, args[0]));
          }
          if (sql.startsWith('SELECT user_id, is_active FROM users WHERE user_id = ?')) {
            return state.users.find((u) => eqNoCase(u.user_id, args[0]));
          }
          if (sql.startsWith('SELECT user_id FROM users WHERE user_id = ?')) {
            return state.users.find((u) => eqNoCase(u.user_id, args[0]));
          }
          if (sql.startsWith('SELECT 1 FROM channels WHERE id = ?')) {
            return state.channels.some((c) => eqNoCase(c.id, args[0])) ? { 1: 1 } : undefined;
          }
          if (sql.startsWith('SELECT id FROM channels WHERE id = ?')) {
            return state.channels.find((c) => eqNoCase(c.id, args[0]));
          }
          if (sql.startsWith('SELECT id, name FROM groups WHERE id = ?') ||
              sql.startsWith('SELECT id, name, created_by, created_at FROM groups WHERE id = ?')) {
            return state.groups.find((g) => eqNoCase(g.id, args[0]));
          }
          if (sql.startsWith('SELECT status FROM group_members WHERE group_id = ? AND user_id = ?') ||
              sql.startsWith('SELECT status, removed_at FROM group_members WHERE group_id = ? AND user_id = ?') ||
              sql.startsWith('SELECT status, role FROM group_members WHERE group_id = ? AND user_id = ?') ||
              sql.startsWith('SELECT user_id, role FROM group_members WHERE group_id = ? AND user_id = ?')) {
            return state.group_members.find(
              (m) => eqNoCase(m.group_id, args[0]) && eqNoCase(m.user_id, args[1])
            );
          }
          if (sql.startsWith('SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')) {
            const [message_id, user_id, emoji] = args;
            const found = (state.message_reactions || []).some(
              (r) => r.message_id === Number(message_id) && eqNoCase(r.user_id, user_id) && r.emoji === emoji
            );
            return found ? { 1: 1 } : undefined;
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.id = ?')) {
            const msg = state.messages.find((m) => m.id === Number(args[0]));
            return msg ? hydrateMsg(state, msg) : undefined;
          }
          if (sql.includes("FROM group_members WHERE group_id = ? AND status = 'accepted' ORDER BY created_at ASC LIMIT 1")) {
            return state.group_members
              .filter((m) => eqNoCase(m.group_id, args[0]) && m.status === 'accepted')
              .sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
          }
          if (sql.startsWith('SELECT last_read_id FROM conversation_reads WHERE user_id = ? AND conversation_key = ?')) {
            return (state.conversation_reads || []).find(
              (r) => eqNoCase(r.user_id, args[0]) && eqNoCase(r.conversation_key, args[1])
            );
          }
          if (sql.startsWith('SELECT expires_at FROM typing_status WHERE conversation_key = ? AND user_id = ?')) {
            return (state.typing_status || []).find(
              (t) => eqNoCase(t.conversation_key, args[0]) && eqNoCase(t.user_id, args[1])
            );
          }
          if (sql.startsWith('SELECT id, uploader_id, conversation_key, file_name, mime_type, size_bytes, data_base64 FROM attachments WHERE id = ?')) {
            return (state.attachments || []).find((a) => eqNoCase(a.id, args[0]));
          }
          if (sql.startsWith('SELECT id, file_name, mime_type, size_bytes, conversation_key FROM attachments WHERE id = ?')) {
            return (state.attachments || []).find((a) => eqNoCase(a.id, args[0]));
          }
          return undefined;
        },

        all(...args) {
          if (sql.startsWith('SELECT user_id, display_name, pin_code, is_active, created_at, last_seen_at FROM users') ||
              sql.startsWith('SELECT user_id, display_name, is_active, created_at, last_seen_at FROM users')) {
            return [...state.users].sort((a, b) => b.created_at.localeCompare(a.created_at));
          }
          if (sql.includes('FROM users WHERE is_active = 1 ORDER BY display_name ASC')) {
            return state.users
              .filter((u) => u.is_active)
              .sort((a, b) => a.display_name.localeCompare(b.display_name));
          }
          if (sql.startsWith('SELECT id, name, description, created_at FROM channels') ||
              sql.startsWith('SELECT id, name, description FROM channels')) {
            return [...state.channels].sort((a, b) => a.created_at.localeCompare(b.created_at));
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.channel_id = ?')) {
            const [channelId, limit] = args;
            return state.messages
              .filter((m) => m.channel_id && eqNoCase(m.channel_id, channelId))
              .sort((a, b) => b.id - a.id)
              .slice(0, limit)
              .map((m) => {
                const sender = state.users.find((u) => eqNoCase(u.user_id, m.sender_id));
                return { ...m, sender_name: sender ? sender.display_name : m.sender_id };
              });
          }
          if (sql.includes('FROM groups g') && (sql.includes("gm.status = 'accepted'") || sql.includes("gm.status IN ('accepted', 'removed')"))) {
            const [userId] = args;
            return state.groups
              .map((g) => {
                const gm = state.group_members.find(
                  (m) =>
                    eqNoCase(m.group_id, g.id) &&
                    eqNoCase(m.user_id, userId) &&
                    (m.status === 'accepted' || m.status === 'removed')
                );
                if (!gm) return null;
                return {
                  id: g.id,
                  name: g.name,
                  created_at: g.created_at,
                  my_status: gm.status,
                  removed_at: gm.removed_at || null,
                  member_count: state.group_members.filter(
                    (m) => eqNoCase(m.group_id, g.id) && m.status === 'accepted'
                  ).length,
                  pending_count: state.group_members.filter(
                    (m) => eqNoCase(m.group_id, g.id) && m.status === 'pending'
                  ).length,
                };
              })
              .filter(Boolean)
              .sort((a, b) => b.created_at.localeCompare(a.created_at));
          }
          if (sql.includes('FROM push_subscriptions WHERE user_id IN')) {
            const ids = args.map((a) => String(a).toLowerCase());
            return (state.push_subscriptions || []).filter((s) =>
              ids.includes(String(s.user_id).toLowerCase())
            );
          }
          if (sql.includes('FROM push_subscriptions WHERE user_id = ?')) {
            return (state.push_subscriptions || []).filter((s) => eqNoCase(s.user_id, args[0]));
          }
          if (sql.includes('FROM call_logs WHERE call_id = ?')) {
            return (state.call_logs || []).find((c) => c.call_id === args[0]);
          }
          if (sql.includes('FROM call_signals')) {
            const [targetUserId, afterId, cutoff] = args;
            return (state.call_signals || []).filter(
              (s) =>
                eqNoCase(s.target_user_id, targetUserId) &&
                s.id > Number(afterId || 0) &&
                (!cutoff || s.created_at >= cutoff)
            );
          }
          if (sql.includes('FROM call_logs cl') && sql.includes('ORDER BY cl.id DESC')) {
            const [u1] = args;
            return (state.call_logs || [])
              .filter((c) => eqNoCase(c.caller_id, u1) || eqNoCase(c.callee_id, u1))
              .sort((a, b) => b.id - a.id)
              .slice(0, 50)
              .map((c) => {
                const caller = state.users.find((u) => eqNoCase(u.user_id, c.caller_id));
                const callee = state.users.find((u) => eqNoCase(u.user_id, c.callee_id));
                return {
                  ...c,
                  caller_name: caller ? caller.display_name : c.caller_id,
                  callee_name: callee ? callee.display_name : c.callee_id,
                };
              });
          }
          if (sql.includes('FROM announcements ORDER BY id DESC LIMIT 1')) {
            const list = state.announcements || [];
            return list[list.length - 1];
          }
          if (sql.startsWith('SELECT message_id, user_id, emoji FROM message_reactions WHERE message_id IN')) {
            const ids = new Set(args.map((id) => Number(id)));
            return (state.message_reactions || []).filter((r) => ids.has(r.message_id));
          }
          if (sql.startsWith('SELECT user_id, emoji FROM message_reactions WHERE message_id = ?')) {
            const messageId = Number(args[0]);
            return (state.message_reactions || []).filter((r) => r.message_id === messageId);
          }
          if (sql.includes('FROM group_members gm') && sql.includes("gm.status IN ('accepted', 'pending')")) {
            const [groupId] = args;
            return state.group_members
              .filter((gm) => eqNoCase(gm.group_id, groupId) && (gm.status === 'accepted' || gm.status === 'pending'))
              .map((gm) => {
                const u = state.users.find((usr) => eqNoCase(usr.user_id, gm.user_id));
                return {
                  user_id: gm.user_id,
                  display_name: u ? u.display_name : gm.user_id,
                  avatar_updated_at: u ? u.avatar_updated_at || null : null,
                  role: gm.role || 'member',
                  status: gm.status,
                  created_at: gm.created_at,
                };
              })
              .sort((a, b) => a.created_at.localeCompare(b.created_at));
          }
          if (sql.includes('FROM group_members WHERE group_id = ?') && sql.startsWith('SELECT user_id FROM group_members')) {
            return state.group_members
              .filter((gm) => eqNoCase(gm.group_id, args[0]))
              .map((gm) => ({ user_id: gm.user_id }));
          }
          if (sql.includes("FROM group_members WHERE group_id = ? AND status = 'accepted' AND role = 'admin'")) {
            return state.group_members.filter(
              (gm) => eqNoCase(gm.group_id, args[0]) && gm.status === 'accepted' && gm.role === 'admin'
            );
          }
          if (sql.includes('FROM group_members gm') && sql.includes("gm.status = 'pending'")) {
            const [userId] = args;
            return state.group_members
              .filter((m) => eqNoCase(m.user_id, userId) && m.status === 'pending')
              .map((m) => {
                const g = state.groups.find((grp) => eqNoCase(grp.id, m.group_id));
                const inviter = state.users.find((u) => eqNoCase(u.user_id, m.invited_by));
                return {
                  group_id: m.group_id,
                  group_name: g ? g.name : m.group_id,
                  invited_by_name: inviter ? inviter.display_name : m.invited_by,
                  created_at: m.created_at,
                };
              })
              .sort((a, b) => b.created_at.localeCompare(a.created_at));
          }
          if (sql.startsWith('SELECT conversation_key, last_read_id FROM conversation_reads WHERE user_id = ?')) {
            return (state.conversation_reads || []).filter((r) => eqNoCase(r.user_id, args[0]));
          }
          if (sql.includes('FROM conversation_reads cr') && sql.includes('WHERE cr.conversation_key = ?')) {
            const [convKey, excludeUserId] = args;
            return (state.conversation_reads || [])
              .filter((cr) => eqNoCase(cr.conversation_key, convKey) && !eqNoCase(cr.user_id, excludeUserId))
              .map((cr) => {
                const u = state.users.find((usr) => eqNoCase(usr.user_id, cr.user_id));
                return {
                  user_id: cr.user_id,
                  display_name: u ? u.display_name : cr.user_id,
                  last_read_id: cr.last_read_id,
                };
              });
          }
          if (sql.startsWith('SELECT user_id, display_name FROM typing_status WHERE conversation_key = ? AND expires_at > ?')) {
            const [convKey, nowIso, excludeUserId] = args;
            return (state.typing_status || []).filter(
              (t) =>
                eqNoCase(t.conversation_key, convKey) &&
                t.expires_at > nowIso &&
                (!excludeUserId || !eqNoCase(t.user_id, excludeUserId))
            );
          }
          if (sql.includes('FROM messages') && sql.includes('WHERE group_id IS NULL AND channel_id IS NULL AND (sender_id = ? OR recipient_id = ?)')) {
            const [u1, u2] = args;
            return state.messages
              .filter(
                (m) =>
                  !m.channel_id &&
                  !m.group_id &&
                  (eqNoCase(m.sender_id, u1) || eqNoCase(m.recipient_id, u2))
              )
              .sort((a, b) => b.id - a.id)
              .slice(0, 200);
          }
          if (sql.includes('FROM messages m') && (sql.includes("WHERE gm.user_id = ? AND gm.status = 'accepted'") || sql.includes("WHERE gm.user_id = ? AND gm.status IN ('accepted', 'removed')")) && sql.includes('m.content')) {
            const [userId] = args;
            return state.messages
              .filter((m) => {
                if (!m.group_id) return false;
                const gm = state.group_members.find(
                  (member) =>
                    eqNoCase(member.group_id, m.group_id) &&
                    eqNoCase(member.user_id, userId) &&
                    (member.status === 'accepted' || member.status === 'removed')
                );
                if (!gm) return false;
                if (gm.status === 'removed' && gm.removed_at && m.created_at > gm.removed_at) return false;
                return true;
              })
              .sort((a, b) => b.id - a.id)
              .slice(0, 200)
              .map((m) => {
                const sender = state.users.find((u) => eqNoCase(u.user_id, m.sender_id));
                return { ...m, sender_name: sender ? sender.display_name : m.sender_id };
              });
          }
          if (sql.includes('SELECT sender_id, id FROM messages') && sql.includes('WHERE recipient_id = ?')) {
            const [userId] = args;
            return state.messages
              .filter((m) => !m.channel_id && !m.group_id && m.recipient_id && eqNoCase(m.recipient_id, userId))
              .sort((a, b) => b.id - a.id)
              .slice(0, 100)
              .map((m) => ({ sender_id: m.sender_id, id: m.id }));
          }
          if (sql.includes('SELECT m.group_id, m.id FROM messages m') && sql.includes("gm.status = 'accepted'")) {
            const [userId, senderId] = args;
            return state.messages
              .filter(
                (m) =>
                  m.group_id &&
                  !eqNoCase(m.sender_id, senderId) &&
                  state.group_members.some(
                    (gm) => eqNoCase(gm.group_id, m.group_id) && eqNoCase(gm.user_id, userId) && gm.status === 'accepted'
                  )
              )
              .sort((a, b) => b.id - a.id)
              .slice(0, 100)
              .map((m) => ({ group_id: m.group_id, id: m.id }));
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.group_id = ? AND m.deleted_at IS NULL')) {
            const hasCutoff = sql.includes('m.created_at <= ?');
            const groupId = args[0];
            const cutoff = hasCutoff ? args[1] : null;
            const pattern = hasCutoff ? args[2] : args[1];
            const needle = String(pattern || '').replace(/%/g, '').toLowerCase();
            return state.messages
              .filter(
                (m) =>
                  m.group_id &&
                  eqNoCase(m.group_id, groupId) &&
                  !m.deleted_at &&
                  (!cutoff || m.created_at <= cutoff) &&
                  (String(m.content || '').toLowerCase().includes(needle) ||
                    String(m.attachment_name || '').toLowerCase().includes(needle))
              )
              .sort((a, b) => b.id - a.id)
              .slice(0, 30)
              .map((m) => hydrateMsg(state, m));
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.group_id = ? AND m.id > ?')) {
            const hasCutoff = sql.includes('m.created_at <= ?');
            const groupId = args[0];
            const afterId = args[1];
            const cutoff = hasCutoff ? args[2] : null;
            const limit = hasCutoff ? args[3] : args[2];
            return state.messages
              .filter(
                (m) =>
                  m.group_id &&
                  eqNoCase(m.group_id, groupId) &&
                  m.id > afterId &&
                  (!cutoff || m.created_at <= cutoff)
              )
              .sort((a, b) => a.id - b.id)
              .slice(0, limit)
              .map((m) => hydrateMsg(state, m));
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.group_id = ? AND m.id < ?')) {
            const hasCutoff = sql.includes('m.created_at <= ?');
            const groupId = args[0];
            const beforeId = args[1];
            const cutoff = hasCutoff ? args[2] : null;
            const limit = hasCutoff ? args[3] : args[2];
            return state.messages
              .filter(
                (m) =>
                  m.group_id &&
                  eqNoCase(m.group_id, groupId) &&
                  m.id < beforeId &&
                  (!cutoff || m.created_at <= cutoff)
              )
              .sort((a, b) => b.id - a.id)
              .slice(0, limit)
              .map((m) => hydrateMsg(state, m));
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.group_id = ?')) {
            const hasCutoff = sql.includes('m.created_at <= ?');
            const groupId = args[0];
            const cutoff = hasCutoff ? args[1] : null;
            const limit = hasCutoff ? args[2] : args[1];
            return state.messages
              .filter(
                (m) =>
                  m.group_id &&
                  eqNoCase(m.group_id, groupId) &&
                  (!cutoff || m.created_at <= cutoff)
              )
              .sort((a, b) => b.id - a.id)
              .slice(0, limit)
              .map((m) => hydrateMsg(state, m));
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.channel_id IS NULL AND m.group_id IS NULL AND m.deleted_at IS NULL')) {
            const [u1, u2, , , pattern] = args;
            const needle = String(pattern || '').replace(/%/g, '').toLowerCase();
            return state.messages
              .filter(
                (m) =>
                  !m.channel_id &&
                  !m.group_id &&
                  !m.deleted_at &&
                  ((eqNoCase(m.sender_id, u1) && eqNoCase(m.recipient_id, u2)) ||
                    (eqNoCase(m.sender_id, u2) && eqNoCase(m.recipient_id, u1))) &&
                  (String(m.content || '').toLowerCase().includes(needle) ||
                    String(m.attachment_name || '').toLowerCase().includes(needle))
              )
              .sort((a, b) => b.id - a.id)
              .slice(0, 30)
              .map((m) => hydrateMsg(state, m));
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.channel_id IS NULL AND m.group_id IS NULL AND m.id > ?')) {
            const [afterId, u1, u2, , , limit] = args;
            return state.messages
              .filter(
                (m) =>
                  !m.channel_id &&
                  !m.group_id &&
                  m.id > afterId &&
                  ((eqNoCase(m.sender_id, u1) && eqNoCase(m.recipient_id, u2)) ||
                    (eqNoCase(m.sender_id, u2) && eqNoCase(m.recipient_id, u1)))
              )
              .sort((a, b) => a.id - b.id)
              .slice(0, limit)
              .map((m) => hydrateMsg(state, m));
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.channel_id IS NULL AND m.group_id IS NULL AND m.id < ?')) {
            const [beforeId, u1, u2, , , limit] = args;
            return state.messages
              .filter(
                (m) =>
                  !m.channel_id &&
                  !m.group_id &&
                  m.id < beforeId &&
                  ((eqNoCase(m.sender_id, u1) && eqNoCase(m.recipient_id, u2)) ||
                    (eqNoCase(m.sender_id, u2) && eqNoCase(m.recipient_id, u1)))
              )
              .sort((a, b) => b.id - a.id)
              .slice(0, limit)
              .map((m) => hydrateMsg(state, m));
          }
          if (sql.includes('FROM messages m') && sql.includes('WHERE m.channel_id IS NULL')) {
            const [u1, u2, , , limit] = args;
            return state.messages
              .filter(
                (m) =>
                  !m.channel_id &&
                  !m.group_id &&
                  ((eqNoCase(m.sender_id, u1) && eqNoCase(m.recipient_id, u2)) ||
                    (eqNoCase(m.sender_id, u2) && eqNoCase(m.recipient_id, u1)))
              )
              .sort((a, b) => b.id - a.id)
              .slice(0, limit)
              .map((m) => hydrateMsg(state, m));
          }
          return [];
        },

        run(...args) {
          if (sql.startsWith('INSERT INTO sessions')) {
            const [token_hash, user_id, role, created_at, expires_at] = args;
            state.sessions.push({ token_hash, user_id, role, created_at, expires_at });
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('DELETE FROM sessions WHERE token_hash = ?')) {
            state.sessions = state.sessions.filter((s) => s.token_hash !== args[0]);
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('DELETE FROM sessions WHERE user_id = ?')) {
            state.sessions = state.sessions.filter((s) => !s.user_id || !eqNoCase(s.user_id, args[0]));
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('INSERT INTO users')) {
            const [user_id, display_name, pin_hash, pin_salt, pin_code_or_created, maybe_created] = args;
            const hasPinCode = args.length >= 6;
            state.users.push({
              user_id,
              display_name,
              pin_hash,
              pin_salt,
              pin_code: hasPinCode ? pin_code_or_created : null,
              is_active: 1,
              created_at: hasPinCode ? maybe_created : pin_code_or_created,
              last_seen_at: null,
            });
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('UPDATE users SET avatar_data = ?, avatar_mime = ?, avatar_updated_at = ? WHERE user_id = ?')) {
            const [avatar_data, avatar_mime, avatar_updated_at, user_id] = args;
            const u = state.users.find((usr) => eqNoCase(usr.user_id, user_id));
            if (u) {
              u.avatar_data = avatar_data;
              u.avatar_mime = avatar_mime;
              u.avatar_updated_at = avatar_updated_at;
              persist();
            }
            return { changes: u ? 1 : 0 };
          }
          if (sql.startsWith('UPDATE users SET last_seen_at = ? WHERE user_id = ?')) {
            const user = state.users.find((u) => eqNoCase(u.user_id, args[1]));
            if (user) user.last_seen_at = args[0];
            persist();
            return { changes: user ? 1 : 0 };
          }
          if (sql.startsWith('UPDATE users SET display_name = ?, is_active = ? WHERE user_id = ?')) {
            const user = state.users.find((u) => eqNoCase(u.user_id, args[2]));
            if (user) {
              user.display_name = args[0];
              user.is_active = args[1];
            }
            persist();
            return { changes: user ? 1 : 0 };
          }
          if (sql.startsWith('UPDATE users SET pin_hash = ?, pin_salt = ?, pin_code = ? WHERE user_id = ?')) {
            const user = state.users.find((u) => eqNoCase(u.user_id, args[3]));
            if (user) {
              user.pin_hash = args[0];
              user.pin_salt = args[1];
              user.pin_code = args[2];
            }
            persist();
            return { changes: user ? 1 : 0 };
          }
          if (sql.startsWith('UPDATE users SET pin_hash = ?, pin_salt = ? WHERE user_id = ?')) {
            const user = state.users.find((u) => eqNoCase(u.user_id, args[2]));
            if (user) {
              user.pin_hash = args[0];
              user.pin_salt = args[1];
            }
            persist();
            return { changes: user ? 1 : 0 };
          }
          if (sql.startsWith('DELETE FROM users WHERE user_id = ?')) {
            state.users = state.users.filter((u) => !eqNoCase(u.user_id, args[0]));
            state.sessions = state.sessions.filter((s) => !s.user_id || !eqNoCase(s.user_id, args[0]));
            state.messages = state.messages.filter(
              (m) => !eqNoCase(m.sender_id, args[0]) && (!m.recipient_id || !eqNoCase(m.recipient_id, args[0]))
            );
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('INSERT INTO channels')) {
            const [id, name, description, created_at] = args;
            state.channels.push({ id, name, description, created_at });
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('DELETE FROM channels WHERE id = ?')) {
            state.channels = state.channels.filter((c) => !eqNoCase(c.id, args[0]));
            state.messages = state.messages.filter((m) => !m.channel_id || !eqNoCase(m.channel_id, args[0]));
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('INSERT INTO messages (sender_id, channel_id, recipient_id, content, created_at) VALUES (?, ?, NULL, ?, ?)')) {
            const [sender_id, channel_id, content, created_at] = args;
            const id = state.nextMessageId++;
            state.messages.push({ id, sender_id, channel_id, recipient_id: null, content, created_at });
            persist();
            return { lastInsertRowid: id };
          }
          if (sql.startsWith('INSERT INTO conversation_reads')) {
            const [user_id, conversation_key, last_read_id, updated_at] = args;
            state.conversation_reads = state.conversation_reads || [];
            state.conversation_reads.push({ user_id, conversation_key, last_read_id, updated_at });
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('UPDATE conversation_reads SET last_read_id = ?, updated_at = ? WHERE user_id = ? AND conversation_key = ?')) {
            const [last_read_id, updated_at, user_id, conversation_key] = args;
            state.conversation_reads = state.conversation_reads || [];
            const row = state.conversation_reads.find(
              (r) => eqNoCase(r.user_id, user_id) && eqNoCase(r.conversation_key, conversation_key)
            );
            if (row) {
              row.last_read_id = last_read_id;
              row.updated_at = updated_at;
            }
            persist();
            return { changes: row ? 1 : 0 };
          }
          if (sql.startsWith('DELETE FROM typing_status WHERE conversation_key = ? AND user_id = ?')) {
            state.typing_status = (state.typing_status || []).filter(
              (t) => !(eqNoCase(t.conversation_key, args[0]) && eqNoCase(t.user_id, args[1]))
            );
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('INSERT INTO typing_status')) {
            const [conversation_key, user_id, display_name, expires_at] = args;
            state.typing_status = state.typing_status || [];
            state.typing_status.push({ conversation_key, user_id, display_name, expires_at });
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('UPDATE typing_status SET display_name = ?, expires_at = ? WHERE conversation_key = ? AND user_id = ?')) {
            const [display_name, expires_at, conversation_key, user_id] = args;
            const row = (state.typing_status || []).find(
              (t) => eqNoCase(t.conversation_key, conversation_key) && eqNoCase(t.user_id, user_id)
            );
            if (row) {
              row.display_name = display_name;
              row.expires_at = expires_at;
            }
            persist();
            return { changes: row ? 1 : 0 };
          }
          if (sql.startsWith('INSERT INTO groups')) {
            const [id, name, created_by, created_at] = args;
            state.groups.push({ id, name, created_by, created_at });
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('INSERT INTO group_members')) {
            const hasRole = args.length >= 6;
            const [group_id, user_id, status, roleOrInvited, invitedOrCreated, maybeCreated] = args;
            const existing = state.group_members.find(
              (m) => eqNoCase(m.group_id, group_id) && eqNoCase(m.user_id, user_id)
            );
            if (!existing) {
              state.group_members.push({
                group_id,
                user_id,
                status,
                role: hasRole ? roleOrInvited : 'member',
                invited_by: hasRole ? invitedOrCreated : roleOrInvited,
                created_at: hasRole ? maybeCreated : invitedOrCreated,
              });
            }
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('UPDATE groups SET name = ? WHERE id = ?')) {
            const g = state.groups.find((grp) => eqNoCase(grp.id, args[1]));
            if (g) g.name = args[0];
            persist();
            return { changes: g ? 1 : 0 };
          }
          if (sql.startsWith('UPDATE group_members SET status = ?, invited_by = ?, created_at = ?, removed_at = NULL WHERE group_id = ? AND user_id = ?') ||
              sql.startsWith('UPDATE group_members SET status = ?, invited_by = ?, created_at = ? WHERE group_id = ? AND user_id = ?')) {
            const [status, invited_by, created_at, group_id, user_id] = args;
            const m = state.group_members.find((gm) => eqNoCase(gm.group_id, group_id) && eqNoCase(gm.user_id, user_id));
            if (m) {
              m.status = status;
              m.invited_by = invited_by;
              m.created_at = created_at;
              m.removed_at = null;
            }
            persist();
            return { changes: m ? 1 : 0 };
          }
          if (sql.startsWith("UPDATE group_members SET status = 'removed', role = 'member', removed_at = ? WHERE group_id = ? AND user_id = ?")) {
            const [removed_at, group_id, user_id] = args;
            const m = state.group_members.find((gm) => eqNoCase(gm.group_id, group_id) && eqNoCase(gm.user_id, user_id));
            if (m) {
              m.status = 'removed';
              m.role = 'member';
              m.removed_at = removed_at;
            }
            persist();
            return { changes: m ? 1 : 0 };
          }
          if (sql.startsWith('DELETE FROM groups WHERE id = ?')) {
            const [groupId] = args;
            const prevLen = state.groups.length;
            state.groups = state.groups.filter((g) => !eqNoCase(g.id, groupId));
            state.group_members = state.group_members.filter((gm) => !eqNoCase(gm.group_id, groupId));
            state.messages = state.messages.filter((m) => !eqNoCase(m.group_id, groupId));
            persist();
            return { changes: prevLen - state.groups.length };
          }
          if (sql.startsWith('DELETE FROM conversation_reads WHERE conversation_key = ?')) {
            state.conversation_reads = state.conversation_reads.filter(
              (r) => !eqNoCase(r.conversation_key, args[0])
            );
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('INSERT INTO push_subscriptions') || sql.startsWith('UPDATE push_subscriptions')) {
            state.push_subscriptions = state.push_subscriptions || [];
            if (sql.startsWith('INSERT INTO push_subscriptions')) {
              const [endpoint, user_id, p256dh, auth, created_at] = args;
              state.push_subscriptions = state.push_subscriptions.filter((s) => s.endpoint !== endpoint);
              state.push_subscriptions.push({ endpoint, user_id, p256dh, auth, created_at });
            }
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('DELETE FROM push_subscriptions WHERE endpoint = ?')) {
            state.push_subscriptions = (state.push_subscriptions || []).filter(
              (s) => s.endpoint !== args[0]
            );
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('INSERT INTO call_logs')) {
            const [call_id, caller_id, callee_id, status, started_at] = args;
            state.call_logs = state.call_logs || [];
            if (!state.call_logs.some((c) => c.call_id === call_id)) {
              const id = (state.call_logs[state.call_logs.length - 1]?.id || 0) + 1;
              state.call_logs.push({
                id,
                call_id,
                caller_id,
                callee_id,
                status,
                started_at,
                connected_at: null,
                ended_at: null,
                duration_seconds: 0,
              });
            }
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('UPDATE call_logs SET status = ?')) {
            const callId = args[args.length - 1];
            const log = (state.call_logs || []).find((c) => c.call_id === callId);
            if (log) {
              if (sql.includes('connected_at = ?')) {
                log.status = args[0];
                log.connected_at = args[1];
              } else if (sql.includes('duration_seconds = ?')) {
                log.status = args[0];
                log.ended_at = args[1];
                log.duration_seconds = args[2];
              } else {
                log.status = args[0];
                log.ended_at = args[1];
              }
            }
            persist();
            return { changes: log ? 1 : 0 };
          }
          if (sql.startsWith('INSERT INTO call_signals')) {
            const [target_user_id, payload_json, created_at] = args;
            state.call_signals = state.call_signals || [];
            const id = (state.call_signals[state.call_signals.length - 1]?.id || 0) + 1;
            state.call_signals.push({ id, target_user_id, payload_json, created_at });
            if (state.call_signals.length > 200) {
              state.call_signals = state.call_signals.slice(-200);
            }
            persist();
            return { changes: 1, lastInsertRowid: id };
          }
          if (sql.startsWith('DELETE FROM call_signals')) {
            const [cutoff] = args;
            state.call_signals = (state.call_signals || []).filter((s) => s.created_at >= cutoff);
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('DELETE FROM announcements')) {
            state.announcements = [];
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('INSERT INTO announcements')) {
            const [message, created_at] = args;
            state.announcements = state.announcements || [];
            const id = (state.announcements[state.announcements.length - 1]?.id || 0) + 1;
            state.announcements.push({ id, message, created_at });
            persist();
            return { changes: 1, lastInsertRowid: id };
          }
          if (sql.startsWith('DELETE FROM typing_status WHERE conversation_key = ?')) {
            state.typing_status = state.typing_status.filter(
              (t) => !eqNoCase(t.conversation_key, args[0])
            );
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?')) {
            const [role, group_id, user_id] = args;
            const m = state.group_members.find((gm) => eqNoCase(gm.group_id, group_id) && eqNoCase(gm.user_id, user_id));
            if (m) m.role = role;
            persist();
            return { changes: m ? 1 : 0 };
          }
          if (sql.startsWith('DELETE FROM group_members WHERE group_id = ? AND user_id = ?')) {
            state.group_members = state.group_members.filter(
              (gm) => !(eqNoCase(gm.group_id, args[0]) && eqNoCase(gm.user_id, args[1]))
            );
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('UPDATE group_members SET status = ? WHERE group_id = ? AND user_id = ?')) {
            const [status, group_id, user_id] = args;
            const member = state.group_members.find(
              (m) => eqNoCase(m.group_id, group_id) && eqNoCase(m.user_id, user_id)
            );
            if (member) member.status = status;
            persist();
            return { changes: member ? 1 : 0 };
          }
          if (sql.startsWith('INSERT INTO attachments')) {
            const [id, uploader_id, conversation_key, file_name, mime_type, size_bytes, data_base64, created_at] = args;
            state.attachments = state.attachments || [];
            state.attachments.push({
              id,
              uploader_id,
              conversation_key,
              file_name,
              mime_type,
              size_bytes,
              data_base64,
              created_at,
            });
            persist();
            return { changes: 1 };
          }
          if (sql.startsWith('INSERT INTO messages (sender_id, channel_id, group_id, recipient_id, content, attachment_id, attachment_name, attachment_type, reply_to_id, created_at)')) {
            const isGroupInsert = sql.includes('VALUES (?, NULL, ?, NULL');
            const isDmInsert = sql.includes('VALUES (?, NULL, NULL, ?');
            const sender_id = args[0];
            const group_id = isGroupInsert ? args[1] : isDmInsert ? null : args[1];
            const recipient_id = isGroupInsert ? null : isDmInsert ? args[1] : args[2];
            const offset = isGroupInsert || isDmInsert ? 2 : 3;
            const content = args[offset];
            const attachment_id = args[offset + 1];
            const attachment_name = args[offset + 2];
            const attachment_type = args[offset + 3];
            const reply_to_id = args[offset + 4] ?? null;
            const created_at = args[offset + 5];
            const id = state.nextMessageId++;
            state.messages.push({
              id,
              sender_id,
              channel_id: null,
              group_id,
              recipient_id,
              content,
              attachment_id,
              attachment_name,
              attachment_type,
              attachment_data: null,
              reply_to_id,
              edited_at: null,
              deleted_at: null,
              created_at,
            });
            persist();
            return { lastInsertRowid: id };
          }
          if (sql.startsWith('INSERT INTO message_reactions')) {
            const [message_id, user_id, emoji, created_at] = args;
            state.message_reactions = state.message_reactions || [];
            const exists = state.message_reactions.some(
              (r) => r.message_id === Number(message_id) && eqNoCase(r.user_id, user_id) && r.emoji === emoji
            );
            if (!exists) {
              state.message_reactions.push({
                message_id: Number(message_id),
                user_id,
                emoji,
                created_at,
              });
              persist();
            }
            return { changes: exists ? 0 : 1 };
          }
          if (sql.startsWith('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')) {
            const [message_id, user_id, emoji] = args;
            const before = (state.message_reactions || []).length;
            state.message_reactions = (state.message_reactions || []).filter(
              (r) => !(r.message_id === Number(message_id) && eqNoCase(r.user_id, user_id) && r.emoji === emoji)
            );
            persist();
            return { changes: before - state.message_reactions.length };
          }
          if (sql.startsWith('UPDATE messages SET content = ?, edited_at = ? WHERE id = ? AND sender_id = ?')) {
            const [content, edited_at, id, sender_id] = args;
            const msg = state.messages.find(
              (m) => m.id === Number(id) && eqNoCase(m.sender_id, sender_id)
            );
            if (msg && !msg.deleted_at) {
              msg.content = content;
              msg.edited_at = edited_at;
              persist();
              return { changes: 1 };
            }
            return { changes: 0 };
          }
          if (sql.startsWith("UPDATE messages SET content = '', attachment_id = NULL")) {
            const [deleted_at, id, sender_id] = args;
            const msg = state.messages.find(
              (m) => m.id === Number(id) && eqNoCase(m.sender_id, sender_id)
            );
            if (msg) {
              msg.content = '';
              msg.attachment_id = null;
              msg.attachment_name = null;
              msg.attachment_type = null;
              msg.attachment_data = null;
              msg.deleted_at = deleted_at;
              persist();
              return { changes: 1 };
            }
            return { changes: 0 };
          }
          if (sql.startsWith('INSERT INTO messages (sender_id, channel_id, group_id, recipient_id, content, attachment_name, attachment_type, attachment_data, created_at) VALUES (?, NULL, ?, NULL, ?, ?, ?, ?, ?)')) {
            const [sender_id, group_id, content, attachment_name, attachment_type, attachment_data, created_at] = args;
            const id = state.nextMessageId++;
            state.messages.push({
              id,
              sender_id,
              channel_id: null,
              group_id,
              recipient_id: null,
              content,
              attachment_name,
              attachment_type,
              attachment_data,
              created_at,
            });
            persist();
            return { lastInsertRowid: id };
          }
          if (sql.startsWith('INSERT INTO messages (sender_id, channel_id, recipient_id, content, attachment_name, attachment_type, attachment_data, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?)')) {
            const [sender_id, recipient_id, content, attachment_name, attachment_type, attachment_data, created_at] = args;
            const id = state.nextMessageId++;
            state.messages.push({
              id,
              sender_id,
              channel_id: null,
              group_id: null,
              recipient_id,
              content,
              attachment_name,
              attachment_type,
              attachment_data,
              created_at,
            });
            persist();
            return { lastInsertRowid: id };
          }
          if (sql.startsWith('INSERT INTO messages (sender_id, channel_id, group_id, recipient_id, content, created_at) VALUES (?, NULL, ?, NULL, ?, ?)')) {
            const [sender_id, group_id, content, created_at] = args;
            const id = state.nextMessageId++;
            state.messages.push({ id, sender_id, channel_id: null, group_id, recipient_id: null, content, created_at });
            persist();
            return { lastInsertRowid: id };
          }
          if (sql.startsWith('INSERT INTO messages (sender_id, channel_id, recipient_id, content, created_at) VALUES (?, NULL, ?, ?, ?)')) {
            const [sender_id, recipient_id, content, created_at] = args;
            const id = state.nextMessageId++;
            state.messages.push({ id, sender_id, channel_id: null, recipient_id, content, created_at });
            persist();
            return { lastInsertRowid: id };
          }
          return { changes: 0 };
        },
      };
    },
  };
}
