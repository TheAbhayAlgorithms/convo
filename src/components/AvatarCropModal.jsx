'use client';

import { useEffect, useRef, useState } from 'react';

const CROP_SIZE = 240;
const OUTPUT_SIZE = 256;

export function AvatarCropModal({ file, onCancel, onSave, onRemove, hasExisting = false }) {
  const canvasRef = useRef(null);
  const imgRef = useRef(null);
  const dragRef = useRef(null);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setImgLoaded(true);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
    };
    img.onerror = () => setError('Could not load selected image');
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !imgLoaded) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, CROP_SIZE, CROP_SIZE);
    const baseScale = Math.max(CROP_SIZE / img.width, CROP_SIZE / img.height);
    const scale = baseScale * zoom;
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const x = (CROP_SIZE - drawW) / 2 + offset.x;
    const y = (CROP_SIZE - drawH) / 2 + offset.y;

    ctx.drawImage(img, x, y, drawW, drawH);
  }, [imgLoaded, zoom, offset]);

  const handlePointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { x: e.clientX - offset.x, y: e.clientY - offset.y };
  };

  const handlePointerMove = (e) => {
    if (!dragRef.current) return;
    setOffset({
      x: e.clientX - dragRef.current.x,
      y: e.clientY - dragRef.current.y,
    });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleConfirm = async () => {
    const img = imgRef.current;
    if (!img) return;
    setSaving(true);
    setError('');
    try {
      const out = document.createElement('canvas');
      out.width = OUTPUT_SIZE;
      out.height = OUTPUT_SIZE;
      const ctx = out.getContext('2d');
      const ratio = OUTPUT_SIZE / CROP_SIZE;
      const baseScale = Math.max(CROP_SIZE / img.width, CROP_SIZE / img.height);
      const scale = baseScale * zoom * ratio;
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const x = (OUTPUT_SIZE - drawW) / 2 + offset.x * ratio;
      const y = (OUTPUT_SIZE - drawH) / 2 + offset.y * ratio;
      ctx.drawImage(img, x, y, drawW, drawH);

      const blob = await new Promise((resolve) => out.toBlob(resolve, 'image/jpeg', 0.88));
      if (!blob) throw new Error('Failed to crop image');
      const croppedFile = new File([blob], 'avatar.jpg', { type: 'image/jpeg' });
      await onSave(croppedFile);
    } catch (err) {
      setError(err?.message || 'Failed to save photo');
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onCancel();
      }}
    >
      <div className="modal-card" style={{ maxWidth: 360 }}>
        <div className="modal-header">
          <h2>Crop Profile Photo</h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
        </div>

        {error ? <div className="alert alert-error">{error}</div> : null}

        <div className="crop-stage-wrap">
          <div className="crop-circle-mask">
            <canvas
              ref={canvasRef}
              width={CROP_SIZE}
              height={CROP_SIZE}
              className="crop-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
          </div>
          <div className="crop-hint">Drag to position · Zoom below</div>
        </div>

        <label className="crop-zoom-row">
          <span>Zoom</span>
          <input
            type="range"
            min="1"
            max="3"
            step="0.05"
            value={zoom}
            onChange={(e) => setZoom(Number.parseFloat(e.target.value))}
          />
        </label>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          {hasExisting && onRemove ? (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={onRemove}
              disabled={saving}
              style={{ marginRight: 'auto' }}
            >
              Remove Photo
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleConfirm}
            disabled={!imgLoaded || saving}
          >
            {saving ? 'Saving...' : 'Save Photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
