'use client';

import { useEffect, useState } from 'react';
import { getUserColorPair } from '../lib/user-colors.js';

export function Avatar({
  name = '?',
  src = null,
  colorId,
  variant = 'default',
  className = 'msg-avatar',
  style,
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const initials = String(name || '?')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  if (src && !failed) {
    return (
      <div className={className} style={{ overflow: 'hidden', padding: 0, ...style }}>
        <img
          src={src}
          alt={name}
          className="avatar-img"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  const colorStyle =
    variant === 'accent'
      ? { background: 'var(--accent)', color: 'var(--accent-text)' }
      : { background: getUserColorPair(colorId ?? name).bg, color: '#FFFFFF' };

  return (
    <div className={className} style={{ ...colorStyle, ...style }}>
      {initials || '?'}
    </div>
  );
}
