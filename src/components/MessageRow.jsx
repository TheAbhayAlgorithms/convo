'use client';

import { memo, useRef, useState } from 'react';

function isEmojiOnly(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  return trimmed.replace(/[\p{Extended_Pictographic}\uFE0F\u200D\s]/gu, '').length === 0;
}

export const MessageRow = memo(function MessageRow({
  msg,
  isOwn,
  grouped = false,
  highlighted = false,
  statusLabel,
  onRetry,
  onDeleteFailed,
  onImageLoad,
  onImageClick,
  onReply,
  onJumpToMessage,
}) {
  const [swipeX, setSwipeX] = useState(0);
  const touchStartRef = useRef(null);

  const initials = (msg.senderName || msg.senderId || '?')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const timeStr = new Date(msg.createdAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  const canReply = typeof msg.id === 'number' && typeof onReply === 'function';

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
        <div className="msg-avatar">{initials}</div>
      )}
      <div className="msg-bubble-wrap">
        {!grouped ? (
          <div className="msg-meta">
            <span className="msg-sender">{isOwn ? 'You' : msg.senderName}</span>
            <span className="msg-time">{timeStr}</span>
          </div>
        ) : null}
        <div className="msg-content-row">
          <div className="msg-body-col">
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
                <img
                  src={msg.attachment.dataUrl}
                  alt={msg.attachment.name}
                  className="msg-image"
                  onLoad={onImageLoad}
                  onClick={() => onImageClick?.({ url: msg.attachment.dataUrl, name: msg.attachment.name })}
                />
              ) : (
                <a
                  href={msg.attachment.dataUrl}
                  download={msg.attachment.name}
                  className="msg-file-card"
                >
                  <svg
                    width="16"
                    height="16"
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
                  <span className="msg-file-name">{msg.attachment.name}</span>
                </a>
              )
            ) : null}
            {msg.content ? (
              <div className={`msg-bubble${isEmojiOnly(msg.content) ? ' emoji-only' : ''}`}>
                {msg.content}
              </div>
            ) : null}
          </div>
          {canReply ? (
            <div className="msg-actions">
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
            </div>
          ) : null}
        </div>
        {isOwn ? (
          <div className={`msg-status${msg.status === 'failed' ? ' failed' : ''}`}>
            {msg.status === 'sending' ? (
              'Sending...'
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
              statusLabel || 'Sent'
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
});
