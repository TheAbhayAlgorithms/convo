'use client';

import { BrandLogo } from './BrandLogo.jsx';

export function LoginMotionStage() {
  return (
    <div className="auth-motion-card" aria-hidden="true">
      <div className="auth-motion-stage">
        <div className="motion-grid-glow" />

        {/* Pattern 1 & 4: Convo Logo */}
        <div className="motion-scene motion-scene-logo">
          <div className="motion-halo" />
          <BrandLogo variant="stacked" markSize={56} />
        </div>

        {/* Pattern 2: Orbiting Constellation Nodes */}
        <div className="motion-scene motion-scene-orbit">
          <svg className="motion-svg" viewBox="0 0 220 160" fill="none">
            <circle cx="110" cy="80" r="52" className="m-ring m-ring-a" />
            <circle cx="110" cy="80" r="32" className="m-ring m-ring-b" />
            <g className="m-orbit-spin">
              <circle cx="110" cy="28" r="7" className="m-dot-accent" />
              <circle cx="155" cy="106" r="6" className="m-dot-fg" />
              <circle cx="65" cy="106" r="5" className="m-dot-violet" />
            </g>
            <rect x="92" y="64" width="36" height="32" rx="12" className="m-core-pill" />
            <circle cx="103" cy="80" r="2.5" className="m-core-dot" />
            <circle cx="110" cy="80" r="2.5" className="m-core-dot" />
            <circle cx="117" cy="80" r="2.5" className="m-core-dot" />
          </svg>
        </div>

        {/* Pattern 3: Speech-Bubble Waveform */}
        <div className="motion-scene motion-scene-wave">
          <svg className="motion-svg" viewBox="0 0 220 160" fill="none">
            <path
              d="M46 44C46 34.059 54.059 26 64 26H156C165.941 26 174 34.059 174 44V104C174 113.941 165.941 122 156 122H82L54 140V122C49.582 122 46 118.418 46 114V44Z"
              className="m-bubble-frame"
            />
            <g className="m-bars">
              <rect x="74" y="62" width="8" height="24" rx="4" className="m-bar m-bar-1" />
              <rect x="90" y="50" width="8" height="48" rx="4" className="m-bar m-bar-2" />
              <rect x="106" y="44" width="8" height="60" rx="4" className="m-bar m-bar-3" />
              <rect x="122" y="54" width="8" height="40" rx="4" className="m-bar m-bar-4" />
              <rect x="138" y="64" width="8" height="20" rx="4" className="m-bar m-bar-5" />
            </g>
          </svg>
        </div>

        {/* Pattern 4: Converging Geometric Rings */}
        <div className="motion-scene motion-scene-rings">
          <svg className="motion-svg" viewBox="0 0 220 160" fill="none">
            <rect x="62" y="32" width="96" height="96" rx="28" className="m-morph-sq m-sq-1" />
            <rect x="76" y="46" width="68" height="68" rx="20" className="m-morph-sq m-sq-2" />
            <circle cx="110" cy="80" r="14" className="m-dot-accent" />
          </svg>
        </div>
      </div>

      <div className="auth-motion-footer">
        <span className="auth-motion-status">
          <span className="subtitle-dot online" />
          <span>End-to-end private · Real-time sync</span>
        </span>
        <span className="auth-motion-dots">
          <span className="am-dot am-dot-1" />
          <span className="am-dot am-dot-2" />
          <span className="am-dot am-dot-3" />
          <span className="am-dot am-dot-4" />
        </span>
      </div>
    </div>
  );
}
