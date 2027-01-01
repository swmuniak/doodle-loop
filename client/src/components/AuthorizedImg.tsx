import React from 'react';
import { useAuthorizedImage } from '../hooks/useAuthorizedImage';

export const AuthorizedImg: React.FC<{
  src?: string;
  token: string | null;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
}> = ({ src, token, alt, className, style, onClick }) => {
  const state = useAuthorizedImage(src, token);

  if (state.loading) {
    return (
      <div
        className={className}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#FFFFFF',
          color: 'var(--ink-muted)',
          fontFamily: 'var(--font-display)',
          width: '100%',
          height: '100%',
          ...style,
        }}
      >
        Loading drawing...
      </div>
    );
  }

  if (state.error || !state.src) {
    return (
      <div
        className={className}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--paper-warm)',
          color: 'var(--ink-soft)',
          fontFamily: 'var(--font-display)',
          width: '100%',
          height: '100%',
          padding: 12,
          textAlign: 'center',
          ...style,
        }}
      >
        Drawing unavailable
      </div>
    );
  }

  return (
    <img
      src={state.src}
      alt={alt}
      className={className}
      style={style}
      onClick={onClick}
      draggable={false}
    />
  );
};
