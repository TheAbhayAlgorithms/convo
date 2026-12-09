'use client';

import { useEffect, useState } from 'react';

export function Avatar({ name = '?', src = null, className = 'msg-avatar', style }) {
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

  return (
    <div className={className} style={style}>
      {initials || '?'}
    </div>
  );
}
