'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { BrandLogo } from '../components/BrandLogo.jsx';
import { LoginMotionStage } from '../components/LoginMotionStage.jsx';
import { Avatar } from '../components/Avatar.jsx';
import { MessageRow } from '../components/MessageRow.jsx';
import { OtpInput } from '../components/OtpInput.jsx';
import { ThemeToggle } from '../components/ThemeToggle.jsx';
import { MAX_ATTACHMENT_BYTES, formatFileSize, validateAttachmentFile } from '../lib/config.js';
import { getSupabaseBrowserClient } from '../lib/realtime-client.js';
import { readAndMigrateStorage } from '../lib/storage.js';
import {
  CALL_ICE_SERVERS,
  attachReceiverE2EE,
  attachSenderE2EE,
  deriveCallAesKey,
  formatCallDuration,
  generateCallE2eeKeyPair,
  supportsEncodedAudioE2EE,
} from '../lib/voice-call.js';

const SIDEBAR_CACHE_KEY = 'convo_sidebar_cache_v1';
const LEGACY_SIDEBAR_CACHE_KEY = 'sendit_sidebar_cache_v1';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function mergeAndSortMessages(prev, incoming, replaceTempId = null) {
  const byNumericId = new Map();
  const temps = [];

  for (const m of prev) {
    if (replaceTempId && m.id === replaceTempId) continue;
    if (typeof m.id === 'number') {
      byNumericId.set(m.id, m);
    } else {
      temps.push(m);
    }
  }

  for (const m of incoming) {
    if (typeof m.id === 'number') {
      byNumericId.set(m.id, m);
    } else if (!temps.some((t) => t.id === m.id)) {
      temps.push(m);
    }
  }

  const confirmed = Array.from(byNumericId.values()).sort((a, b) => {
    const ta = new Date(a.createdAt).getTime();
    const tb = new Date(b.createdAt).getTime();
    if (ta !== tb) return ta - tb;
    return a.id - b.id;
  });

  temps.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  return [...confirmed, ...temps];
}

const SUGGESTIONS = ['👋', 'Hey!', "What's up?"];

const EMOJIS = [
  '😀', '😂', '😍', '🥰', '😎', '🤔',
  '😭', '🙏', '👍', '❤️', '🔥', '✨',
  '🎉', '💯', '👋', '👏', '🤝', '🫶',
];

function isEmojiOnly(text) {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return trimmed.replace(/[\p{Extended_Pictographic}\uFE0F\u200D\s]/gu, '').length === 0;
}

function getDateKey(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function formatDateSeparator(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((startOfToday - startOfTarget) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  }
  return date.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatSidebarTime(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((startOfToday - startOfTarget) / 86400000);
  if (diffDays === 0) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  if (diffDays === 1) {
    return 'Yesterday';
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatLastSeen(iso, isOnline) {
  if (isOnline) return 'Last seen just now';
  if (!iso) return 'Not seen yet';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not seen yet';
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((startToday.getTime() - startTarget.getTime()) / (1000 * 60 * 60 * 24));
  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (diffDays === 0) return `Last seen today at ${timeStr}`;
  if (diffDays === 1) return `Last seen yesterday at ${timeStr}`;
  const dateStr = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `Last seen ${dateStr} at ${timeStr}`;
}

function formatPreviewText(lastMessage, myUserId = '', isGroup = false) {
  if (!lastMessage) return '';
  let base = '';
  if (lastMessage.content) {
    base = lastMessage.content;
  } else if (lastMessage.attachmentType?.startsWith('image/')) {
    base = 'Photo';
  } else {
    base = lastMessage.attachmentName || 'File';
  }
  if (isGroup && lastMessage.senderId) {
    const prefix =
      myUserId && lastMessage.senderId.toLowerCase() === myUserId.toLowerCase()
        ? 'You'
        : lastMessage.senderName || lastMessage.senderId;
    return `${prefix}: ${base}`;
  }
  return base;
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export default function HomePage() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [user, setUser] = useState(null);
  const [users, setUsers] = useState([]);
  const [groups, setGroups] = useState([]);
  const [groupInvites, setGroupInvites] = useState([]);
  const [announcement, setAnnouncement] = useState(null);
  const [realtimeInfo, setRealtimeInfo] = useState({ enabled: false, userChannel: null });
  const [reconnecting, setReconnecting] = useState(false);
  // activeTarget: { type: 'dm' | 'group', id: string } | null
  const [activeTarget, setActiveTarget] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [newMsgCount, setNewMsgCount] = useState(0);
  const [unreadMap, setUnreadMap] = useState({});
  const [typingUsers, setTypingUsers] = useState([]);
  const [readReceipts, setReadReceipts] = useState({ peerLastReadId: 0, groupReads: [] });
  const [mobileView, setMobileView] = useState('list'); // 'list' | 'chat'

  // Create group modal state
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [groupError, setGroupError] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);

  // Browser notifications state
  const [notifStatus, setNotifStatus] = useState('default'); // 'default' | 'granted' | 'denied' | 'unsupported'
  const notifiedIdsRef = useRef(new Set());
  const bootstrapInitializedRef = useRef(false);

  // Group Info panel state
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [groupInfo, setGroupInfo] = useState(null);
  const [groupInfoLoading, setGroupInfoLoading] = useState(false);
  const [groupInfoError, setGroupInfoError] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [addMemberIds, setAddMemberIds] = useState([]);

  // Login form state
  const [loginStep, setLoginStep] = useState('welcome'); // 'welcome' | 'credentials'
  const [userIdInput, setUserIdInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [pinStatus, setPinStatus] = useState('idle'); // 'idle' | 'verifying' | 'success' | 'error'
  const [loginError, setLoginError] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const lastLoginAttemptRef = useRef('');

  // Visual viewport tracking so mobile keyboard leaves zero extra gap
  const [vvStyle, setVvStyle] = useState(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const update = () => {
      if (window.innerWidth > 767) {
        setVvStyle(null);
        return;
      }
      setVvStyle({
        height: `${vv.height}px`,
        top: `${vv.offsetTop}px`,
        bottom: 'auto',
      });
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
  return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);

  // Composer & attachment state
  const [draft, setDraft] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [attachError, setAttachError] = useState('');
  const [pendingFile, setPendingFile] = useState(null); // { file, previewUrl, progress, status: 'ready'|'uploading'|'failed', error }
  const [replyingTo, setReplyingTo] = useState(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState(null);
  const highlightTimerRef = useRef(null);
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [sidebarTab, setSidebarTab] = useState('chats'); // 'chats' | 'calls'
  const [callHistory, setCallHistory] = useState([]);
  const [callHistoryLoading, setCallHistoryLoading] = useState(false);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [chatSearchResults, setChatSearchResults] = useState([]);
  const [chatSearching, setChatSearching] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [copiedMyId, setCopiedMyId] = useState(false);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [callState, setCallState] = useState(null);
  const [callMuted, setCallMuted] = useState(false);
  const [callSpeakerMuted, setCallSpeakerMuted] = useState(false);
  const [callElapsed, setCallElapsed] = useState(0);
  const [callError, setCallError] = useState('');
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const callStateRef = useRef(null);
  callStateRef.current = callState;
  const callAesKeyRef = useRef(null);
  const callKeyPairRef = useRef(null);
  const pendingIceRef = useRef([]);
  const lastCallSignalIdRef = useRef(0);
  const processedCallSignalsRef = useRef(new Set());
  const userMenuRef = useRef(null);
  const headerMenuRef = useRef(null);
  const [lightboxImage, setLightboxImage] = useState(null); // { url, name }
  const [isSending, setIsSending] = useState(false);
  const isSendingRef = useRef(false);
  const uploadXhrRef = useRef(null);
  const textareaRef = useRef(null);
  const imageInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const composerRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const activeTargetRef = useRef(null);
  const mobileViewRef = useRef('list');
  mobileViewRef.current = mobileView;
  const groupsRef = useRef([]);
  groupsRef.current = groups;
  const lastSyncedIdRef = useRef(0);
  const pollInFlightRef = useRef(false);
  const lastTypingSentRef = useRef(0);
  const typingStopTimerRef = useRef(null);
  const messagesRef = useRef([]);
  messagesRef.current = messages;
  const isNearBottomRef = useRef(true);
  const readTimerRef = useRef(null);
  const convChannelRef = useRef(null);
  const userChannelRef = useRef(null);
  const realtimeTypingRef = useRef(new Map());
  const typingSweepTimerRef = useRef(null);

  // Instant sidebar hydration from localStorage cache (with one-time legacy key migration)
  useEffect(() => {
    try {
      const raw = readAndMigrateStorage(SIDEBAR_CACHE_KEY, LEGACY_SIDEBAR_CACHE_KEY);
      if (!raw) return;
      const cached = JSON.parse(raw);
      if (cached?.user && Array.isArray(cached.users) && Array.isArray(cached.groups)) {
        setUser(cached.user);
        setUsers(cached.users);
        setGroups(cached.groups);
        setCheckingAuth(false);
      }
    } catch {
      // Ignore corrupt cache
    }
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = true;
    setNewMsgCount(0);
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, []);

  const isTargetOpenAndVisible = useCallback((target) => {
    if (!target) return false;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
    if (typeof window !== 'undefined' && window.innerWidth <= 767 && mobileViewRef.current !== 'chat') {
      return false;
    }
    const curr = activeTargetRef.current;
    return Boolean(curr && curr.type === target.type && curr.id === target.id);
  }, []);

  const markTargetRead = useCallback((uid, target, maxId) => {
    if (!uid || !target || !maxId) return;
    if (!isTargetOpenAndVisible(target)) return;
    const key = `${target.type}:${target.id}`;
    setUnreadMap((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    clearTimeout(readTimerRef.current);
    readTimerRef.current = setTimeout(() => {
      api('/api/chat/read', {
        method: 'POST',
        body: JSON.stringify({ conversationKey: key, lastReadId: maxId }),
      }).catch(() => {});
    }, 350);
  }, [isTargetOpenAndVisible]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifStatus('unsupported');
    } else {
      setNotifStatus(Notification.permission);
    }
  }, []);

  // Register static-only PWA service worker & listen for install prompt & notification clicks
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let onSwMessage = null;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
      onSwMessage = (event) => {
        if (event.data?.type === 'NOTIFICATION_CLICK' && event.data?.target) {
          const target = event.data.target;
          if (window.innerWidth <= 767) {
            mobileViewRef.current = 'chat';
            setMobileView('chat');
          }
          activeTargetRef.current = target;
          setActiveTarget(target);
        }
      };
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    const params = new URLSearchParams(window.location.search);
    const tType = params.get('targetType');
    const tId = params.get('targetId');
    if ((tType === 'group' || tType === 'dm') && tId) {
      const target = { type: tType, id: tId };
      if (window.innerWidth <= 767) {
        mobileViewRef.current = 'chat';
        setMobileView('chat');
      }
      activeTargetRef.current = target;
      setActiveTarget(target);
      window.history.replaceState({}, '', '/');
    }
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      if (onSwMessage && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const ensurePushSubscription = useCallback(async () => {
    if (
      typeof window === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window) ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    ) {
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      if (!reg?.pushManager) return;
      const { publicKey } = await api('/api/chat/push');
      if (!publicKey) return;
      const expectedBytes = urlBase64ToUint8Array(publicKey);

      let sub = await reg.pushManager.getSubscription();
      if (sub) {
        const existingKey = sub.options?.applicationServerKey
          ? new Uint8Array(sub.options.applicationServerKey)
          : null;
        const matches =
          existingKey &&
          existingKey.length === expectedBytes.length &&
          existingKey.every((b, idx) => b === expectedBytes[idx]);
        if (!matches) {
          await sub.unsubscribe().catch(() => {});
          sub = null;
        }
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedBytes,
        });
      }
      const json = sub.toJSON();
      if (json?.endpoint && json?.keys?.p256dh && json?.keys?.auth) {
        await api('/api/chat/push', {
          method: 'POST',
          body: JSON.stringify(json),
        });
      }
    } catch {
      // Ignore push subscription failures (e.g. unsupported browser/private mode)
    }
  }, []);

  useEffect(() => {
    if (user?.userId && notifStatus === 'granted') {
      ensurePushSubscription();
    }
  }, [user?.userId, notifStatus, ensurePushSubscription]);

  const requestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifStatus('unsupported');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setNotifStatus(perm);
      if (perm === 'granted') {
        await ensurePushSubscription();
      }
    } catch {
      setNotifStatus('denied');
    }
  };

  const fireNotification = useCallback((msgId, title, body, target) => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    if (notifiedIdsRef.current.has(msgId)) return;
    notifiedIdsRef.current.add(msgId);
    const options = {
      body,
      icon: '/icon-192.png',
      badge: '/notification-badge.png',
      tag: `${target.type}:${target.id}`,
      renotify: true,
      data: { target },
    };
    const showFallback = () => {
      try {
        const n = new Notification(title, options);
        n.onclick = () => {
          window.focus();
          if (window.innerWidth <= 767) {
            mobileViewRef.current = 'chat';
            setMobileView('chat');
          }
          activeTargetRef.current = target;
          setActiveTarget(target);
          n.close();
        };
      } catch {
        // Ignore environments where Notification constructor is restricted
      }
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => {
          if (reg && typeof reg.showNotification === 'function') {
            return reg.showNotification(title, options);
          }
          showFallback();
        })
        .catch(() => {
          showFallback();
        });
    } else {
      showFallback();
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    const data = await api('/api/chat/bootstrap');
    setUser(data.user);
    setUsers(data.users);
    setGroups(data.groups || []);
    setGroupInvites(data.groupInvites || []);
    setAnnouncement(data.announcement || null);
    if (data.realtime) {
      setRealtimeInfo(data.realtime);
    }

    try {
      localStorage.setItem(
        SIDEBAR_CACHE_KEY,
        JSON.stringify({
          user: data.user,
          users: data.users,
          groups: data.groups || [],
        })
      );
    } catch {
      // Ignore storage quota errors
    }

    const peers = data.users.filter((u) => u.userId !== data.user.userId);
    const acceptedGroups = data.groups || [];
    const myIdLower = data.user.userId.toLowerCase();

    if (!bootstrapInitializedRef.current) {
      for (const g of acceptedGroups) {
        if (g.lastMessage?.id) notifiedIdsRef.current.add(g.lastMessage.id);
      }
      for (const u of peers) {
        if (u.lastMessage?.id) notifiedIdsRef.current.add(u.lastMessage.id);
      }
      bootstrapInitializedRef.current = true;
    } else {
      for (const g of acceptedGroups) {
        const lm = g.lastMessage;
        if (!lm || String(lm.senderId).toLowerCase() === myIdLower) continue;
        if (!isTargetOpenAndVisible({ type: 'group', id: g.id })) {
          fireNotification(
            lm.id,
            g.name,
            formatPreviewText(lm, data.user.userId, true),
            { type: 'group', id: g.id }
          );
        }
      }
      for (const u of peers) {
        const lm = u.lastMessage;
        if (!lm || String(lm.senderId).toLowerCase() === myIdLower) continue;
        if (!isTargetOpenAndVisible({ type: 'dm', id: u.userId })) {
          fireNotification(
            lm.id,
            u.displayName,
            formatPreviewText(lm),
            { type: 'dm', id: u.userId }
          );
        }
      }
    }

    const nextUnread = {};
    for (const g of acceptedGroups) {
      const key = `group:${g.id}`;
      if (isTargetOpenAndVisible({ type: 'group', id: g.id })) continue;
      if (g.unreadCount > 0) nextUnread[key] = g.unreadCount;
    }
    for (const u of peers) {
      const key = `dm:${u.userId}`;
      if (isTargetOpenAndVisible({ type: 'dm', id: u.userId })) continue;
      if (u.unreadCount > 0) nextUnread[key] = u.unreadCount;
    }
    setUnreadMap(nextUnread);

    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 767;
    setActiveTarget((prev) => {
      if (prev?.type === 'group' && acceptedGroups.some((g) => g.id === prev.id)) return prev;
      if (prev?.type === 'dm' && peers.some((p) => p.userId === prev.id)) return prev;
      if (isMobile) return null;
      if (acceptedGroups.length > 0) return { type: 'group', id: acceptedGroups[0].id };
      if (peers.length > 0) return { type: 'dm', id: peers[0].userId };
      return null;
    });
    return data;
  }, [fireNotification, isTargetOpenAndVisible]);

  const loadMessages = useCallback(async (target, mode = 'initial') => {
    if (!target) {
      setMessages([]);
      setHasMoreMessages(false);
      lastSyncedIdRef.current = 0;
      return;
    }

    const isIncremental = mode === 'incremental' || mode === true;
    const isOlder = mode === 'older';
    const baseQuery =
      target.type === 'group'
        ? `groupId=${encodeURIComponent(target.id)}`
        : `dmWith=${encodeURIComponent(target.id)}`;

    let url = `/api/chat/messages?${baseQuery}&limit=30`;
    if (isIncremental && lastSyncedIdRef.current > 0) {
      url = `/api/chat/messages?${baseQuery}&afterId=${lastSyncedIdRef.current}&limit=50`;
    } else if (isOlder) {
      const oldestNumeric = messagesRef.current.find((m) => typeof m.id === 'number')?.id;
      if (!oldestNumeric) return;
      setLoadingOlder(true);
      url = `/api/chat/messages?${baseQuery}&beforeId=${oldestNumeric}&limit=30`;
    } else if (!isIncremental) {
      setLoadingMessages(true);
    }

    const container = messagesContainerRef.current;
    const prevScrollHeight = container ? container.scrollHeight : 0;
    const prevScrollTop = container ? container.scrollTop : 0;

    try {
      const data = await api(url);

      if (
        activeTargetRef.current?.type !== target.type ||
        activeTargetRef.current?.id !== target.id
      ) {
        return;
      }

      const incoming = data.messages || [];
      if (!realtimeInfo.enabled) {
        setTypingUsers(data.typingUsers || []);
      }
      if (data.readReceipts) {
        setReadReceipts(data.readReceipts);
      }

      if (isOlder) {
        setHasMoreMessages(Boolean(data.hasMore));
        if (incoming.length > 0) {
          setMessages((prev) => mergeAndSortMessages(prev, incoming));
          requestAnimationFrame(() => {
            const el = messagesContainerRef.current;
            if (el) {
              el.scrollTop = el.scrollHeight - prevScrollHeight + prevScrollTop;
            }
          });
        }
        return;
      }

      if (isIncremental && lastSyncedIdRef.current > 0) {
        if (incoming.length === 0) return;
        const maxId = incoming[incoming.length - 1].id;
        if (maxId > lastSyncedIdRef.current) lastSyncedIdRef.current = maxId;

        setMessages((prev) => mergeAndSortMessages(prev, incoming));

        if (user?.userId && isTargetOpenAndVisible(target)) {
          markTargetRead(user.userId, target, maxId);
        } else if (user?.userId && !isTargetOpenAndVisible(target)) {
          const myIdLower = user.userId.toLowerCase();
          for (const m of incoming) {
            if (String(m.senderId).toLowerCase() !== myIdLower) {
              const title =
                target.type === 'group'
                  ? groupsRef.current.find((g) => g.id === target.id)?.name || target.id
                  : m.senderName || m.senderId;
              fireNotification(
                m.id,
                title,
                m.content || (m.attachment?.mimeType?.startsWith('image/') ? 'Photo' : m.attachment?.name || 'File'),
                target
              );
            }
          }
        }

        if (isNearBottomRef.current) {
          scrollToBottom();
        } else {
          const myIdLower = (user?.userId || '').toLowerCase();
          const newCount = incoming.filter((m) => String(m.senderId).toLowerCase() !== myIdLower).length;
          if (newCount > 0) setNewMsgCount((c) => c + newCount);
        }
      } else {
        const maxId = incoming.length > 0 ? incoming[incoming.length - 1].id : 0;
        lastSyncedIdRef.current = maxId;
        setHasMoreMessages(Boolean(data.hasMore));
        setMessages(mergeAndSortMessages([], incoming));
        if (user?.userId && maxId > 0 && isTargetOpenAndVisible(target)) {
          markTargetRead(user.userId, target, maxId);
        }
        scrollToBottom();
      }
    } finally {
      setLoadingMessages(false);
      setLoadingOlder(false);
    }
  }, [scrollToBottom, markTargetRead, fireNotification, isTargetOpenAndVisible, user?.userId, realtimeInfo.enabled]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await loadBootstrap();
      } catch (err) {
        if (active && err.status === 401) {
          try { localStorage.removeItem(SIDEBAR_CACHE_KEY); } catch {}
          setUser(null);
        } else if (active) {
          setUser(null);
        }
      } finally {
        if (active) setCheckingAuth(false);
      }
    })();
  return () => {
      active = false;
    };
  }, [loadBootstrap]);

  // Initial load on conversation switch (only depends on user.userId + activeTarget)
  useEffect(() => {
    activeTargetRef.current = activeTarget;
    lastSyncedIdRef.current = 0;
    setNewMsgCount(0);
    setHasMoreMessages(false);
    setReplyingTo(null);
    setHighlightedMsgId(null);
    setChatSearchOpen(false);
    setChatSearchQuery('');
    setChatSearchResults([]);
    isNearBottomRef.current = true;
    realtimeTypingRef.current.clear();
    setTypingUsers([]);
    setReadReceipts({ peerLastReadId: 0, groupReads: [] });
    if (!user?.userId || !activeTarget) {
      setMessages([]);
      return;
    }
    loadMessages(activeTarget, 'initial').catch(() => {});
  }, [user?.userId, activeTarget, loadMessages]);

  // Helper to apply sidebar_message realtime event without re-fetching bootstrap
  const applySidebarMessage = useCallback(
    ({ targetType, targetId, message }) => {
      if (!message) return;
      const isOpen = isTargetOpenAndVisible({ type: targetType, id: targetId });
      const myIdLower = (user?.userId || '').toLowerCase();
      const isFromMe = String(message.senderId || '').toLowerCase() === myIdLower;

      const preview = {
        id: message.id,
        senderId: message.senderId,
        senderName: message.senderName || message.senderId,
        content: message.content || '',
        attachmentName: message.attachment?.name || null,
        attachmentType: message.attachment?.mimeType || null,
        createdAt: message.createdAt,
      };

      if (targetType === 'group') {
        setGroups((prev) => {
          const updated = prev.map((g) => {
            if (g.id !== targetId) return g;
            return {
              ...g,
              lastMessage: preview,
              unreadCount: !isFromMe && !isOpen ? (g.unreadCount || 0) + 1 : 0,
            };
          });
          return updated.sort((a, b) =>
            (b.lastMessage?.createdAt || b.createdAt || '').localeCompare(
              a.lastMessage?.createdAt || a.createdAt || ''
            )
          );
        });
      } else {
        setUsers((prev) => {
          const updated = prev.map((u) => {
            if (u.userId.toLowerCase() !== String(targetId).toLowerCase()) return u;
            return {
              ...u,
              lastMessage: preview,
              unreadCount: !isFromMe && !isOpen ? (u.unreadCount || 0) + 1 : 0,
            };
          });
          return updated.sort((a, b) => {
            const ta = a.lastMessage?.createdAt || '';
            const tb = b.lastMessage?.createdAt || '';
            if (ta !== tb) return tb.localeCompare(ta);
            return a.displayName.localeCompare(b.displayName);
          });
        });
      }

      if (!isFromMe && !isOpen) {
        const key = `${targetType}:${targetId}`;
        setUnreadMap((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }));
        const notifTitle =
          targetType === 'group'
            ? groupsRef.current.find((g) => g.id === targetId)?.name || targetId
            : message.senderName || message.senderId;
        fireNotification(
          message.id,
          notifTitle,
          formatPreviewText(preview, user?.userId || '', targetType === 'group'),
          { type: targetType, id: targetId }
        );
      }
    },
    [user?.userId, fireNotification, isTargetOpenAndVisible]
  );

  // One Supabase Realtime subscription for sidebar updates
  useEffect(() => {
    if (!user?.userId || !realtimeInfo.enabled || !realtimeInfo.userChannel) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    const ch = supabase
      .channel(realtimeInfo.userChannel)
      .on('broadcast', { event: 'sidebar_message' }, ({ payload }) => {
        if (payload) applySidebarMessage(payload);
      })
      .on('broadcast', { event: 'group_deleted' }, ({ payload }) => {
        if (payload?.groupId && activeTargetRef.current?.type === 'group' && activeTargetRef.current.id === payload.groupId) {
          setActiveTarget(null);
          setGroupInfoOpen(false);
          setGroupInfo(null);
          if (typeof window !== 'undefined' && window.innerWidth <= 767) {
            mobileViewRef.current = 'list';
            setMobileView('list');
          }
        }
        loadBootstrap().catch(() => {});
      })
      .on('broadcast', { event: 'group_member_removed' }, () => {
        loadBootstrap().catch(() => {});
      })
      .on('broadcast', { event: 'call_signal' }, ({ payload }) => {
        if (payload) handleCallSignalRef.current?.(payload);
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setReconnecting(true);
        } else if (status === 'SUBSCRIBED') {
          setReconnecting(false);
        }
      });

    userChannelRef.current = ch;
  return () => {
      supabase.removeChannel(ch);
      if (userChannelRef.current === ch) userChannelRef.current = null;
    };
  }, [user?.userId, realtimeInfo.enabled, realtimeInfo.userChannel, applySidebarMessage]);

  // Resolve realtime channel name for the currently open conversation
  const activeConvChannelName = useMemo(() => {
    if (!activeTarget) return null;
    if (activeTarget.type === 'group') {
      const grp = groups.find((g) => g.id === activeTarget.id);
      if (!grp || grp.myStatus === 'removed') return null;
      return grp.realtimeChannel || null;
    }
    return users.find((u) => u.userId === activeTarget.id)?.realtimeChannel || null;
  }, [activeTarget, groups, users]);

  // One Supabase Realtime subscription for the active conversation (messages, reads, ephemeral typing)
  useEffect(() => {
    if (!user?.userId || !realtimeInfo.enabled || !activeConvChannelName || !activeTarget) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    const targetSnapshot = activeTarget;
    const myIdLower = user.userId.toLowerCase();

    const ch = supabase
      .channel(activeConvChannelName, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'message' }, ({ payload }) => {
        const msg = payload?.message;
        if (!msg) return;
        if (msg.id > lastSyncedIdRef.current) lastSyncedIdRef.current = msg.id;
        setMessages((prev) => mergeAndSortMessages(prev, [msg]));

        if (String(msg.senderId || '').toLowerCase() !== myIdLower) {
          if (isTargetOpenAndVisible(targetSnapshot)) {
            markTargetRead(user.userId, targetSnapshot, msg.id);
          } else {
            const title =
              targetSnapshot.type === 'group'
                ? groupsRef.current.find((g) => g.id === targetSnapshot.id)?.name || targetSnapshot.id
                : msg.senderName || msg.senderId;
            fireNotification(
              msg.id,
              title,
              msg.content || (msg.attachment?.mimeType?.startsWith('image/') ? 'Photo' : msg.attachment?.name || 'File'),
              targetSnapshot
            );
          }
          if (isNearBottomRef.current) {
            scrollToBottom();
          } else {
            setNewMsgCount((c) => c + 1);
          }
        } else if (isNearBottomRef.current) {
          scrollToBottom();
        }
      })
      .on('broadcast', { event: 'reactions_updated' }, ({ payload }) => {
        if (!payload?.messageId) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.messageId ? { ...m, reactions: payload.reactions || [] } : m
          )
        );
      })
      .on('broadcast', { event: 'message_updated' }, ({ payload }) => {
        if (!payload?.id) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.id
              ? {
                  ...m,
                  content: payload.content ?? m.content,
                  attachment: payload.deletedAt ? null : m.attachment,
                  editedAt: payload.editedAt ?? m.editedAt,
                  deletedAt: payload.deletedAt ?? m.deletedAt,
                }
              : m
          )
        );
      })
      .on('broadcast', { event: 'read' }, ({ payload }) => {
        if (!payload?.userId) return;
        if (String(payload.userId).toLowerCase() === myIdLower) return;
        const readId = Number(payload.lastReadId || 0);
        if (targetSnapshot.type === 'dm') {
          setReadReceipts((prev) => ({
            ...prev,
            peerLastReadId: Math.max(prev.peerLastReadId || 0, readId),
          }));
        } else {
          setReadReceipts((prev) => {
            const list = prev.groupReads || [];
            const idx = list.findIndex(
              (r) => String(r.userId).toLowerCase() === String(payload.userId).toLowerCase()
            );
            if (idx >= 0) {
              const next = list.slice();
              next[idx] = {
                ...next[idx],
                lastReadId: Math.max(next[idx].lastReadId || 0, readId),
              };
              return { ...prev, groupReads: next };
            }
            return {
              ...prev,
              groupReads: [
                ...list,
                { userId: payload.userId, displayName: payload.displayName || payload.userId, lastReadId: readId },
              ],
            };
          });
        }
      })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!payload?.userId) return;
        if (String(payload.userId).toLowerCase() === myIdLower) return;
        const uid = String(payload.userId);
        if (payload.isTyping) {
          realtimeTypingRef.current.set(uid, {
            userId: uid,
            displayName: payload.displayName || uid,
            expiresAt: Date.now() + 3200,
          });
        } else {
          realtimeTypingRef.current.delete(uid);
        }
        setTypingUsers(Array.from(realtimeTypingRef.current.values()));
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setReconnecting(true);
        } else if (status === 'SUBSCRIBED') {
          setReconnecting(false);
          if (lastSyncedIdRef.current > 0) {
            loadMessages(targetSnapshot, 'incremental').catch(() => {});
          }
        }
      });

    convChannelRef.current = ch;
  return () => {
      supabase.removeChannel(ch);
      if (convChannelRef.current === ch) convChannelRef.current = null;
    };
  }, [
    user?.userId,
    realtimeInfo.enabled,
    activeConvChannelName,
    activeTarget,
    markTargetRead,
    fireNotification,
    scrollToBottom,
    loadMessages,
  ]);

  // Sweep expired ephemeral typing indicators every 1s
  useEffect(() => {
    if (!realtimeInfo.enabled) return;
    typingSweepTimerRef.current = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [k, v] of realtimeTypingRef.current.entries()) {
        if (v.expiresAt <= now) {
          realtimeTypingRef.current.delete(k);
          changed = true;
        }
      }
      if (changed) {
        setTypingUsers(Array.from(realtimeTypingRef.current.values()));
      }
    }, 1000);
  return () => clearInterval(typingSweepTimerRef.current);
  }, [realtimeInfo.enabled]);

  // Poll pending call signals so voice calls work reliably even without Realtime or if a packet drops
  useEffect(() => {
    if (!user?.userId) return;
    let active = true;
    const intervalMs = callState && callState.status !== 'connected' ? 900 : 2500;
    const pollCalls = async () => {
      try {
        const data = await api(`/api/chat/call?afterId=${lastCallSignalIdRef.current}`);
        if (!active) return;
        if (typeof data.lastId === 'number' && data.lastId > lastCallSignalIdRef.current) {
          lastCallSignalIdRef.current = data.lastId;
        }
        for (const sig of data.signals || []) {
          handleCallSignalRef.current?.(sig);
        }
      } catch {
        // Ignore transient poll errors
      }
    };
    const timer = setInterval(pollCalls, intervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [user?.userId, callState?.status]);

  // Smart sync: presence heartbeat (10s) when Realtime is active, or 1.5s incremental fallback when Realtime is not configured
  useEffect(() => {
    if (!user?.userId) return;
    let tick = 0;
    const intervalMs = realtimeInfo.enabled ? 10000 : 1500;
    const timer = setInterval(async () => {
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      tick += 1;
      try {
        if (!realtimeInfo.enabled) {
          if (activeTargetRef.current) {
            await loadMessages(activeTargetRef.current, 'incremental');
          }
          if (tick % 4 === 0) {
            await loadBootstrap();
          }
        } else {
          await loadBootstrap();
        }
        setReconnecting(false);
      } catch (err) {
        if (err.status === 401) {
          setUser(null);
          setLoginError('Your session ended. Please sign in again.');
        } else {
          setReconnecting(true);
        }
      } finally {
        pollInFlightRef.current = false;
      }
    }, intervalMs);
  return () => clearInterval(timer);
  }, [user?.userId, realtimeInfo.enabled, loadBootstrap, loadMessages]);

  // Reconnection on network online/offline and tab visibility catch-up
  useEffect(() => {
    if (!user?.userId || typeof window === 'undefined') return;
    const onOffline = () => setReconnecting(true);
    const syncNow = async () => {
      setReconnecting(false);
      try {
        await loadBootstrap();
        if (activeTargetRef.current) {
          await loadMessages(activeTargetRef.current, 'incremental');
        }
      } catch {
        setReconnecting(true);
      }
    };
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        syncNow();
        if (activeTargetRef.current && lastSyncedIdRef.current > 0 && isTargetOpenAndVisible(activeTargetRef.current)) {
          markTargetRead(user.userId, activeTargetRef.current, lastSyncedIdRef.current);
        }
      }
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', syncNow);
    document.addEventListener('visibilitychange', onVisChange);
  return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', syncNow);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [user?.userId, loadBootstrap, loadMessages, markTargetRead]);

  // Phone back gesture returns from active chat to chat list
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      mobileViewRef.current = 'list';
      setMobileView('list');
      if (window.innerWidth <= 767) {
        activeTargetRef.current = null;
        setActiveTarget(null);
      }
    };
    window.addEventListener('popstate', onPopState);
  return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const performLogin = useCallback(
    async (rawUserId, rawPin) => {
      const cleanUserId = String(rawUserId || '').trim();
      const cleanPin = String(rawPin || '').trim();
      if (!cleanUserId) {
        setLoginError('Please enter your User ID');
        setPinStatus('error');
        setShakeKey((k) => k + 1);
        return;
      }
      if (cleanPin.length < 6) {
        setLoginError('Please enter your 6-digit PIN');
        setPinStatus('error');
        setShakeKey((k) => k + 1);
        return;
      }

      const attemptKey = `${cleanUserId.toLowerCase()}:${cleanPin}`;
      lastLoginAttemptRef.current = attemptKey;
      setLoginError('');
      setPinStatus('verifying');
      setSubmitting(true);
      try {
        await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            userId: cleanUserId,
            pin: cleanPin,
          }),
        });
        setPinStatus('success');
        await new Promise((r) => setTimeout(r, 380));
        setPinInput('');
        setPinStatus('idle');
        lastLoginAttemptRef.current = '';
        await loadBootstrap();
      } catch (err) {
        setPinStatus('error');
        setLoginError(err.message);
        setShakeKey((k) => k + 1);
      } finally {
        setSubmitting(false);
      }
    },
    [loadBootstrap]
  );

  const handleLogin = async (e) => {
    e.preventDefault();
    if (submitting) return;
    await performLogin(userIdInput, pinInput);
  };

  const handleLogout = async () => {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      if (convChannelRef.current) supabase.removeChannel(convChannelRef.current);
      if (userChannelRef.current) supabase.removeChannel(userChannelRef.current);
    }
    convChannelRef.current = null;
    userChannelRef.current = null;
    clearTimeout(readTimerRef.current);
    clearTimeout(typingStopTimerRef.current);
    try { localStorage.removeItem(SIDEBAR_CACHE_KEY); } catch {}
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    setUsers([]);
    setGroups([]);
    setGroupInvites([]);
    setMessages([]);
    setActiveTarget(null);
    setRealtimeInfo({ enabled: false, userChannel: null });
    setLoginError('');
    cleanupCall();
  };

  const loadCallHistory = useCallback(async () => {
    setCallHistoryLoading(true);
    try {
      const data = await api('/api/chat/calls');
      setCallHistory(data.calls || []);
    } catch {
      // Ignore transient history load errors
    } finally {
      setCallHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.userId && sidebarTab === 'calls') {
      loadCallHistory();
    }
  }, [user?.userId, sidebarTab, loadCallHistory]);

  const cleanupCall = useCallback(() => {
    try {
      pcRef.current?.close();
    } catch {}
    pcRef.current = null;
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      localStreamRef.current = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
    callAesKeyRef.current = null;
    callKeyPairRef.current = null;
    pendingIceRef.current = [];
    callStateRef.current = null;
    setCallState(null);
    setCallMuted(false);
    setCallSpeakerMuted(false);
    setCallElapsed(0);
    setCallError('');
    if (sidebarTab === 'calls') {
      loadCallHistory();
    }
  }, [sidebarTab, loadCallHistory]);

  useEffect(() => {
    if (callState?.status !== 'connected') {
      setCallElapsed(0);
      return;
    }
    const timer = setInterval(() => {
      setCallElapsed((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [callState?.status]);

  const sendCallSignal = useCallback(async (payload) => {
    await api('/api/chat/call', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }, []);

  const createPeerConnection = useCallback(
    (peerId, callId) => {
      const useInsertable = supportsEncodedAudioE2EE();
      const pc = new RTCPeerConnection({
        iceServers: CALL_ICE_SERVERS,
        ...(useInsertable ? { encodedInsertableStreams: true } : {}),
      });
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendCallSignal({
            type: 'ice',
            targetUserId: peerId,
            callId,
            candidate: e.candidate.toJSON(),
          }).catch(() => {});
        }
      };
      pc.ontrack = (e) => {
        if (e.receiver) {
          attachReceiverE2EE(e.receiver, () => callAesKeyRef.current);
        }
        if (remoteAudioRef.current && e.streams?.[0]) {
          remoteAudioRef.current.srcObject = e.streams[0];
          remoteAudioRef.current.play?.().catch(() => {});
        }
      };
      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'connected') {
          setCallState((prev) => (prev && prev.callId === callId ? { ...prev, status: 'connected' } : prev));
        } else if (st === 'failed' || st === 'closed') {
          if (callStateRef.current?.callId === callId) cleanupCall();
        }
      };
      pcRef.current = pc;
      return pc;
    },
    [cleanupCall, sendCallSignal]
  );

  const requestMicrophoneAccess = async () => {
    setCallError('');
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setCallError('Microphone requires HTTPS (or localhost).');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCallError('Microphone is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      stream.getTracks().forEach((t) => t.stop());
      setCallError('');
    } catch (err) {
      const isDenied =
        err?.name === 'NotAllowedError' ||
        err?.name === 'PermissionDeniedError' ||
        /denied|permission/i.test(err?.message || '');
      setCallError(
        isDenied
          ? 'Microphone is blocked. Open Chrome → Settings → Site settings → Microphone (and Phone Settings → Apps → Chrome → Permissions → Microphone) and set to Allow.'
          : err?.message || 'Unable to access microphone'
      );
    }
  };

  const startVoiceCall = async (peer) => {
    if (!peer || callStateRef.current) return;
    setCallError('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCallError('Microphone is not supported in this browser.');
      return;
    }
    const callId = `CALL-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nextState = {
      callId,
      peerId: peer.userId,
      peerName: peer.displayName,
      status: 'calling',
    };
    callStateRef.current = nextState;
    setCallState(nextState);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (!callStateRef.current || callStateRef.current.callId !== callId) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      localStreamRef.current = stream;
      const keyPair = await generateCallE2eeKeyPair().catch(() => null);
      callKeyPairRef.current = keyPair;

      const useInsertable = supportsEncodedAudioE2EE();
      const pc = createPeerConnection(peer.userId, callId);
      for (const track of stream.getAudioTracks()) {
        const sender = pc.addTrack(track, stream);
        attachSenderE2EE(sender, () => callAesKeyRef.current);
      }

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendCallSignal({
        type: 'offer',
        targetUserId: peer.userId,
        callId,
        sdp: pc.localDescription,
        e2eePubKey: keyPair?.publicJwk || null,
        e2eeInsertable: useInsertable,
      });
    } catch (err) {
      cleanupCall();
      const isDenied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError' || /denied|permission/i.test(err?.message || '');
      setCallError(
        isDenied
          ? 'Microphone permission denied. Allow Microphone in Phone Settings → Apps → Chrome / Convo → Permissions (or browser site settings).'
          : err?.message || 'Unable to start voice call'
      );
    }
  };

  const acceptVoiceCall = async () => {
    const curr = callStateRef.current;
    if (!curr || curr.status !== 'ringing') return;
    setCallError('');
    setCallState((prev) => (prev ? { ...prev, status: 'connecting' } : prev));

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      localStreamRef.current = stream;

      const useInsertable = supportsEncodedAudioE2EE() && Boolean(curr.peerInsertable);
      const keyPair = await generateCallE2eeKeyPair().catch(() => null);
      callKeyPairRef.current = keyPair;
      if (useInsertable && keyPair?.privateKey && curr.peerPubKey) {
        callAesKeyRef.current = await deriveCallAesKey(keyPair.privateKey, curr.peerPubKey).catch(() => null);
      } else {
        callAesKeyRef.current = null;
      }

      const pc = createPeerConnection(curr.peerId, curr.callId);
      for (const track of stream.getAudioTracks()) {
        const sender = pc.addTrack(track, stream);
        if (useInsertable) {
          attachSenderE2EE(sender, () => callAesKeyRef.current);
        }
      }

      await pc.setRemoteDescription(new RTCSessionDescription(curr.offerSdp));
      for (const cand of pendingIceRef.current) {
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      pendingIceRef.current = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await sendCallSignal({
        type: 'answer',
        targetUserId: curr.peerId,
        callId: curr.callId,
        sdp: pc.localDescription,
        e2eePubKey: keyPair?.publicJwk || null,
        e2eeInsertable: useInsertable,
      });
    } catch (err) {
      await sendCallSignal({
        type: 'reject',
        targetUserId: curr.peerId,
        callId: curr.callId,
      }).catch(() => {});
      cleanupCall();
      const isDenied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError' || /denied|permission/i.test(err?.message || '');
      setCallError(
        isDenied
          ? 'Microphone permission denied. Allow Microphone in Phone Settings → Apps → Chrome / Convo → Permissions (or browser site settings).'
          : err?.message || 'Unable to accept call'
      );
    }
  };

  const hangupVoiceCall = async () => {
    const curr = callStateRef.current;
    if (curr) {
      await sendCallSignal({
        type: curr.status === 'ringing' ? 'reject' : 'hangup',
        targetUserId: curr.peerId,
        callId: curr.callId,
      }).catch(() => {});
    }
    cleanupCall();
  };

  const toggleCallMute = () => {
    const nextMuted = !callMuted;
    setCallMuted(nextMuted);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
    }
  };

  const handleCallSignalRef = useRef(null);
  handleCallSignalRef.current = async (payload) => {
    const { id: signalId, callId, type, fromUserId, fromDisplayName, sdp, candidate, e2eePubKey, e2eeInsertable } = payload || {};
    if (!callId || !type || !fromUserId) return;
    if (signalId) {
      if (processedCallSignalsRef.current.has(signalId)) return;
      processedCallSignalsRef.current.add(signalId);
      if (processedCallSignalsRef.current.size > 200) {
        const first = processedCallSignalsRef.current.values().next().value;
        processedCallSignalsRef.current.delete(first);
      }
    }

    if (type === 'offer') {
      if (callStateRef.current) {
        if (callStateRef.current.callId !== callId) {
          sendCallSignal({ type: 'busy', targetUserId: fromUserId, callId }).catch(() => {});
        }
        return;
      }
      const nextState = {
        callId,
        peerId: fromUserId,
        peerName: fromDisplayName || fromUserId,
        status: 'ringing',
        offerSdp: sdp,
        peerPubKey: e2eePubKey || null,
        peerInsertable: Boolean(e2eeInsertable),
      };
      callStateRef.current = nextState;
      setCallState(nextState);
      return;
    }

    const curr = callStateRef.current;
    if (!curr || curr.callId !== callId) return;

    if (type === 'answer') {
      try {
        if (e2eeInsertable && supportsEncodedAudioE2EE() && callKeyPairRef.current?.privateKey && e2eePubKey) {
          callAesKeyRef.current = await deriveCallAesKey(callKeyPairRef.current.privateKey, e2eePubKey).catch(() => null);
        } else {
          callAesKeyRef.current = null;
        }
        if (pcRef.current && sdp) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));
          for (const cand of pendingIceRef.current) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
          pendingIceRef.current = [];
        }
        setCallState((prev) => (prev && prev.callId === callId ? { ...prev, status: 'connecting' } : prev));
      } catch {
        cleanupCall();
      }
      return;
    }

    if (type === 'ice' && candidate) {
      if (pcRef.current?.remoteDescription) {
        await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      } else {
        pendingIceRef.current.push(candidate);
      }
      return;
    }

    if (type === 'hangup' || type === 'reject' || type === 'busy') {
      cleanupCall();
    }
  };

  const handleSelectTarget = (type, id) => {
    const nextTarget = { type, id };
    if (typeof window !== 'undefined' && window.innerWidth <= 767) {
      if (mobileViewRef.current !== 'chat') {
        window.history.pushState({ senditView: 'chat' }, '');
      }
      mobileViewRef.current = 'chat';
      setMobileView('chat');
    }
    activeTargetRef.current = nextTarget;
    setActiveTarget(nextTarget);
  };

  const handleMobileBack = () => {
    if (typeof window !== 'undefined' && window.history.state?.senditView === 'chat') {
      window.history.back();
    } else {
      mobileViewRef.current = 'list';
      setMobileView('list');
      if (typeof window !== 'undefined' && window.innerWidth <= 767) {
        activeTargetRef.current = null;
        setActiveTarget(null);
      }
    }
  };

  const handleCreateGroup = async (e) => {
    e.preventDefault();
    setGroupError('');
    setCreatingGroup(true);
    try {
      const { group } = await api('/api/chat/groups', {
        method: 'POST',
        body: JSON.stringify({ name: newGroupName.trim(), memberIds: selectedMembers }),
      });
      setCreateGroupOpen(false);
      setNewGroupName('');
      setSelectedMembers([]);
      await loadBootstrap();
      setActiveTarget({ type: 'group', id: group.id });
      setMobileView('chat');
    } catch (err) {
      setGroupError(err.message);
    } finally {
      setCreatingGroup(false);
    }
  };

  const openGroupInfo = useCallback(async (groupId) => {
    setGroupInfoOpen(true);
    setGroupInfoLoading(true);
    setGroupInfoError('');
    setAddMemberIds([]);
    try {
      const data = await api(`/api/chat/groups/${encodeURIComponent(groupId)}`);
      setGroupInfo(data);
      setRenameValue(data.group.name);
    } catch (err) {
      setGroupInfoError(err.message);
    } finally {
      setGroupInfoLoading(false);
    }
  }, []);

  const handleRenameGroup = async (e) => {
    e.preventDefault();
    if (!groupInfo?.group?.id || !renameValue.trim()) return;
    setGroupInfoError('');
    try {
      await api(`/api/chat/groups/${encodeURIComponent(groupInfo.group.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: renameValue.trim() }),
      });
      await Promise.all([openGroupInfo(groupInfo.group.id), loadBootstrap()]);
    } catch (err) {
      setGroupInfoError(err.message);
    }
  };

  const handleAddGroupMembers = async () => {
    if (!groupInfo?.group?.id || addMemberIds.length === 0) return;
    setGroupInfoError('');
    try {
      await api(`/api/chat/groups/${encodeURIComponent(groupInfo.group.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ addMemberIds }),
      });
      setAddMemberIds([]);
      await openGroupInfo(groupInfo.group.id);
    } catch (err) {
      setGroupInfoError(err.message);
    }
  };

  const handleRemoveOrLeaveGroup = async (targetUserId, isSelf) => {
    if (!groupInfo?.group?.id) return;
    const msg = isSelf
      ? `Leave "${groupInfo.group.name}"?`
      : `Remove ${targetUserId} from "${groupInfo.group.name}"?`;
    if (!confirm(msg)) return;
    setGroupInfoError('');
    try {
      await api(
        `/api/chat/groups/${encodeURIComponent(groupInfo.group.id)}?userId=${encodeURIComponent(targetUserId)}`,
        { method: 'DELETE' }
      );
      if (isSelf) {
        setGroupInfoOpen(false);
        setGroupInfo(null);
        setActiveTarget(null);
        await loadBootstrap();
      } else {
        await Promise.all([openGroupInfo(groupInfo.group.id), loadBootstrap()]);
      }
    } catch (err) {
      setGroupInfoError(err.message);
    }
  };

  const handleDeleteGroup = async () => {
    if (!groupInfo?.group?.id) return;
    if (!confirm(`Delete "${groupInfo.group.name}"? This will permanently delete the group and remove all members.`)) {
      return;
    }
    setGroupInfoError('');
    try {
      await api(
        `/api/chat/groups/${encodeURIComponent(groupInfo.group.id)}?deleteGroup=true`,
        { method: 'DELETE' }
      );
      setGroupInfoOpen(false);
      setGroupInfo(null);
      activeTargetRef.current = null;
      setActiveTarget(null);
      if (typeof window !== 'undefined' && window.innerWidth <= 767) {
        mobileViewRef.current = 'list';
        setMobileView('list');
      }
      await loadBootstrap();
    } catch (err) {
      setGroupInfoError(err.message);
    }
  };

  const handleInviteResponse = async (groupId, action) => {
    try {
      await api(`/api/chat/groups/${encodeURIComponent(groupId)}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await loadBootstrap();
      if (action === 'accept') {
        setActiveTarget({ type: 'group', id: groupId });
        setMobileView('chat');
      }
    } catch {
      // Next poll refreshes state
    }
  };

  useEffect(() => {
    if (!emojiOpen && !plusMenuOpen) return;
    const onDocClick = (e) => {
      if (composerRef.current && !composerRef.current.contains(e.target)) {
        setEmojiOpen(false);
        setPlusMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
  return () => document.removeEventListener('mousedown', onDocClick);
  }, [emojiOpen, plusMenuOpen]);

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!draft) {
      el.style.height = '42px';
      el.style.overflowY = 'hidden';
      return;
    }
    el.style.height = '42px';
    const nextHeight = Math.min(el.scrollHeight, 120);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 120 ? 'auto' : 'hidden';
  }, [draft]);

  useEffect(() => {
    resizeTextarea();
  }, [draft, resizeTextarea]);

  const sendTypingSignal = useCallback(
    (target, isTyping) => {
      if (!target) return;
      if (realtimeInfo.enabled && convChannelRef.current && user?.userId) {
        convChannelRef.current
          .send({
            type: 'broadcast',
            event: 'typing',
            payload: {
              userId: user.userId,
              displayName: user.displayName,
              isTyping,
            },
          })
          .catch(() => {});
        return;
      }
      const payload =
        target.type === 'group'
          ? { groupId: target.id, isTyping }
          : { recipientId: target.id, isTyping };
      api('/api/chat/typing', {
        method: 'POST',
        body: JSON.stringify(payload),
      }).catch(() => {});
    },
    [realtimeInfo.enabled, user?.userId, user?.displayName]
  );

  const notifyTyping = useCallback(() => {
    const target = activeTargetRef.current;
    if (!target) return;
    const now = Date.now();
    if (now - lastTypingSentRef.current >= 1200) {
      lastTypingSentRef.current = now;
      sendTypingSignal(target, true);
    }
    clearTimeout(typingStopTimerRef.current);
    typingStopTimerRef.current = setTimeout(() => {
      sendTypingSignal(target, false);
      lastTypingSentRef.current = 0;
    }, 2500);
  }, [sendTypingSignal]);

  const clearPendingFile = useCallback(() => {
    if (uploadXhrRef.current) {
      uploadXhrRef.current.abort();
      uploadXhrRef.current = null;
    }
    setPendingFile((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }, []);

  const uploadAttachment = useCallback((file, target) => {
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      formData.append('file', file);
      if (target.type === 'group') {
        formData.append('groupId', target.id);
      } else {
        formData.append('recipientId', target.id);
      }

      const xhr = new XMLHttpRequest();
      uploadXhrRef.current = xhr;
      xhr.open('POST', '/api/chat/attachments');

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          const pct = Math.round((evt.loaded / evt.total) * 100);
          setPendingFile((prev) => (prev ? { ...prev, progress: pct, status: 'uploading' } : prev));
        }
      };

      xhr.onload = () => {
        uploadXhrRef.current = null;
        let data = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          data = {};
        }
        if (xhr.status >= 200 && xhr.status < 300 && data.attachment) {
          resolve(data.attachment);
        } else {
          reject(new Error(data.error || `Upload failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => {
        uploadXhrRef.current = null;
        reject(new Error('Network error during upload'));
      };

      xhr.onabort = () => {
        uploadXhrRef.current = null;
        reject(new Error('Upload cancelled'));
      };

      xhr.send(formData);
    });
  }, []);

  const sendContent = async (text, attachmentMeta = null, retryTempId = null) => {
    const content = (text || '').trim();
    if ((!content && !attachmentMeta) || !activeTarget || !user || isSendingRef.current) return false;
    isSendingRef.current = true;
    setIsSending(true);
    clearTimeout(typingStopTimerRef.current);
    lastTypingSentRef.current = 0;
    sendTypingSignal(activeTarget, false);

    const targetSnapshot = activeTarget;
    const replySnapshot = replyingTo;
    const tempId = retryTempId || `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const optimisticMsg = {
      id: tempId,
      senderId: user.userId,
      senderName: user.displayName,
      groupId: targetSnapshot.type === 'group' ? targetSnapshot.id : null,
      recipientId: targetSnapshot.type === 'dm' ? targetSnapshot.id : null,
      content,
      attachment: attachmentMeta,
      replyTo: replySnapshot
        ? {
            id: replySnapshot.id,
            senderId: replySnapshot.senderId,
            senderName: replySnapshot.senderName,
            content: replySnapshot.content || '',
            attachmentName: replySnapshot.attachment?.name || null,
            attachmentType: replySnapshot.attachment?.mimeType || null,
          }
        : null,
      status: 'sending',
      createdAt: new Date().toISOString(),
    };

    setEmojiOpen(false);
    setAttachError('');
    if (!retryTempId) {
      setReplyingTo(null);
    }
    if (retryTempId) {
      setMessages((prev) => prev.map((m) => (m.id === retryTempId ? { ...m, status: 'sending' } : m)));
    } else {
      setMessages((prev) => [...prev, optimisticMsg]);
      scrollToBottom();
    }

    try {
      const payload =
        targetSnapshot.type === 'group'
          ? {
              groupId: targetSnapshot.id,
              content,
              attachmentId: attachmentMeta?.id || undefined,
              replyToId: replySnapshot?.id || undefined,
            }
          : {
              recipientId: targetSnapshot.id,
              content,
              attachmentId: attachmentMeta?.id || undefined,
              replyToId: replySnapshot?.id || undefined,
            };
      const { message } = await api('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (lastSyncedIdRef.current === 0 || message.id === lastSyncedIdRef.current + 1) {
        lastSyncedIdRef.current = message.id;
      }
      setMessages((prev) => mergeAndSortMessages(prev, [message], tempId));
      if (!realtimeInfo.enabled) {
        loadBootstrap().catch(() => {});
      }
      return true;
    } catch (err) {
      if (err.status === 401) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setUser(null);
        setLoginError('Session expired. Please sign in again.');
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m))
        );
      }
      return false;
    } finally {
      isSendingRef.current = false;
      setIsSending(false);
    }
  };

  const handleSend = async (e) => {
    e?.preventDefault();
    if (isSendingRef.current) return;
    const content = draft.trim();
    if ((!content && !pendingFile) || !activeTarget) return;

    if (pendingFile) {
      setPendingFile((prev) => (prev ? { ...prev, status: 'uploading', progress: 0, error: '' } : prev));
      try {
        const uploaded = await uploadAttachment(pendingFile.file, activeTarget);
        clearPendingFile();
        setDraft('');
        await sendContent(content, {
          id: uploaded.id,
          name: uploaded.name,
          mimeType: uploaded.mimeType,
          dataUrl: uploaded.url,
        });
      } catch (err) {
        if (err.message === 'Upload cancelled') {
          setPendingFile((prev) => (prev ? { ...prev, status: 'ready', progress: 0 } : prev));
        } else {
          setPendingFile((prev) =>
            prev ? { ...prev, status: 'failed', error: err.message } : prev
          );
        }
      }
      return;
    }

    setDraft('');
    await sendContent(content);
  };

  const handleFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeTarget) return;

    const validationError = validateAttachmentFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (validationError) {
      setAttachError(validationError);
      return;
    }

    setAttachError('');
    clearPendingFile();
    const previewUrl = file.type?.startsWith('image/') ? URL.createObjectURL(file) : null;
    setPendingFile({
      file,
      previewUrl,
      progress: 0,
      status: 'ready',
      error: '',
    });
  };

  const sendContentRef = useRef(null);
  sendContentRef.current = sendContent;

  const handleRetryMessage = useCallback((msg) => {
    sendContentRef.current?.(msg.content, msg.attachment, msg.id);
  }, []);

  // Debounced in-chat message search
  useEffect(() => {
    if (!chatSearchOpen || !activeTarget) {
      setChatSearchResults([]);
      setChatSearching(false);
      return;
    }
    const q = chatSearchQuery.trim();
    if (!q) {
      setChatSearchResults([]);
      setChatSearching(false);
      return;
    }
    let cancelled = false;
    setChatSearching(true);
    const timer = setTimeout(async () => {
      try {
        const baseQuery =
          activeTarget.type === 'group'
            ? `groupId=${encodeURIComponent(activeTarget.id)}`
            : `dmWith=${encodeURIComponent(activeTarget.id)}`;
        const data = await api(`/api/chat/messages?${baseQuery}&q=${encodeURIComponent(q)}`);
        if (!cancelled) {
          setChatSearchResults(data.messages || []);
        }
      } catch {
        if (!cancelled) setChatSearchResults([]);
      } finally {
        if (!cancelled) setChatSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [chatSearchOpen, chatSearchQuery, activeTarget]);

  const handleDeleteFailedMessage = useCallback((tempId) => {
    setMessages((prev) => prev.filter((m) => m.id !== tempId));
  }, []);

  const handleReplyMessage = useCallback((msg) => {
    setReplyingTo(msg);
    textareaRef.current?.focus();
  }, []);

  const handleJumpToMessage = useCallback((targetId) => {
    const container = messagesContainerRef.current;
    if (!container || !targetId) return;
    const targetEl = container.querySelector(`[data-msg-id="${targetId}"]`);
    if (!targetEl) return;
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(targetId);
    clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => setHighlightedMsgId(null), 1500);
  }, []);

  const handleEditMessage = useCallback(async (messageId, newContent) => {
    try {
      const data = await api(`/api/chat/messages/${encodeURIComponent(messageId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: newContent }),
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, content: data.content, editedAt: data.editedAt }
            : m
        )
      );
    } catch {
      // Ignore transient error; next sync restores server state
    }
  }, []);

  const handleToggleReaction = useCallback(
    async (messageId, emoji) => {
      if (!user?.userId || !messageId || !emoji) return;
      try {
        const data = await api(`/api/chat/messages/${encodeURIComponent(messageId)}/reactions`, {
          method: 'POST',
          body: JSON.stringify({ emoji }),
        });
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, reactions: data.reactions || [] } : m
          )
        );
      } catch {
        // Ignore transient error
      }
    },
    [user?.userId]
  );

  const handleDeleteMessage = useCallback(async (messageId) => {
    if (typeof window !== 'undefined' && !window.confirm('Delete this message?')) return;
    try {
      const data = await api(`/api/chat/messages/${encodeURIComponent(messageId)}`, {
        method: 'DELETE',
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, content: '', attachment: null, deletedAt: data.deletedAt }
            : m
        )
      );
    } catch {
      // Ignore transient error
    }
  }, []);

  // Close menus on outside click & close Lightbox / menus on Escape
  useEffect(() => {
    const onDocClick = (e) => {
      if (userMenuOpen && userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setUserMenuOpen(false);
      }
      if (headerMenuOpen && headerMenuRef.current && !headerMenuRef.current.contains(e.target)) {
        setHeaderMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setLightboxImage(null);
        setUserMenuOpen(false);
        setHeaderMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [userMenuOpen, headerMenuOpen]);

  const handleMessagesScroll = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distFromBottom < 100;
    isNearBottomRef.current = nearBottom;
    setShowScrollDown(distFromBottom >= 240);
    if (nearBottom && newMsgCount > 0) {
      setNewMsgCount(0);
    }
    if (el.scrollTop < 60 && hasMoreMessages && !loadingOlder && activeTargetRef.current) {
      loadMessages(activeTargetRef.current, 'older').catch(() => {});
    }
  }, [hasMoreMessages, loadingOlder, loadMessages, newMsgCount]);

  if (checkingAuth) {
  return (
      <section className="auth-screen">
        <div className="auth-card skeleton-card" aria-busy="true" aria-label="Loading Convo">
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
            <BrandLogo variant="stacked" markSize={44} />
          </div>
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-input" />
          <div className="skeleton skeleton-input" />
          <div className="skeleton skeleton-btn" />
        </div>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="auth-screen auth-screen-chat">
        <div className="auth-theme-corner">
          <ThemeToggle />
        </div>

        <div className="auth-single-stage">
          {loginStep === 'welcome' ? (
            <div className="auth-showcase auth-showcase-card auth-step-enter">
              <div className="auth-showcase-top">
                <BrandLogo variant="horizontal" markSize={34} wordmarkWidth={96} />
                <span className="auth-pill">Invite-only</span>
              </div>

              <div className="auth-headline-block">
                <h1 className="auth-headline">Private chats, zero noise.</h1>
                <p className="auth-lead">
                  Real-time 1-on-1 messages and invite-only groups with read receipts, reactions, and media sharing.
                </p>
              </div>

              <LoginMotionStage />

              <button
                type="button"
                className="btn btn-primary auth-get-started-btn"
                onClick={() => setLoginStep('credentials')}
              >
                <span>Get Started</span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14" />
                  <path d="m12 5 7 7-7 7" />
                </svg>
              </button>
            </div>
          ) : (
            <div className="auth-card auth-card-modern auth-step-enter">
              <div className="auth-showcase-top">
                <button
                  type="button"
                  className="auth-back-btn"
                  onClick={() => {
                    setLoginStep('welcome');
                    setLoginError('');
                    setPinStatus('idle');
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                  <span>Back</span>
                </button>
                <BrandLogo variant="horizontal" markSize={28} wordmarkWidth={80} />
              </div>

              <div className="auth-card-head">
                <h1 className="auth-headline" style={{ fontSize: 26 }}>Sign in to Convo</h1>
                <p className="auth-lead" style={{ fontSize: 13.5 }}>
                  Enter your User ID and 6-digit PIN to continue.
                </p>
              </div>

              {loginError ? <div className="alert alert-error">{loginError}</div> : null}

              <form className="auth-form auth-form-spaced" onSubmit={handleLogin} autoComplete="off">
                <div className="field">
                  <label htmlFor="login-userid" className="auth-field-label">User ID</label>
                  <input
                    id="login-userid"
                    className="auth-pill-input"
                    type="text"
                    autoComplete="username"
                    aria-label="User ID"
                    placeholder="USR1234"
                    autoCapitalize="characters"
                    spellCheck={false}
                    value={userIdInput}
                    onChange={(e) => {
                      setUserIdInput(e.target.value);
                      setLoginError('');
                      setPinStatus('idle');
                      lastLoginAttemptRef.current = '';
                    }}
                    required
                    autoFocus
                  />
                </div>

                <div className="field">
                  <label className="auth-field-label">6-Digit PIN</label>
                  <OtpInput
                    value={pinInput}
                    label=""
                    description=""
                    status={pinStatus}
                    disabled={submitting || pinStatus === 'success'}
                    onChange={(val) => {
                      setPinInput(val);
                      setLoginError('');
                      setPinStatus('idle');
                      lastLoginAttemptRef.current = '';
                    }}
                    invalid={Boolean(loginError) || pinStatus === 'error'}
                    shakeKey={shakeKey}
                  />
                </div>

                <button
                  type="submit"
                  className="btn btn-primary auth-get-started-btn"
                  disabled={submitting || !userIdInput.trim() || pinInput.length !== 6}
                >
                  {submitting ? 'Signing in...' : 'Sign In'}
                </button>
              </form>

              <div className="auth-footer">
                <span>Invite-only workspace</span>
                <span aria-hidden="true">·</span>
                <Link href="/admin">Administrator Console</Link>
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }

  const peers = users.filter((u) => u.userId !== user.userId);
  const activePeer =
    activeTarget?.type === 'dm' ? peers.find((u) => u.userId === activeTarget.id) : null;
  const activeGroup =
    activeTarget?.type === 'group' ? groups.find((g) => g.id === activeTarget.id) : null;

  const sidebarNeedle = sidebarQuery.trim().toLowerCase();
  const filteredGroups = sidebarNeedle
    ? groups.filter((g) => g.name.toLowerCase().includes(sidebarNeedle))
    : groups;
  const filteredPeers = sidebarNeedle
    ? peers.filter(
        (p) =>
          p.displayName.toLowerCase().includes(sidebarNeedle) ||
          p.userId.toLowerCase().includes(sidebarNeedle)
      )
    : peers;

  return (
    <section
      className="chat-layout"
      data-mobile-view={mobileView}
      style={vvStyle || undefined}
    >
      <aside className="sidebar">
        <div className="sidebar-header">
          <div className="brand" style={{ marginBottom: 0, flex: 1, minWidth: 0, justifyContent: 'flex-start' }}>
            <BrandLogo variant="horizontal" markSize={30} wordmarkWidth={86} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {notifStatus === 'default' ? (
              <button
                type="button"
                className="icon-circle-btn"
                onClick={requestNotifications}
                aria-label="Enable notifications"
                title="Enable notifications"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
              </button>
            ) : notifStatus === 'granted' ? (
              <button
                type="button"
                className="icon-circle-btn active"
                onClick={ensurePushSubscription}
                title="Notifications enabled (tap to sync)"
                aria-label="Notifications enabled"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
              </button>
            ) : notifStatus === 'denied' ? (
              <span
                className="icon-circle-btn"
                title="Notifications blocked in browser settings"
                aria-label="Notifications blocked"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5" />
                  <path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                  <line x1="2" y1="2" x2="22" y2="22" />
                </svg>
              </span>
            ) : null}
            <ThemeToggle />
          </div>
        </div>

        <div className="sidebar-scroll">
          <div className="sidebar-tabs" role="tablist" aria-label="Workspace sections">
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'chats'}
              className={`sidebar-tab-btn${sidebarTab === 'chats' ? ' active' : ''}`}
              onClick={() => setSidebarTab('chats')}
            >
              Chats
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'calls'}
              className={`sidebar-tab-btn${sidebarTab === 'calls' ? ' active' : ''}`}
              onClick={() => setSidebarTab('calls')}
            >
              Calls
            </button>
          </div>

          <div className="sidebar-search-wrap">
            <input
              type="search"
              className="sidebar-search-input"
              placeholder={sidebarTab === 'calls' ? 'Search call history...' : 'Search chats...'}
              value={sidebarQuery}
              onChange={(e) => setSidebarQuery(e.target.value)}
              aria-label={sidebarTab === 'calls' ? 'Search call history' : 'Search chats'}
            />
          </div>

          {sidebarTab === 'calls' ? (
            <div className="nav-list">
              {callHistoryLoading && callHistory.length === 0 ? (
                <div className="nav-empty-state">Loading call history...</div>
              ) : (() => {
                const filteredCalls = sidebarNeedle
                  ? callHistory.filter(
                      (c) =>
                        String(c.peerName || '').toLowerCase().includes(sidebarNeedle) ||
                        String(c.peerId || '').toLowerCase().includes(sidebarNeedle)
                    )
                  : callHistory;
                if (filteredCalls.length === 0) {
                  return (
                    <div className="nav-empty-state">
                      {sidebarNeedle ? 'No matching calls' : 'No calls yet'}
                    </div>
                  );
                }
                return filteredCalls.map((c) => {
                  const peerObj = peers.find((p) => p.userId.toLowerCase() === String(c.peerId || '').toLowerCase());
                  const isMissedOrDeclined = c.status === 'missed' || c.status === 'declined';
                  const statusText =
                    c.status === 'missed'
                      ? c.direction === 'incoming'
                        ? 'Missed'
                        : 'No answer'
                      : c.status === 'declined'
                      ? 'Declined'
                      : c.status === 'ended' && c.durationSeconds > 0
                      ? `${c.direction === 'outgoing' ? 'Outgoing' : 'Incoming'} · ${formatCallDuration(c.durationSeconds)}`
                      : c.direction === 'outgoing'
                      ? 'Outgoing'
                      : 'Incoming';
                  const time = formatSidebarTime(c.startedAt);
                  return (
                    <div key={c.id} className="call-history-row">
                      <button
                        type="button"
                        className="call-history-main"
                        onClick={() => handleSelectTarget('dm', c.peerId)}
                      >
                        <span className="nav-avatar-wrap">
                          <Avatar
                            name={c.peerName}
                            colorId={c.peerId}
                            className="nav-avatar"
                          />
                          <span
                            className={`avatar-online-dot${peerObj?.online ? ' online' : ''}`}
                            aria-label={peerObj?.online ? 'Online' : 'Offline'}
                          />
                        </span>
                        <div className="nav-item-body">
                          <div className="nav-item-top">
                            <span className="nav-item-label">{c.peerName}</span>
                            {time ? <span className="nav-item-time">{time}</span> : null}
                          </div>
                          <div className="nav-item-bottom">
                            <span className={`nav-item-preview${isMissedOrDeclined ? ' call-missed' : ''}`}>
                              {c.direction === 'outgoing' ? '↗ ' : '↙ '}
                              {statusText}
                            </span>
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        className="icon-circle-btn call-history-btn"
                        disabled={Boolean(callState)}
                        onClick={() => startVoiceCall({ userId: c.peerId, displayName: c.peerName })}
                        aria-label={`Call ${c.peerName}`}
                        title={`Call ${c.peerName}`}
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                        </svg>
                      </button>
                    </div>
                  );
                });
              })()}
            </div>
          ) : (
            <>

          <button
            type="button"
            className="create-group-btn"
            onClick={() => {
              setGroupError('');
              setCreateGroupOpen(true);
            }}
          >
            + New group
          </button>

          <div className="nav-section-title">Groups</div>
          <div className="nav-list" style={{ marginBottom: 14 }}>
            {groupInvites.map((inv) => (
              <div key={inv.groupId} className="invite-card">
                <div>
                  <div className="invite-title">{inv.groupName}</div>
                  <div className="invite-sub">Invite from {inv.invitedByName}</div>
                </div>
                <div className="invite-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => handleInviteResponse(inv.groupId, 'accept')}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => handleInviteResponse(inv.groupId, 'reject')}
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}

            {filteredGroups.length === 0 && groupInvites.length === 0 ? (
              <div className="nav-empty-state">
                {sidebarNeedle ? 'No chats found' : 'No groups joined yet'}
              </div>
            ) : (
              filteredGroups.map((grp) => {
                const preview = formatPreviewText(grp.lastMessage, user.userId, true);
                const time = formatSidebarTime(grp.lastMessage?.createdAt);
                const count = unreadMap[`group:${grp.id}`] || 0;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    className={`nav-item${
                      activeTarget?.type === 'group' && activeTarget.id === grp.id ? ' active' : ''
                    }${count > 0 ? ' unread' : ''}`}
                    onClick={() => handleSelectTarget('group', grp.id)}
                  >
                    <span className="nav-avatar-wrap">
                      <Avatar name={grp.name} colorId={grp.id} className="nav-avatar" />
                    </span>
                    <div className="nav-item-body">
                      <div className="nav-item-top">
                        <span className="nav-item-label">{grp.name}</span>
                        {time ? <span className="nav-item-time">{time}</span> : null}
                      </div>
                      <div className="nav-item-bottom">
                        <span className="nav-item-preview">{preview || 'No messages yet'}</span>
                        {count > 0 ? (
                          <span className="unread-badge">{count > 99 ? '99+' : count}</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="nav-section-title">Chats</div>
          <div className="nav-list">
            {filteredPeers.length === 0 ? (
              <div className="nav-empty-state">
                {sidebarNeedle ? 'No chats found' : 'No other users added yet'}
              </div>
            ) : (
              filteredPeers.map((peer) => {
                const preview = formatPreviewText(peer.lastMessage);
                const time = formatSidebarTime(peer.lastMessage?.createdAt);
                const count = unreadMap[`dm:${peer.userId}`] || 0;
                return (
                  <button
                    key={peer.userId}
                    type="button"
                    className={`nav-item${
                      activeTarget?.type === 'dm' && activeTarget.id === peer.userId ? ' active' : ''
                    }${count > 0 ? ' unread' : ''}`}
                    onClick={() => handleSelectTarget('dm', peer.userId)}
                  >
                    <span className="nav-avatar-wrap">
                      <Avatar
                        name={peer.displayName}
                        src={peer.avatarUrl}
                        colorId={peer.userId}
                        className="nav-avatar"
                      />
                      <span
                        className={`avatar-online-dot${peer.online ? ' online' : ''}`}
                        aria-label={peer.online ? 'Online' : 'Offline'}
                      />
                    </span>
                    <div className="nav-item-body">
                      <div className="nav-item-top">
                        <span className="nav-item-label">{peer.displayName}</span>
                        {time ? <span className="nav-item-time">{time}</span> : null}
                      </div>
                      <div className="nav-item-bottom">
                        <span className="nav-item-preview">{preview || 'No messages yet'}</span>
                        {count > 0 ? (
                          <span className="unread-badge">{count > 99 ? '99+' : count}</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
            </>
          )}
        </div>

        <div className="sidebar-footer">
          <Avatar
            name={user.displayName}
            variant="accent"
            className="header-avatar"
          />
          <div className="me-info">
            <div className="me-name">{user.displayName}</div>
            <div className="me-id-row">
              <span className="me-id">{user.userId}</span>
              <button
                type="button"
                className="me-copy-btn"
                onClick={() => {
                  navigator.clipboard?.writeText(user.userId).catch(() => {});
                  setCopiedMyId(true);
                  setTimeout(() => setCopiedMyId(false), 1500);
                }}
                aria-label="Copy User ID"
                title={copiedMyId ? 'Copied!' : 'Copy User ID'}
              >
                {copiedMyId ? '✓' : (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                )}
              </button>
            </div>
          </div>
          <div className="menu-anchor" ref={userMenuRef}>
            <button
              type="button"
              className="icon-circle-btn"
              onClick={() => setUserMenuOpen((v) => !v)}
              aria-label="Account menu"
              aria-expanded={userMenuOpen}
              title="Account options"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            </button>
            {userMenuOpen ? (
              <div className="popover-menu popover-up" role="menu">
                <button
                  type="button"
                  className="popover-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    requestMicrophoneAccess();
                  }}
                >
                  Enable microphone
                </button>
                {installPrompt ? (
                  <button
                    type="button"
                    className="popover-menu-item"
                    role="menuitem"
                    style={{ display: 'flex', alignItems: 'center', gap: 10 }}
                    onClick={async () => {
                      setUserMenuOpen(false);
                      try {
                        await installPrompt.prompt();
                        await installPrompt.userChoice;
                      } finally {
                        setInstallPrompt(null);
                      }
                    }}
                  >
                    <BrandLogo variant="mark" markSize={24} />
                    <span>Install Convo</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="popover-menu-item danger"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    handleLogout();
                  }}
                >
                  Logout
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </aside>

      <main className="chat-main">
        <header className="chat-header">
          <div className="chat-header-left">
            <button
              type="button"
              className="btn btn-secondary btn-sm mobile-menu-btn"
              onClick={handleMobileBack}
              aria-label="Back to chats"
              title="Back"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            {activeGroup || activePeer ? (
              <button
                type="button"
                className={`chat-header-target${activeGroup && activeGroup.myStatus !== 'removed' ? ' clickable' : ''}`}
                onClick={() => {
                  if (activeGroup && activeGroup.myStatus !== 'removed') openGroupInfo(activeGroup.id);
                }}
                title={activeGroup && activeGroup.myStatus !== 'removed' ? 'Open group info' : undefined}
              >
                <span className="nav-avatar-wrap">
                  <Avatar
                    name={activeGroup ? activeGroup.name : activePeer.displayName}
                    src={activeGroup ? null : activePeer.avatarUrl}
                    colorId={activeGroup ? activeGroup.id : activePeer.userId}
                    className="header-avatar"
                  />
                  {!activeGroup && activePeer ? (
                    <span
                      className={`avatar-online-dot${activePeer.online ? ' online' : ''}`}
                      aria-label={activePeer.online ? 'Online' : 'Offline'}
                    />
                  ) : null}
                </span>
                <div>
                  <div className="chat-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {activeGroup ? activeGroup.name : activePeer.displayName}
                    </span>
                    {activeGroup && activeGroup.myStatus !== 'removed' ? (
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 16v-4" />
                        <path d="M12 8h.01" />
                      </svg>
                    ) : null}
                  </div>
                  <div className="chat-subtitle">
                    {activeGroup ? (
                      activeGroup.myStatus === 'removed' ? (
                        <span>Removed from group</span>
                      ) : (
                        <>
                          <span className="subtitle-dot online" aria-hidden="true" />
                          <span>
                            {activeGroup.memberCount}{' '}
                            {activeGroup.memberCount === 1 ? 'member' : 'members'}
                            {activeGroup.pendingCount > 0
                              ? ` · ${activeGroup.pendingCount} pending`
                              : ''}
                          </span>
                        </>
                      )
                    ) : (
                      <span>{formatLastSeen(activePeer.lastSeenAt, activePeer.online)}</span>
                    )}
                  </div>
                </div>
              </button>
            ) : (
              <div>
                <div className="chat-title">No chats yet</div>
                <div className="chat-subtitle">Create a group or select a user</div>
              </div>
            )}
          </div>

          <div className="chat-header-actions">
            {activePeer ? (
              <button
                type="button"
                className="icon-circle-btn"
                disabled={Boolean(callState)}
                onClick={() => startVoiceCall(activePeer)}
                aria-label="Start encrypted voice call"
                title="Voice call"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
              </button>
            ) : null}
            {activeTarget ? (
              <button
                type="button"
                className="icon-circle-btn"
                onClick={() => {
                  setChatSearchOpen((v) => !v);
                  setChatSearchQuery('');
                  setChatSearchResults([]);
                }}
                aria-label="Search messages in this chat"
                title="Search messages"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
              </button>
            ) : null}
          </div>
        </header>

        <div className="chat-card">
          {announcement && activeTarget?.type === 'dm' ? (
            <div className="announcement-banner" role="status" aria-label="Admin announcement">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
                <path d="m3 11 18-5v12L3 14v-3z" />
                <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
              </svg>
              <span className="announcement-banner-text">{announcement.message}</span>
            </div>
          ) : null}
          {chatSearchOpen && activeTarget ? (
            <div className="chat-search-panel">
              <div className="chat-search-bar">
                <input
                  type="search"
                  className="chat-search-input"
                  placeholder="Search messages in this chat..."
                  value={chatSearchQuery}
                  onChange={(e) => setChatSearchQuery(e.target.value)}
                  autoFocus
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setChatSearchOpen(false);
                    setChatSearchQuery('');
                    setChatSearchResults([]);
                  }}
                >
                  Close
                </button>
              </div>
              {chatSearchQuery.trim() ? (
                <div className="chat-search-results">
                  {chatSearching ? (
                    <div className="chat-search-empty">Searching...</div>
                  ) : chatSearchResults.length === 0 ? (
                    <div className="chat-search-empty">No matching messages</div>
                  ) : (
                    chatSearchResults.map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        className="chat-search-result-row"
                        onClick={() => {
                          setChatSearchOpen(false);
                          handleJumpToMessage(res.id);
                        }}
                      >
                        <span className="chat-search-result-meta">
                          <span>{res.senderName}</span>
                          <span>{formatSidebarTime(res.createdAt)}</span>
                        </span>
                        <span className="chat-search-result-text">
                          {res.content || res.attachment?.name || 'Attachment'}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
          {reconnecting ? (
            <div className="reconnecting-banner" role="status">
              Reconnecting...
            </div>
          ) : null}
          <div
            ref={messagesContainerRef}
            className="messages-container"
            onScroll={handleMessagesScroll}
          >
            {loadingOlder ? (
              <div className="loading-older-pill">Loading older messages...</div>
            ) : null}
            {!activeTarget ? (
              <div className="empty-state">No groups or users available to chat with yet.</div>
            ) : loadingMessages && messages.length === 0 ? (
              <div className="msg-skeleton-list" aria-busy="true" aria-label="Loading messages">
                <div className="skeleton skeleton-bubble" />
                <div className="skeleton skeleton-bubble own" />
                <div className="skeleton skeleton-bubble" />
              </div>
            ) : messages.length === 0 ? null : (
              messages.map((msg, idx) => {
                const prevMsg = idx > 0 ? messages[idx - 1] : null;
                const nextMsg = idx < messages.length - 1 ? messages[idx + 1] : null;
                const dateKey = getDateKey(msg.createdAt);
                const prevDateKey = prevMsg ? getDateKey(prevMsg.createdAt) : null;
                const nextDateKey = nextMsg ? getDateKey(nextMsg.createdAt) : null;
                const showDateSep = Boolean(dateKey && dateKey !== prevDateKey);
                const isGrouped =
                  !showDateSep &&
                  Boolean(prevMsg) &&
                  String(prevMsg.senderId || '').toLowerCase() ===
                    String(msg.senderId || '').toLowerCase() &&
                  Math.abs(
                    new Date(msg.createdAt).getTime() - new Date(prevMsg.createdAt).getTime()
                  ) <=
                    5 * 60 * 1000;
                const nextGrouped =
                  Boolean(nextMsg) &&
                  dateKey === nextDateKey &&
                  String(nextMsg.senderId || '').toLowerCase() ===
                    String(msg.senderId || '').toLowerCase() &&
                  Math.abs(
                    new Date(nextMsg.createdAt).getTime() - new Date(msg.createdAt).getTime()
                  ) <=
                    5 * 60 * 1000;
                const isLastInRun = !nextGrouped;
                const isOwn =
                  String(msg.senderId || '').toLowerCase() ===
                  String(user.userId || '').toLowerCase();
                let statusLabel = 'Sent';
                let readers = [];
                if (isOwn && typeof msg.id === 'number') {
                  if (activeTarget?.type === 'group') {
                    readers = (readReceipts.groupReads || [])
                      .filter((r) => r.lastReadId >= msg.id)
                      .map((r) => r.displayName);
                    statusLabel = readers.length > 0 ? `Read by ${readers.join(', ')}` : 'Sent';
                  } else if (readReceipts.peerLastReadId >= msg.id) {
                    statusLabel = 'Read';
                  }
                }
                return (
                  <Fragment key={msg.id}>
                    {showDateSep ? (
                      <div className="date-separator" role="separator">
                        <span>{formatDateSeparator(msg.createdAt)}</span>
                      </div>
                    ) : null}
                    <MessageRow
                      msg={msg}
                      isOwn={isOwn}
                      currentUserId={user.userId}
                      grouped={isGrouped}
                      showStatus={isLastInRun}
                      highlighted={highlightedMsgId === msg.id}
                      statusLabel={statusLabel}
                      readersList={readers}
                      onRetry={handleRetryMessage}
                      onDeleteFailed={handleDeleteFailedMessage}
                      onImageLoad={scrollToBottom}
                      onImageClick={setLightboxImage}
                      onReply={activeGroup?.myStatus === 'removed' ? undefined : handleReplyMessage}
                      onJumpToMessage={handleJumpToMessage}
                      onEdit={activeGroup?.myStatus === 'removed' ? undefined : handleEditMessage}
                      onDelete={activeGroup?.myStatus === 'removed' ? undefined : handleDeleteMessage}
                      onToggleReaction={activeGroup?.myStatus === 'removed' ? undefined : handleToggleReaction}
                    />
                  </Fragment>
                );
              })
            )}
          </div>
          {newMsgCount > 0 || showScrollDown ? (
            <button
              type="button"
              className="new-messages-pill"
              onClick={scrollToBottom}
              aria-label={newMsgCount > 0 ? `${newMsgCount} new messages` : 'Scroll to bottom'}
              title={newMsgCount > 0 ? `${newMsgCount} new messages` : 'Scroll to bottom'}
            >
              {newMsgCount > 0 ? `↓ ${newMsgCount}` : '↓'}
            </button>
          ) : null}

          <div className="typing-bar">
            {typingUsers.length > 0 ? (
              <div
                className="typing-indicator"
                aria-live="polite"
                aria-label={
                  typingUsers.length === 1
                    ? `${typingUsers[0].displayName} is typing`
                    : `${typingUsers.map((t) => t.displayName).join(', ')} are typing`
                }
              >
                <Avatar
                  name={typingUsers[0].displayName}
                  colorId={typingUsers[0].userId}
                  className="typing-avatar"
                />
                <div className="typing-dots-bubble" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            ) : null}
          </div>

          {activeGroup?.myStatus === 'removed' ? (
            <div
              style={{
                padding: '14px 16px',
                borderTop: '1px solid var(--border-subtle)',
                background: 'var(--bg-subtle, rgba(255,255,255,0.03))',
                textAlign: 'center',
                fontSize: 13.5,
                color: 'var(--text-muted)',
              }}
            >
              You have been removed from this group
              {activeGroup.removedAt
                ? ` on ${new Date(activeGroup.removedAt).toLocaleString([], {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}`
                : ''}
              . You can only view older messages.
            </div>
          ) : (
            <>
              {activeTarget && messages.length === 0 ? (
                <div className="quick-suggestions">
                  {SUGGESTIONS.map((text) => (
                    <button
                      key={text}
                      type="button"
                      className="suggestion-pill"
                      onClick={() => sendContent(text)}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              ) : null}

          {attachError ? (
            <div style={{ padding: '0 16px 6px', fontSize: 12.5, color: 'var(--danger-text)' }}>
              {attachError}
            </div>
          ) : null}

          {replyingTo ? (
            <div className="reply-preview-bar">
              <div className="reply-preview-info">
                <span className="reply-preview-title">Replying to {replyingTo.senderName}</span>
                <span className="reply-preview-text">
                  {replyingTo.content ||
                    (replyingTo.attachment?.mimeType?.startsWith('image/')
                      ? 'Photo'
                      : replyingTo.attachment?.name || 'File')}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setReplyingTo(null)}
                aria-label="Cancel reply"
              >
                ✕
              </button>
            </div>
          ) : null}

          {pendingFile ? (
            <div className="attach-preview-bar">
              {pendingFile.previewUrl ? (
                <img
                  src={pendingFile.previewUrl}
                  alt={pendingFile.file.name}
                  className="attach-preview-thumb"
                />
              ) : (
                <div className="header-avatar" style={{ borderRadius: 8 }}>
                  File
                </div>
              )}
              <div className="attach-preview-meta">
                <div className="attach-preview-name">{pendingFile.file.name}</div>
                <div className="attach-preview-sub">
                  {pendingFile.status === 'uploading'
                    ? `Uploading ${pendingFile.progress}%`
                    : pendingFile.status === 'failed'
                    ? pendingFile.error || 'Upload failed'
                    : formatFileSize(pendingFile.file.size)}
                </div>
                {pendingFile.status === 'uploading' ? (
                  <div className="upload-progress-track">
                    <div
                      className="upload-progress-fill"
                      style={{ width: `${pendingFile.progress}%` }}
                    />
                  </div>
                ) : null}
              </div>
              {pendingFile.status === 'uploading' ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => uploadXhrRef.current?.abort()}
                >
                  Cancel
                </button>
              ) : pendingFile.status === 'failed' ? (
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleSend}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={clearPendingFile}
                  >
                    Remove
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={clearPendingFile}
                >
                  Remove
                </button>
              )}
            </div>
          ) : null}

          <form ref={composerRef} className="composer" onSubmit={handleSend}>
            {emojiOpen && activeTarget ? (
              <div className="emoji-popover" role="dialog" aria-label="Emoji picker">
                {EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    className="emoji-item"
                    onClick={() => setDraft((prev) => `${prev}${em}`)}
                  >
                    {em}
                  </button>
                ))}
              </div>
            ) : null}

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={handleFileSelected}
            />
            <input
              ref={fileInputRef}
              type="file"
              hidden
              onChange={handleFileSelected}
            />

            <div className="plus-menu-wrap">
              {plusMenuOpen && activeTarget ? (
                <div className="plus-popover" role="menu" aria-label="Attachment and emoji options">
                  <button
                    type="button"
                    className="plus-popover-item"
                    aria-label="Emoji"
                    title="Emoji"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setEmojiOpen((v) => !v);
                    }}
                  >
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                      <line x1="9" y1="9" x2="9.01" y2="9" />
                      <line x1="15" y1="9" x2="15.01" y2="9" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="plus-popover-item"
                    aria-label="Send image"
                    title="Send image"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      imageInputRef.current?.click();
                    }}
                  >
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="18" height="18" rx="3" />
                      <circle cx="8.5" cy="8.5" r="1.5" />
                      <path d="m21 15-5-5L5 21" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="plus-popover-item"
                    aria-label="Send file"
                    title="Send file"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                    </svg>
                  </button>
                </div>
              ) : null}
              <button
                type="button"
                className="emoji-btn"
                disabled={!activeTarget}
                aria-label="Open emoji and attachment menu"
                onClick={() => {
                  setEmojiOpen(false);
                  setPlusMenuOpen((v) => !v);
                }}
              >
                +
              </button>
            </div>

            <button
              type="button"
              className="emoji-btn composer-inline-tools"
              disabled={!activeTarget}
              aria-label="Insert emoji"
              title="Emoji"
              onClick={() => setEmojiOpen((v) => !v)}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                <line x1="9" y1="9" x2="9.01" y2="9" />
                <line x1="15" y1="9" x2="15.01" y2="9" />
              </svg>
            </button>

            <button
              type="button"
              className="emoji-btn composer-inline-tools"
              disabled={!activeTarget}
              aria-label="Send image"
              title="Send image"
              onClick={() => imageInputRef.current?.click()}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="m21 15-5-5L5 21" />
              </svg>
            </button>

            <button
              type="button"
              className="emoji-btn composer-inline-tools"
              disabled={!activeTarget}
              aria-label="Send file"
              title="Send file"
              onClick={() => fileInputRef.current?.click()}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              maxLength={2000}
              disabled={!activeTarget}
              placeholder={
                activeGroup
                  ? `Message ${activeGroup.name}`
                  : activePeer
                  ? `Message ${activePeer.displayName}`
                  : 'Select a chat...'
              }
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (e.target.value.trim()) {
                  notifyTyping();
                } else {
                  clearTimeout(typingStopTimerRef.current);
                  lastTypingSentRef.current = 0;
                  sendTypingSignal(activeTargetRef.current, false);
                }
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                const isMobile =
                  typeof window !== 'undefined' &&
                  (window.innerWidth <= 768 || window.matchMedia?.('(pointer: coarse)')?.matches);
                if (e.key === 'Enter' && !e.shiftKey && !isMobile) {
                  e.preventDefault();
                  handleSend(e);
                }
              }}
            />
            <button
              type="submit"
              className="composer-send-btn"
              aria-label="Send message"
              title="Send message"
              disabled={
                !activeTarget ||
                isSending ||
                pendingFile?.status === 'uploading' ||
                (!draft.trim() && !pendingFile)
              }
            >
              {pendingFile?.status === 'uploading' ? (
                <span className="mono" style={{ fontSize: 11, fontWeight: 700 }}>
                  {pendingFile.progress}%
                </span>
              ) : (
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 19V5" />
                  <path d="m5 12 7-7 7 7" />
                </svg>
              )}
            </button>
          </form>
            </>
          )}
        </div>
      </main>

      <audio ref={remoteAudioRef} autoPlay playsInline muted={callSpeakerMuted} style={{ display: 'none' }} />

      {!callState && callError ? (
        <div className="voice-call-overlay" role="alert">
          <div className="voice-call-card" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="voice-call-error">{callError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCallError('')}>
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {callState ? (
        <div className="voice-call-overlay" role="dialog" aria-label="Voice call">
          <div className="voice-call-card">
            <div className="voice-call-info">
              <Avatar
                name={callState.peerName}
                colorId={callState.peerId}
                className="header-avatar"
              />
              <div style={{ minWidth: 0 }}>
                <div className="voice-call-name">{callState.peerName}</div>
                <div className="voice-call-meta">
                  <span className="voice-call-e2ee" title="End-to-end encrypted audio">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="11" width="18" height="11" rx="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                    <span>E2EE</span>
                  </span>
                  <span>·</span>
                  <span>
                    {callState.status === 'ringing'
                      ? 'Incoming voice call...'
                      : callState.status === 'calling'
                      ? 'Calling...'
                      : callState.status === 'connecting'
                      ? 'Connecting...'
                      : formatCallDuration(callElapsed)}
                  </span>
                </div>
              </div>
            </div>

            {callError ? <div className="voice-call-error">{callError}</div> : null}

            <div className="voice-call-actions">
              {callState.status === 'ringing' ? (
                <>
                  <button
                    type="button"
                    className="voice-call-btn accept"
                    onClick={acceptVoiceCall}
                    aria-label="Accept voice call"
                    title="Accept"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="voice-call-btn hangup"
                    onClick={hangupVoiceCall}
                    aria-label="Decline voice call"
                    title="Decline"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                      <line x1="22" y1="2" x2="2" y2="22" />
                    </svg>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={`voice-call-btn${callMuted ? ' active' : ''}`}
                    onClick={toggleCallMute}
                    aria-label={callMuted ? 'Unmute microphone' : 'Mute microphone'}
                    title={callMuted ? 'Unmute' : 'Mute'}
                  >
                    {callMuted ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="2" y1="2" x2="22" y2="22" />
                        <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" />
                        <path d="M5 10v2a7 7 0 0 0 12 5" />
                        <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
                        <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
                        <line x1="12" y1="19" x2="12" y2="22" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="9" y="2" width="6" height="11" rx="3" />
                        <path d="M5 10v2a7 7 0 0 0 14 0v-2" />
                        <line x1="12" y1="19" x2="12" y2="22" />
                      </svg>
                    )}
                  </button>
                  <button
                    type="button"
                    className={`voice-call-btn${callSpeakerMuted ? ' active' : ''}`}
                    onClick={() => setCallSpeakerMuted((v) => !v)}
                    aria-label={callSpeakerMuted ? 'Unmute speaker' : 'Mute speaker'}
                    title={callSpeakerMuted ? 'Speaker off' : 'Speaker on'}
                  >
                    {callSpeakerMuted ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <line x1="23" y1="9" x2="17" y2="15" />
                        <line x1="17" y1="9" x2="23" y2="15" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                        <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                      </svg>
                    )}
                  </button>
                  <button
                    type="button"
                    className="voice-call-btn hangup"
                    onClick={hangupVoiceCall}
                    aria-label="Hang up"
                    title="Hang up"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                      <line x1="22" y1="2" x2="2" y2="22" />
                    </svg>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {createGroupOpen ? (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCreateGroupOpen(false);
          }}
        >
          <form className="modal-card" onSubmit={handleCreateGroup}>
            <div className="modal-header">
              <h2>Create Group</h2>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setCreateGroupOpen(false)}
              >
                Close
              </button>
            </div>

            {groupError ? <div className="alert alert-error">{groupError}</div> : null}

            <div className="field">
              <label htmlFor="group-name-input">Group Name</label>
              <input
                id="group-name-input"
                className="input"
                type="text"
                placeholder="e.g. Weekend Plans"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                maxLength={50}
                required
                autoFocus
              />
            </div>

            <div className="field">
              <label>Invite Users</label>
              {peers.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  No other users available to invite yet.
                </div>
              ) : (
                <div className="member-checklist">
                  {peers.map((peer) => {
                    const checked = selectedMembers.includes(peer.userId);
  return (
                      <label key={peer.userId} className="member-check-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedMembers((prev) =>
                              checked ? prev.filter((id) => id !== peer.userId) : [...prev, peer.userId]
                            )
                          }
                        />
                        <span>{peer.displayName}</span>
                        <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-muted)' }}>
                          {peer.userId}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setCreateGroupOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={creatingGroup || peers.length === 0}
              >
                {creatingGroup ? 'Creating...' : 'Send Invites'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
      {groupInfoOpen ? (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGroupInfoOpen(false);
          }}
        >
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h2>Group Info</h2>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setGroupInfoOpen(false)}
              >
                Close
              </button>
            </div>

            {groupInfoError ? <div className="alert alert-error">{groupInfoError}</div> : null}

            {groupInfoLoading || !groupInfo ? (
              <div style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>Loading group info...</div>
            ) : (
              <>
                {groupInfo.group.myRole === 'admin' ? (
                  <form className="field" onSubmit={handleRenameGroup}>
                    <label htmlFor="rename-group-input">Group Name</label>
                    <div className="input-group">
                      <input
                        id="rename-group-input"
                        className="input"
                        type="text"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        maxLength={50}
                        required
                      />
                      <button type="submit" className="btn btn-primary btn-sm">
                        Rename
                      </button>
                    </div>
                  </form>
                ) : (
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>{groupInfo.group.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Only group admins can rename or manage members
                    </div>
                  </div>
                )}

                <div className="field">
                  <label>
                    {(() => {
                      const acceptedCount = groupInfo.members.filter((m) => m.status === 'accepted').length;
                      const pendingCount = groupInfo.members.filter((m) => m.status === 'pending').length;
                      return `Members (${acceptedCount}${pendingCount > 0 ? ` · ${pendingCount} pending` : ''})`;
                    })()}
                  </label>
                  <div className="member-checklist">
                    {[...groupInfo.members]
                      .sort((a, b) => {
                        const rank = (m) =>
                          m.status === 'pending' ? 2 : m.role === 'admin' ? 0 : 1;
                        return rank(a) - rank(b);
                      })
                      .map((m) => {
                        const isSelf = m.userId.toLowerCase() === user.userId.toLowerCase();
  return (
                          <div
                            key={m.userId}
                            className="member-check-row"
                            style={{ cursor: 'default', justifyContent: 'space-between' }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <Avatar
                                name={m.displayName}
                                src={m.avatarUrl}
                                className="nav-avatar"
                              />
                              <span>
                                {m.displayName}
                                {isSelf ? ' (You)' : ''}
                              </span>
                              <span className={`role-pill${m.role === 'admin' ? ' admin' : ''}`}>
                                {m.role}
                              </span>
                              {m.status === 'pending' ? (
                                <span className="role-pill">pending</span>
                              ) : null}
                            </div>
                            {groupInfo.group.myRole === 'admin' && !isSelf ? (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={() => handleRemoveOrLeaveGroup(m.userId, false)}
                              >
                                Remove
                              </button>
                            ) : null}
                          </div>
                        );
                      })}
                  </div>
                </div>

                {groupInfo.group.myRole === 'admin' ? (
                  (() => {
                    const existingIds = new Set(groupInfo.members.map((m) => m.userId.toLowerCase()));
                    const invitable = peers.filter((p) => !existingIds.has(p.userId.toLowerCase()));
                    if (invitable.length === 0) return null;
  return (
                      <div className="field">
                        <label>Add Workspace Members</label>
                        <div className="member-checklist" style={{ maxHeight: 130 }}>
                          {invitable.map((p) => {
                            const checked = addMemberIds.includes(p.userId);
  return (
                              <label key={p.userId} className="member-check-row">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setAddMemberIds((prev) =>
                                      checked ? prev.filter((id) => id !== p.userId) : [...prev, p.userId]
                                    )
                                  }
                                />
                                <span>{p.displayName}</span>
                              </label>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={addMemberIds.length === 0}
                          onClick={handleAddGroupMembers}
                          style={{ alignSelf: 'flex-start', marginTop: 4 }}
                        >
                          Invite Selected
                        </button>
                      </div>
                    );
                  })()
                ) : null}

                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, paddingTop: 4 }}>
                  {groupInfo.group.myRole === 'admin' ? (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={handleDeleteGroup}
                    >
                      Delete Group
                    </button>
                  ) : <span />}
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => handleRemoveOrLeaveGroup(user.userId, true)}
                  >
                    Leave Group
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}

      {lightboxImage ? (
        <div
          className="lightbox-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxImage(null);
          }}
        >
          <img src={lightboxImage.url} alt={lightboxImage.name} className="lightbox-img" />
          <div className="lightbox-actions">
            <a
              href={lightboxImage.url}
              download={lightboxImage.name}
              className="btn btn-primary btn-sm"
              style={{ textDecoration: 'none' }}
            >
              Download
            </a>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setLightboxImage(null)}
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
