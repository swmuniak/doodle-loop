import React from 'react';
import { AWARD_META } from '@shared/constants';
import type { AwardCategory, AwardsStateView } from '@shared/types';
import { AuthorizedImg } from './AuthorizedImg';

export const AwardBallot: React.FC<{
  awards: AwardsStateView;
  seatId: string;
  seatToken: string | null;
  onVote: (category: AwardCategory, candidateId: string) => void;
}> = ({ awards, seatId, seatToken, onVote }) => (
  <main style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
    {AWARD_META.map((cat) => {
      const candidates = awards.candidates[cat.id].filter(
        (c) => cat.id === 'biggest_detour' || c.authorSeatId !== seatId
      );
      const myPick = awards.myVotes?.[cat.id];
      return (
        <section key={cat.id} className="paper-sheet" data-award-category={cat.id} style={{ padding: 14 }}>
          <h2 style={{ fontSize: '1.25rem', color: 'var(--red-dark)' }}>{cat.label}</h2>
          <p style={{ fontSize: '0.88rem', color: 'var(--ink-soft)', margin: '4px 0 10px' }}>{cat.desc}</p>
          {myPick && <p role="status" style={{ margin: '0 0 10px', color: 'var(--green-dark)', fontWeight: 700 }}>Vote saved. Tap another choice to change it.</p>}
          {candidates.length === 0 && <p style={{ color: 'var(--ink-muted)' }}>No eligible entries to vote for.</p>}
          <div style={{ display: 'grid', gridTemplateColumns: cat.id === 'great_doodle' ? 'repeat(auto-fit, minmax(min(100%, 145px), 1fr))' : '1fr', gap: 10 }}>
            {candidates.map((cand) => {
              const previewUrl = cat.id === 'great_doodle' ? cand.assetUrl : cand.endAssetUrl;
              const selected = myPick === cand.id;
              return (
                <button
                  key={cand.id}
                  type="button"
                  className={`btn btn--sm ${selected ? 'btn--green' : ''}`}
                  aria-pressed={selected}
                  data-award-candidate={cand.id}
                  style={{ minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'left', justifyContent: 'flex-start', flexDirection: 'column', alignItems: 'stretch', padding: previewUrl ? 8 : '10px 12px', borderRadius: 12 }}
                  onClick={() => onVote(cat.id, cand.id)}
                >
                  {previewUrl && (
                    <div style={{ width: '100%', aspectRatio: '4 / 3', borderRadius: 8, overflow: 'hidden', background: '#fff' }}>
                      <AuthorizedImg
                        src={previewUrl}
                        token={seatToken}
                        alt={cat.id === 'great_doodle' ? cand.label : 'Final drawing in this story'}
                        style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', boxSizing: 'border-box' }}
                      />
                    </div>
                  )}
                  <span>{cand.label}</span>
                  {selected && <span style={{ fontSize: '0.78rem' }}>✓ Your vote</span>}
                </button>
              );
            })}
          </div>
        </section>
      );
    })}
  </main>
);
