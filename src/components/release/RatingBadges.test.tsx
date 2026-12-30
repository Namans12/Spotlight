import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { RatingBadges } from './RatingBadges';

const only = { tmdbId: 1, mediaType: 'movie' as const, imdbId: null, imdbRating: null, imdbVotes: null, rtScore: null, metacritic: 71, fetchedAt: '', stale: false };

it('shows a lone Metacritic score, and no empty row where it is left out', () => {
  expect(render(<RatingBadges rating={only} />).getByLabelText('Metacritic 71 out of 100')).toBeInTheDocument();
  expect(render(<RatingBadges rating={only} showMetacritic={false} />).container).toBeEmptyDOMElement();
});
