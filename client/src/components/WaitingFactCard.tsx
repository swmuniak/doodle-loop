import React, { useState } from 'react';
import { RANDOM_FACTS } from '@shared/facts';

// Module-level shuffled queue so consecutive waiting screens and taps don't repeat facts
let shuffledOrder: number[] = [];
let cursor = 0;

function shuffleIndices(len: number): number[] {
  const arr = Array.from({ length: len }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function drawNextFactIndex(): { factIdx: number; position: number } {
  if (shuffledOrder.length !== RANDOM_FACTS.length || cursor >= shuffledOrder.length) {
    shuffledOrder = shuffleIndices(RANDOM_FACTS.length);
    cursor = 0;
  }
  const factIdx = shuffledOrder[cursor];
  cursor += 1;
  return { factIdx, position: cursor };
}

export const WaitingFactCard: React.FC = () => {
  const [entry, setEntry] = useState(() => drawNextFactIndex());
  const fact = RANDOM_FACTS[entry.factIdx];

  return (
    <section
      aria-label="Random fun fact"
      style={{
        background: 'var(--yellow-soft, #FFF5CC)',
        border: '2px solid var(--ink)',
        borderRadius: 'var(--r-md)',
        padding: 16,
        textAlign: 'left',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        width: '100%',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '0.95rem', color: 'var(--red-dark)' }}>
            Did you know?
          </span>
          <span className="pill pill--yellow" style={{ fontSize: '0.72rem', padding: '2px 8px' }}>
            {fact.category}
          </span>
        </div>
        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--ink-muted)' }}>
          {entry.position} / {RANDOM_FACTS.length}
        </span>
      </div>

      <p
        style={{
          margin: 0,
          fontSize: '1.05rem',
          lineHeight: 1.4,
          fontWeight: 700,
          color: 'var(--ink)',
        }}
      >
        {fact.text}
      </p>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button
          type="button"
          className="btn btn--blue btn--sm"
          onClick={() => setEntry(drawNextFactIndex())}
        >
          Next Fact →
        </button>
      </div>
    </section>
  );
};
