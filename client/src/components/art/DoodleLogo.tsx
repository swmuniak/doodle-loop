import React from 'react';

export const DoodleLogo: React.FC<{ size?: 'sm' | 'md' | 'lg' }> = ({ size = 'md' }) => {
  const widths = { sm: 170, md: 260, lg: 360 };
  const w = widths[size];
  const h = Math.round(w * 0.28);

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: size === 'sm' ? 8 : 12 }}>
      <svg
        width={h}
        height={h}
        viewBox="0 0 80 80"
        fill="none"
        aria-hidden="true"
        style={{ flexShrink: 0 }}
      >
        {/* Looping hand-drawn sketchbook arrow + pencil */}
        <circle cx="40" cy="40" r="34" fill="#F4C75B" stroke="#17283A" strokeWidth="4.5" />
        <path
          d="M21 44C18 27 33 17 48 22C61 26 65 42 56 54C47 64 31 61 28 49C26 40 35 34 43 37"
          stroke="#17283A"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M39 30L46 37L38 43"
          stroke="#D64C40"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="21" cy="45" r="4.5" fill="#3668B8" stroke="#17283A" strokeWidth="2.5" />
        {/* Tiny sparkle */}
        <path d="M58 18L60 22L64 24L60 26L58 30L56 26L52 24L56 22Z" fill="#D64C40" />
      </svg>
      <div style={{ textAlign: 'left', lineHeight: 0.95 }}>
        <span
          style={{
            display: 'block',
            fontFamily: 'var(--font-display)',
            fontWeight: 700,
            fontSize: size === 'lg' ? 'clamp(2.2rem, 5vw, 3.2rem)' : size === 'md' ? '1.85rem' : '1.35rem',
            color: '#17283A',
            letterSpacing: '-0.02em',
          }}
        >
          Doodle <span style={{ color: '#D64C40' }}>Loop</span>
        </span>
      </div>
    </div>
  );
};

export const DoodleLogoLight: React.FC<{ size?: 'sm' | 'md' }> = ({ size = 'sm' }) => {
  const s = size === 'sm' ? 40 : 54;
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <svg width={s} height={s} viewBox="0 0 80 80" fill="none" aria-hidden="true">
        <circle cx="40" cy="40" r="34" fill="#F4C75B" stroke="#FFF8E8" strokeWidth="4.5" />
        <path
          d="M21 44C18 27 33 17 48 22C61 26 65 42 56 54C47 64 31 61 28 49C26 40 35 34 43 37"
          stroke="#17283A"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M39 30L46 37L38 43"
          stroke="#D64C40"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span
        style={{
          fontFamily: 'var(--font-display)',
          fontWeight: 700,
          fontSize: size === 'sm' ? '1.4rem' : '1.9rem',
          color: '#FFF8E8',
          letterSpacing: '-0.02em',
        }}
      >
        Doodle <span style={{ color: '#F4C75B' }}>Loop</span>
      </span>
    </div>
  );
};
