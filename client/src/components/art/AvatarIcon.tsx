import React from 'react';
import { AVATAR_MAP } from '@shared/avatars';
import type { AvatarId } from '@shared/types';

export const AvatarIcon: React.FC<{ avatarId: AvatarId; size?: number }> = ({
  avatarId,
  size = 48,
}) => {
  const def = AVATAR_MAP[avatarId] ?? AVATAR_MAP.crayon;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role="img"
      aria-label={def.name}
      style={{ flexShrink: 0 }}
    >
      <circle cx="32" cy="32" r="29" fill={def.bg} stroke="#17283A" strokeWidth="3.5" />

      {avatarId === 'nib' && (
        <g>
          <path d="M32 10L46 34L39 52H25L18 34L32 10Z" fill={def.primary} stroke="#17283A" strokeWidth="3" strokeLinejoin="round" />
          <line x1="32" y1="12" x2="32" y2="30" stroke={def.accent} strokeWidth="3" strokeLinecap="round" />
          <circle cx="32" cy="31" r="3.5" fill={def.accent} />
          <circle cx="27" cy="40" r="2.5" fill="#FFF8E8" />
          <circle cx="37" cy="40" r="2.5" fill="#FFF8E8" />
        </g>
      )}

      {avatarId === 'crayon' && (
        <g>
          <path d="M22 24L32 10L42 24V50C42 52 40 53 38 53H26C24 53 22 52 22 50V24Z" fill={def.primary} stroke="#17283A" strokeWidth="3" strokeLinejoin="round" />
          <rect x="22" y="29" width="20" height="14" fill={def.accent} stroke="#17283A" strokeWidth="2.5" />
          <circle cx="28" cy="36" r="2.4" fill="#17283A" />
          <circle cx="36" cy="36" r="2.4" fill="#17283A" />
          <path d="M29 40Q32 42.5 35 40" stroke="#17283A" strokeWidth="2" strokeLinecap="round" />
        </g>
      )}

      {avatarId === 'brushy' && (
        <g>
          <rect x="28" y="30" width="8" height="24" rx="3" fill="#C68642" stroke="#17283A" strokeWidth="2.5" />
          <rect x="24" y="26" width="16" height="8" rx="2" fill="#CBD5E1" stroke="#17283A" strokeWidth="2.5" />
          <path d="M20 26C20 16 26 11 32 11C38 11 44 16 44 26H20Z" fill={def.primary} stroke="#17283A" strokeWidth="3" strokeLinejoin="round" />
          <circle cx="28" cy="20" r="2.2" fill="#FFF8E8" />
          <circle cx="36" cy="20" r="2.2" fill="#FFF8E8" />
        </g>
      )}

      {avatarId === 'marker' && (
        <g>
          <path d="M22 21L38 12V24H22V21Z" fill={def.accent} stroke="#17283A" strokeWidth="2.8" strokeLinejoin="round" />
          <rect x="20" y="24" width="24" height="29" rx="5" fill={def.primary} stroke="#17283A" strokeWidth="3" />
          <rect x="23" y="31" width="18" height="12" rx="3" fill="#FFF8E8" stroke="#17283A" strokeWidth="2" />
          <circle cx="28" cy="37" r="2.2" fill="#17283A" />
          <circle cx="36" cy="37" r="2.2" fill="#17283A" />
        </g>
      )}

      {avatarId === 'chalky' && (
        <g>
          <rect x="20" y="14" width="24" height="38" rx="8" fill="#FEF3C7" stroke="#17283A" strokeWidth="3" />
          <rect x="20" y="34" width="24" height="10" fill={def.primary} stroke="#17283A" strokeWidth="2" />
          <circle cx="27" cy="24" r="2.5" fill="#17283A" />
          <circle cx="37" cy="24" r="2.5" fill="#17283A" />
          <path d="M28 29Q32 32 36 29" stroke="#17283A" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {avatarId === 'inky' && (
        <g>
          <rect x="24" y="12" width="16" height="8" rx="2" fill={def.accent} stroke="#17283A" strokeWidth="2.8" />
          <path d="M20 23C16 27 15 38 17 47C18 51 22 53 32 53C42 53 46 51 47 47C49 38 48 27 44 23H20Z" fill={def.primary} stroke="#17283A" strokeWidth="3" />
          <circle cx="26" cy="36" r="4" fill="#FFF8E8" />
          <circle cx="38" cy="36" r="4" fill="#FFF8E8" />
          <circle cx="27" cy="36" r="1.8" fill="#17283A" />
          <circle cx="39" cy="36" r="1.8" fill="#17283A" />
          <path d="M28 45Q32 48 36 45" stroke="#FFF8E8" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {avatarId === 'rubby' && (
        <g>
          <rect x="16" y="21" width="32" height="26" rx="6" fill="#F9A8D4" stroke="#17283A" strokeWidth="3" />
          <rect x="16" y="34" width="32" height="13" rx="4" fill="#3668B8" stroke="#17283A" strokeWidth="2.5" />
          <circle cx="26" cy="28" r="2.5" fill="#17283A" />
          <circle cx="38" cy="28" r="2.5" fill="#17283A" />
          <path d="M29 31Q32 33 35 31" stroke="#17283A" strokeWidth="2" strokeLinecap="round" />
        </g>
      )}

      {avatarId === 'ruler' && (
        <g>
          <rect x="20" y="10" width="24" height="44" rx="4" fill={def.accent} stroke="#17283A" strokeWidth="3" />
          <line x1="20" y1="18" x2="27" y2="18" stroke="#17283A" strokeWidth="2.5" />
          <line x1="20" y1="26" x2="29" y2="26" stroke="#17283A" strokeWidth="2.5" />
          <line x1="20" y1="34" x2="27" y2="34" stroke="#17283A" strokeWidth="2.5" />
          <line x1="20" y1="42" x2="29" y2="42" stroke="#17283A" strokeWidth="2.5" />
          <circle cx="33" cy="29" r="2.6" fill="#17283A" />
          <circle cx="39" cy="29" r="2.6" fill="#17283A" />
          <path d="M32 36Q36 39 39 35" stroke="#17283A" strokeWidth="2" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
};
