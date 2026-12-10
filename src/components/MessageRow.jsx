'use client';

import { memo, useRef, useState } from 'react';
import { Avatar } from './Avatar.jsx';
import { formatFileSize } from '../lib/config.js';
import { getUserColorPair } from '../lib/user-colors.js';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

function isEmojiOnly(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  return trimmed.replace(/[\p{Extended_Pictographic}\uFE0F\u200D\s]/gu, '').length === 0;
}

export const MessageRow = memo(function MessageRow({
  msg,
  isOwn,
  currentUserId = '',
  grouped = false,
  showStatus = true,
  highlighted = false,
  statusLabel,
  readersList = [],
  onRetry,
  onDeleteFailed,
  onImageLoad,
  onImageClick,
  onReply,
  onJumpToMessage,
  onEdit,
  onDelete,
  onToggleReaction,
}) {
  const [swipeX, setSwipeX] = useState(0);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [reactOpen, setReactOpen] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [readersOpen, setReadersOpen] = useState(false);
  const touchStartRef = useRef(null);

  const timeStr = new Date(msg.createdAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  const isDeleted = Boolean(msg.deletedAt);
  const canReply = !isDeleted && typeof msg.id === 'number' && typeof onReply === 'function';
  const canModify = isOwn && !isDeleted && typeof msg.id === 'number';
  const userColors = getUserColorPair(msg.senderId || msg.senderName);

  const handleTouchStart = (e) => {
    if (!canReply || e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, triggered: false };
  };

  const handleTouchMove = (e) => {
    const start = touchStartRef.current;
    if (!start || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dy) > 28 && Math.abs(dx) < 20) {
      touchStartRef.current = null;
      setSwipeX(0);
      return;
    }
    if (dx > 8) {
      const clamped = Math.min(dx, 58);
      setSwipeX(clamped);
      if (clamped >= 48 && !start.triggered) {
        start.triggered = true;
      }
    }
  };

  const handleTouchEnd = () => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    setSwipeX(0);
    if (start?.triggered) {
      onReply(msg);
    }
  };

  const replySnippet = msg.replyTo
    ? msg.replyTo.content ||
      (msg.replyTo.attachmentType?.startsWith('image/')
        ? 'Photo'
        : msg.replyTo.attachmentName || 'File')
    : '';

  const showOwnStatus =
    isOwn &&
    !isDeleted &&
    (msg.status === 'sending' || msg.status === 'failed' || showStatus);

  return (
    <div
      data-msg-id={msg.id}
      className={`msg-row${isOwn ? ' own' : ''}${grouped ? ' grouped' : ''}${highlighted ? ' highlighted' : ''}`}
      style={swipeX > 0 ? { transform: `translateX(${swipeX}px)`, transition: 'none' } : undefined}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {grouped ? (
        <div className="msg-avatar msg-avatar-spacer" aria-hidden="true" />
      ) : (
        <Avatar
          name={msg.senderName || msg.senderId}
          src={msg.senderAvatarUrl}
          colorId={msg.senderId || msg.senderName}
          className="msg-avatar"
        />
      )}
      <div className="msg-bubble-wrap">
        {!grouped ? (
          <div className="msg-meta">
            <span
              className="msg-sender"
              style={
                !isOwn
                  ? { '--sender-dark': userColors.name, '--sender-light': userColors.bg }
                  : undefined
              }
            >
              {isOwn ? 'You' : msg.senderName}
            </span>
            <span className="msg-time mono">{timeStr}</span>
          </div>
        ) : null}
        <div className="msg-content-row">
          <div className="msg-body-col">
            {isDeleted ? (
              <div className="msg-bubble deleted">This message was deleted</div>
            ) : (
              <>
                {msg.replyTo ? (
                  <button
                    type="button"
                    className="reply-quote"
                    onClick={() => onJumpToMessage?.(msg.replyTo.id)}
                    title="Jump to original message"
                  >
                    <span className="reply-quote-author">{msg.replyTo.senderName}</span>
                    <span className="reply-quote-text">{replySnippet}</span>
                  </button>
                ) : null}
                {msg.attachment ? (
                  msg.attachment.mimeType?.startsWith('image/') ? (
                    <div className={`msg-image-box${imgLoaded ? ' loaded' : ''}`}>
                      {!imgLoaded ? <div className="msg-image-placeholder" aria-hidden="true" /> : null}
                      <img
                        src={msg.attachment.dataUrl}
                        alt={msg.attachment.name}
                        className="msg-image"
                        onLoad={() => {
                          setImgLoaded(true);
                          onImageLoad?.();
                        }}
                        onClick={() =>
                          onImageClick?.({ url: msg.attachment.dataUrl, name: msg.attachment.name })
                        }
                      />
                    </div>
                  ) : (
                    <a
                      href={msg.attachment.dataUrl}
                      download={msg.attachment.name}
                      className="msg-file-card"
                    >
                      <span className="msg-file-icon" aria-hidden="true">
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
                          <path d="M14 2v6h6" />
                        </svg>
                      </span>
                      <span className="msg-file-meta">
                        <span className="msg-file-name">{msg.attachment.name}</span>
                        {msg.attachment.sizeBytes ? (
                          <span className="msg-file-size">{formatFileSize(msg.attachment.sizeBytes)}</span>
                        ) : null}
                      </span>
                      <span className="msg-file-dl" aria-label="Download file">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                      </span>
                    </a>
                  )
                ) : null}
                {editing ? (
                  <form
                    className="msg-edit-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = editDraft.trim();
                      if (!clean) return;
                      setEditing(false);
                      if (clean !== msg.content) {
                        onEdit?.(msg.id, clean);
                      }
                    }}
                  >
                    <input
                      type="text"
                      className="msg-edit-input"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setEditing(false);
                      }}
                      maxLength={2000}
                      autoFocus
                    />
                    <div className="msg-edit-actions">
                      <button type="submit" className="btn btn-primary btn-sm">
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setEditing(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : msg.content ? (
                  <div className={`msg-bubble${isEmojiOnly(msg.content) ? ' emoji-only' : ''}`}>
                    {msg.content}
                    {msg.editedAt ? <span className="msg-edited-tag"> (edited)</span> : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
          {canReply || canModify ? (
            <div className="msg-actions">
              {canReply ? (
                <div className="react-wrap">
                  <button
                    type="button"
                    className="msg-action-btn"
                    onClick={() => setReactOpen((v) => !v)}
                    aria-label="React to message"
                    title="React"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                      <line x1="9" y1="9" x2="9.01" y2="9" />
                      <line x1="15" y1="9" x2="15.01" y2="9" />
                    </svg>
                  </button>
                  {reactOpen ? (
                    <div className="react-popover" role="menu">
                      {QUICK_REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          className="react-popover-btn"
                          onClick={() => {
                            setReactOpen(false);
                            onToggleReaction?.(msg.id, emoji);
                          }}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {canReply ? (
                <button
                  type="button"
                  className="msg-action-btn"
                  onClick={() => onReply(msg)}
                  aria-label="Reply"
                  title="Reply"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="9 17 4 12 9 7" />
                    <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
                  </svg>
                </button>
              ) : null}
              {canModify && msg.content ? (
                <button
                  type="button"
                  className="msg-action-btn"
                  onClick={() => {
                    setEditDraft(msg.content || '');
                    setEditing(true);
                  }}
                  aria-label="Edit message"
                  title="Edit"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
                  </svg>
                </button>
              ) : null}
              {canModify ? (
                <button
                  type="button"
                  className="msg-action-btn"
                  onClick={() => onDelete?.(msg.id)}
                  aria-label="Delete message"
                  title="Delete"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 6h18" />
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  </svg>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        {!isDeleted && msg.reactions && msg.reactions.length > 0 ? (
          <div className="reaction-bar">
            {msg.reactions.map((r) => {
              const reactedByMe =
                currentUserId &&
                (r.userIds || []).some(
                  (uid) => String(uid).toLowerCase() === String(currentUserId).toLowerCase()
                );
              return (
                <button
                  key={r.emoji}
                  type="button"
                  className={`reaction-pill${reactedByMe ? ' active' : ''}`}
                  onClick={() => onToggleReaction?.(msg.id, r.emoji)}
                >
                  <span>{r.emoji}</span>
                  <span className="reaction-count">{r.count}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        {showOwnStatus ? (
          <div className={`msg-status${msg.status === 'failed' ? ' failed' : ''}`}>
            {msg.status === 'sending' ? (
              <span className="msg-status-time mono">Sending...</span>
            ) : msg.status === 'failed' ? (
              <>
                <span>Failed</span>
                <button type="button" className="retry-btn" onClick={() => onRetry?.(msg)}>
                  Retry
                </button>
                <button
                  type="button"
                  className="retry-btn delete-failed-btn"
                  onClick={() => onDeleteFailed?.(msg.id)}
                >
                  Delete
                </button>
              </>
            ) : (
              <>
                <span className="msg-status-time mono">{timeStr}</span>
                <svg
                  className={`msg-status-check${
                    statusLabel === 'Read' || readersList.length > 0 ? ' is-read' : ''
                  }`}
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 7 17l-5-5" />
                  <path d="m22 10-7.5 7.5L13 16" />
                </svg>
                {readersList.length > 2 ? (
                  <span className="readers-wrap">
                    <button
                      type="button"
                      className="readers-trigger"
                      title={`Read by ${readersList.join(', ')}`}
                      onClick={() => setReadersOpen((v) => !v)}
                    >
                      Read by {readersList.length}
                    </button>
                    {readersOpen ? (
                      <span className="readers-popover" role="tooltip">
                        Read by {readersList.join(', ')}
                      </span>
                    ) : null}
                  </span>
                ) : readersList.length > 0 ? (
                  <span className="msg-status-read">
                    Read by {readersList.map((n) => String(n).toUpperCase()).join(', ')}
                  </span>
                ) : (
                  <span>{statusLabel || 'Sent'}</span>
                )}
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
});
