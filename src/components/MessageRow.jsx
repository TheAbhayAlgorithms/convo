'use client';

import { memo } from 'react';

function isEmojiOnly(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  return trimmed.replace(/[\p{Extended_Pictographic}\uFE0F\u200D\s]/gu, '').length === 0;
}

export const MessageRow = memo(function MessageRow({
  msg,
  isOwn,
  grouped = false,
  statusLabel,
  onRetry,
  onDeleteFailed,
  onImageLoad,
  onImageClick,
}) {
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

  return (
    <div className={`msg-row${isOwn ? ' own' : ''}${grouped ? ' grouped' : ''}`}>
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
