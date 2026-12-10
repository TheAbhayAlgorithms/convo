'use client';

import { useEffect, useId, useRef, useState } from 'react';

export function OtpInput({
  length = 6,
  value = '',
  onChange,
  label = 'PIN / Access Code',
  description = 'Enter the 6-digit PIN issued by your administrator',
  invalid = false,
  status = 'idle',
  shakeKey = 0,
  disabled = false,
}) {
  const generatedId = useId();
  const groupRef = useRef(null);
  const inputRefs = useRef([]);
  const [showPin, setShowPin] = useState(false);
  const [ring, setRing] = useState({ left: 0, width: 0, shown: false, glide: false });
  const [wave, setWave] = useState(false);
  const [shaking, setShaking] = useState(false);

  const values = Array.from({ length }, (_, idx) => value[idx] ?? '');

  useEffect(() => {
    if (shakeKey > 0) {
      setShaking(false);
      const id = requestAnimationFrame(() => setShaking(true));
      return () => cancelAnimationFrame(id);
    }
  }, [shakeKey]);

  useEffect(() => {
    const row = groupRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const active = document.activeElement;
      if (row.contains(active) && active?.parentElement) {
        const slot = active.parentElement;
        setRing((curr) =>
          curr.left === slot.offsetLeft && curr.width === slot.offsetWidth
            ? curr
            : { ...curr, left: slot.offsetLeft, width: slot.offsetWidth, glide: false }
        );
      }
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  const focusAt = (index) => {
    inputRefs.current[Math.max(0, Math.min(index, length - 1))]?.focus();
  };

  const handleChange = (index, rawValue) => {
    const clean = rawValue.replace(/\s+/g, '');
    if (clean.length <= 1) {
      setWave(false);
      const next = values.slice();
      next[index] = clean;
      onChange?.(next.join(''));
      if (clean && index < length - 1) focusAt(index + 1);
      return;
    }

    setWave(true);
    const next = values.slice();
    clean
      .slice(0, length - index)
      .split('')
      .forEach((ch, offset) => {
        next[index + offset] = ch;
      });
    onChange?.(next.join(''));
    focusAt(Math.min(index + clean.length, length - 1));
  };

  const handlePaste = (index, e) => {
    e.preventDefault();
    const pasted = (e.clipboardData?.getData('text') || '')
      .replace(/\s+/g, '')
      .slice(0, length - index);
    if (!pasted) return;
    setWave(true);
    const next = values.slice();
    pasted.split('').forEach((ch, offset) => {
      next[index + offset] = ch;
    });
    onChange?.(next.join(''));
    focusAt(Math.min(index + pasted.length, length - 1));
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusAt(index - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusAt(index + 1);
    } else if (e.key === 'Backspace' && !values[index] && index > 0) {
      e.preventDefault();
      setWave(false);
      const next = values.slice();
      next[index - 1] = '';
      onChange?.(next.join(''));
      focusAt(index - 1);
    } else if (e.key === 'Delete' && values[index]) {
      setWave(false);
      const next = values.slice();
      next[index] = '';
      onChange?.(next.join(''));
    }
  };

  const handleFocus = (e) => {
    const slot = e.currentTarget.parentElement;
    if (!slot) return;
    setRing((curr) => ({
      left: slot.offsetLeft,
      width: slot.offsetWidth,
      shown: true,
      glide: curr.shown,
    }));
  };

  const handleBlur = (e) => {
    if (!groupRef.current?.contains(e.relatedTarget)) {
      setRing((curr) => ({ ...curr, shown: false, glide: false }));
    }
  };

  return (
    <div className="field">
      {label ? (
        <div className="otp-label-row">
          <label>{label}</label>
          <button
            type="button"
            className="otp-toggle-btn"
            onClick={() => setShowPin((v) => !v)}
          >
            {showPin ? 'Hide' : 'Show'}
          </button>
        </div>
      ) : null}

      <div
        ref={groupRef}
        className={`otp-inputs${shaking ? ' shake' : ''}`}
        role="group"
        aria-label={label || '6-digit PIN'}
        data-invalid={invalid ? 'true' : undefined}
        data-status={status}
      >
        {values.map((ch, index) => (
          <div
            key={`${generatedId}-${index}`}
            className="otp-slot"
            data-filled={ch ? 'true' : 'false'}
          >
            <input
              ref={(el) => {
                inputRefs.current[index] = el;
              }}
              className="otp-input"
              type="text"
              inputMode="numeric"
              maxLength={1}
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              aria-label={`PIN digit ${index + 1} of ${length}`}
              value={ch}
              disabled={disabled}
              onChange={(e) => handleChange(index, e.target.value)}
              onPaste={(e) => handlePaste(index, e)}
              onKeyDown={(e) => handleKeyDown(index, e)}
              onFocus={handleFocus}
              onBlur={handleBlur}
            />
            <span
              className={`otp-glyph${ch ? ' visible' : ''}`}
              style={{ transitionDelay: wave ? `${index * 35}ms` : '0ms' }}
              aria-hidden="true"
            >
              {ch ? (showPin ? ch : '•') : ''}
            </span>
          </div>
        ))}

        <span
          className={`otp-ring${ring.shown ? ' shown' : ''}${ring.glide ? ' glide' : ''}`}
          style={{ left: `${ring.left}px`, width: `${ring.width}px` }}
          aria-hidden="true"
        />
      </div>

      {description ? <span className="otp-description">{description}</span> : null}
    </div>
  );
}
