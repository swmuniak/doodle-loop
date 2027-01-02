import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AwardsStateView } from '../../shared/types';

// At SSR time an authorized preview hasn't fetched, so verify the component
// actually passes the right URL and credential to the existing image loader.
const { preview } = vi.hoisted(() => ({ preview: vi.fn() }));
vi.mock('../../client/src/components/AuthorizedImg', () => ({
  AuthorizedImg: (props: { src?: string; token: string; alt: string }) => {
    preview(props);
    return createElement('div', { 'data-preview': props.src }, props.alt);
  },
}));
import { AwardBallot } from '../../client/src/components/AwardBallot';

describe('Award ballot previews', () => {
  it('renders each eligible drawing through AuthorizedImg, excludes own art, and marks selected vote', () => {
    const art = (id: string, authorSeatId: string) => ({
      id, authorSeatId, chainId: 'chain', label: authorSeatId + ' drawing',
      assetUrl: '/api/rooms/test/assets/' + id,
    });
    const awards: AwardsStateView = {
      skipped: false, totalEligibleVoters: 3,
      votedCounts: { biggest_detour: 0, great_doodle: 1, best_guess: 0 },
      myVotes: { great_doodle: 'other-2' },
      candidates: {
        great_doodle: [art('mine', 'me'), art('other-1', 'ada'), art('other-2', 'bo')],
        biggest_detour: [{ id: 'chain', chainId: 'chain', label: 'Start → Drawing', endAssetUrl: '/api/rooms/test/assets/last' }],
        best_guess: [{ id: 'guess', chainId: 'chain', label: 'A happy dog', authorSeatId: 'ada' }],
      },
    };
    const html = renderToStaticMarkup(createElement(AwardBallot, { awards, seatId: 'me', seatToken: 'opaque-credential', onVote: () => {} }));
    expect(html).not.toContain('data-award-candidate="mine"');
    expect(html).not.toContain('opaque-credential');
    expect(html).toContain('data-preview="/api/rooms/test/assets/other-1"');
    expect(html).toContain('data-preview="/api/rooms/test/assets/other-2"');
    expect(html).toContain('data-preview="/api/rooms/test/assets/last"');
    expect(html).toContain('aria-pressed="true" data-award-candidate="other-2"');
    expect(html).toContain('Your vote');
    expect(html).toContain('A happy dog');
    expect(preview).toHaveBeenCalledTimes(3);
    for (const [props] of preview.mock.calls) expect(props.token).toBe('opaque-credential');
  });
});
