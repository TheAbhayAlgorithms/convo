import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { resolveAdminSecret } from './auth.js';

function getSupabaseUrl() {
  return (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
}

function getSupabaseServerKey() {
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();
}

export function isSupabaseRealtimeEnabled() {
  return Boolean(
    (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim() &&
      (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim()
  );
}

export function getConversationScopeKey(type, idA, idB = '') {
  if (type === 'group') {
    return `group:${String(idA).toLowerCase()}`;
  }
  const pair = [String(idA).toLowerCase(), String(idB).toLowerCase()].sort();
  return `dm:${pair[0]}:${pair[1]}`;
}

export function getRealtimeChannelName(scopeKey) {
  const secret = resolveAdminSecret();
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`rt:${scopeKey}`)
    .digest('hex')
    .slice(0, 24);
  return `sendit:${scopeKey}:${sig}`;
}

export function getUserRealtimeChannel(userId) {
  return getRealtimeChannelName(`user:${String(userId).toLowerCase()}`);
}

let serverClient = null;
let serverClientSig = '';

function getSupabaseServerClient() {
  const url = getSupabaseUrl();
  const key = getSupabaseServerKey();
  if (!url || !key) return null;
  const sig = `${url}|${key.slice(0, 8)}`;
  if (!serverClient || serverClientSig !== sig) {
    serverClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    serverClientSig = sig;
  }
  return serverClient;
}

/**
 * Broadcast an event over Supabase Realtime without blocking the request on failure.
 */
export async function broadcastRealtimeEvent(channelName, event, payload) {
  const client = getSupabaseServerClient();
  if (!client || !channelName) return false;
  try {
    const ch = client.channel(channelName);
    await ch.httpSend(event, payload, { timeout: 1500 });
    return true;
  } catch {
    return false;
  }
}
