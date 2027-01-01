import React from 'react';
import type { BundledDoodle } from '@shared/bundledDoodles';

export const BundledDoodleSvg: React.FC<{
  doodle: BundledDoodle;
  className?: string;
}> = ({ doodle, className }) => {
  return (
    <svg
      viewBox="0 0 1024 768"
      className={className}
      style={{ width: '100%', height: '100%', background: '#FFFFFF', display: 'block' }}
      role="img"
      aria-label="Guess this doodle"
    >
      <rect width="1024" height="768" fill="#FFFFFF" />
      {doodle.elements.map((el, i) => {
        if (el.kind === 'line') {
          return (
            <line
              key={i}
              x1={el.x1}
              y1={el.y1}
              x2={el.x2}
              y2={el.y2}
              stroke={el.color}
              strokeWidth={el.width}
              strokeLinecap="round"
            />
          );
        }
        if (el.kind === 'circle') {
          return (
            <circle
              key={i}
              cx={el.cx}
              cy={el.cy}
              r={el.r}
              fill={el.fill ?? 'none'}
              stroke={el.color}
              strokeWidth={el.width}
            />
          );
        }
        if (el.kind === 'ellipse') {
          return (
            <ellipse
              key={i}
              cx={el.cx}
              cy={el.cy}
              rx={el.rx}
              ry={el.ry}
              fill={el.fill ?? 'none'}
              stroke={el.color}
              strokeWidth={el.width}
            />
          );
        }
        if (el.kind === 'rect') {
          return (
            <rect
              key={i}
              x={el.x}
              y={el.y}
              width={el.w}
              height={el.h}
              rx={el.rx ?? 0}
              fill={el.fill ?? 'none'}
              stroke={el.color}
              strokeWidth={el.width}
            />
          );
        }
        if (el.kind === 'polyline') {
          const pts = el.points.map(([x, y]) => `${x},${y}`).join(' ');
          return el.closed ? (
            <polygon
              key={i}
              points={pts}
              fill={el.fill ?? 'none'}
              stroke={el.color}
              strokeWidth={el.width}
              strokeLinejoin="round"
            />
          ) : (
            <polyline
              key={i}
              points={pts}
              fill="none"
              stroke={el.color}
              strokeWidth={el.width}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        }
        return null;
      })}
    </svg>
  );
};
