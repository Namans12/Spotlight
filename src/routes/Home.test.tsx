import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToolbarProvider, ToolbarOutlet } from '@/components/layout/Toolbar';
import Home from './Home';
import type { CalendarEntryDTO } from '../../shared/types/calendar';
import type { ReleaseItemDTO, DigestResponse } from '../../shared/types/release';

vi.mock('@/lib/api', () => ({ fetchDigest: vi.fn(), fetchCalendarMonth: vi.fn() }));
import { fetchCalendarMonth, fetchDigest } from '@/lib/api';

// SectionBlock -> ProviderGroup -> ReleaseGrid pulls in ratings and the
// watchlist context for every card it renders — stubbed the same way
// Search.test.tsx stubs them, so this exercises Home's own filtering, not
// those network/localStorage-backed hooks.
vi.mock('@/lib/ratings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ratings')>()),
  fetchRatingsBatch: vi.fn().mockResolvedValue({}),
}));
vi.mock('@/lib/seasons', () => ({
  fetchSeasonsBatch: vi.fn().mockResolvedValue({}),
  seasonsKey: (tmdbId: number) => `tv:${tmdbId}`,
}));
vi.mock('@/contexts/watchlist-context', async () => {
  const { watchlistStub } = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => watchlistStub };
});
import { fetchSeasonsBatch } from '@/lib/seasons';

function release(overrides: Partial<ReleaseItemDTO>): ReleaseItemDTO {
  return {
    tmdb_id: 1,
    title: 'Some Film',
    media_type: 'movie',
    language: 'hi',
    release_date: '2026-08-21',
    rating: null,
    popularity: 1,
    overview: '',
    tmdb_url: 'https://example.invalid',
    poster_url: null,
    providers: ['Netflix'],
    ...overrides,
  };
}

function digest(outNowHindi: ReleaseItemDTO[]): DigestResponse {
  return {
    generated_at: '2026-08-21T00:00:00Z',
    region: 'IN',
    out_now: { start: '2026-08-15', end: '2026-08-21', sections: { hindi: outNowHindi, english: [], popular: [] } },
    coming_up: { start: '2026-08-22', end: '2026-08-28', sections: { hindi: [], english: [], popular: [] } },
  };
}

/** Toolbar portals its children into a node ToolbarOutlet provides — without
 * both, FiltersBar (the platform filter included) silently renders nothing. */
function renderHome(initialEntries = ['/']) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <ToolbarProvider>
          <ToolbarOutlet />
          <Home />
        </ToolbarProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(fetchDigest).mockReset();
  vi.mocked(fetchCalendarMonth).mockReset().mockImplementation(async (month) => ({ month, entries: [] }));
  vi.mocked(fetchSeasonsBatch).mockReset().mockResolvedValue({});
});

describe('Home platform filter', () => {
  it('explains when the release window has no stored dates', async () => {
    const empty = digest([]);
    empty.out_now.start = '';
    empty.out_now.end = '';
    vi.mocked(fetchDigest).mockResolvedValue(empty);
    renderHome();
    expect(await screen.findByText('Release window dates unavailable')).toBeInTheDocument();
    expect(screen.getByText('Nothing found for this window yet.')).toBeInTheDocument();
  });
  const items = [
    release({ tmdb_id: 1, title: 'Netflix Show', providers: ['Netflix'] }),
    release({ tmdb_id: 2, title: 'Hulu Show', providers: ['Hulu'] }),
    release({ tmdb_id: 3, title: 'Prime Show', providers: ['Prime Video'] }),
  ];

  it('picking a second platform adds to the filter instead of replacing it, and records both in the URL', async () => {
    vi.mocked(fetchDigest).mockResolvedValue(digest(items));
    const user = userEvent.setup();
    renderHome();

    await screen.findByText('Netflix Show');
    expect(screen.getByText('Hulu Show')).toBeInTheDocument();
    expect(screen.getByText('Prime Show')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /platform/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByText('Netflix'));
    // Multi-select: the menu stays open so a second pick doesn't need reopening.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(within(dialog).getByText('Hulu'));

    expect(screen.getByText('Netflix Show')).toBeInTheDocument();
    expect(screen.getByText('Hulu Show')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Prime Show')).not.toBeInTheDocument());
  });

  it('a deep link with two comma-joined platforms filters to their union on load', async () => {
    vi.mocked(fetchDigest).mockResolvedValue(digest(items));
    renderHome(['/?platform=Netflix,Hulu']);

    await screen.findByText('Netflix Show');
    expect(screen.getByText('Hulu Show')).toBeInTheDocument();
    expect(screen.queryByText('Prime Show')).not.toBeInTheDocument();
  });

  it('the clear button resets to all platforms, not just the last-picked one', async () => {
    vi.mocked(fetchDigest).mockResolvedValue(digest(items));
    const user = userEvent.setup();
    renderHome(['/?platform=Netflix,Hulu']);

    await screen.findByText('Netflix Show');
    expect(screen.queryByText('Prime Show')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /clear platform filter/i }));
    await waitFor(() => expect(screen.getByText('Prime Show')).toBeInTheDocument());
  });
});

describe('Home cards', () => {
  it('say what each title is and when it lands, in one format', async () => {
    vi.mocked(fetchDigest).mockResolvedValue(
      digest([
        release({ tmdb_id: 1668, title: 'Friends', media_type: 'tv', providers: ['Netflix'] }),
        release({ tmdb_id: 550, title: 'Fight Club', media_type: 'movie', providers: ['Netflix'] }),
      ]),
    );
    renderHome();

    expect(await screen.findByText('Friends')).toBeInTheDocument();
    expect(screen.getByText('Show · 21 Aug')).toBeInTheDocument();
    expect(screen.getByText('Movie · 21 Aug')).toBeInTheDocument();
  });
});

it('sets aside titles with no platform and no rating until asked', async () => {
  vi.mocked(fetchDigest).mockResolvedValue(digest([
    release({ tmdb_id: 1, title: 'Known Film' }),
    release({ tmdb_id: 2, title: 'Rated Film', providers: [], rating: 7.1 }),
    release({ tmdb_id: 3, title: 'Nowhere Film', providers: [], rating: 0 }),
  ]));
  renderHome();
  expect(await screen.findByText('Known Film')).toBeInTheDocument();
  expect(screen.getByText('Rated Film')).toBeInTheDocument();
  expect(screen.queryByText('Nowhere Film')).not.toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Show 1 with no platform announced' }));
  expect(screen.getByText('Nowhere Film')).toBeInTheDocument();
});

it('shows every section for a ?section= it does not know', async () => {
  vi.mocked(fetchDigest).mockResolvedValue(digest([release({ title: 'Jawan' })]));
  renderHome(['/?section=nonsense']);
  expect(await screen.findByText('Jawan')).toBeInTheDocument();
});

it('offers a retry when the releases could not load', async () => {
  vi.mocked(fetchDigest).mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(digest([release({ title: 'Jawan' })]));
  renderHome();
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Jawan')).toBeInTheDocument();
});

describe('Home new shows and seasons', () => {
  const show = (overrides: Partial<CalendarEntryDTO>): CalendarEntryDTO => ({
    releaseDate: '2026-08-18', title: 'Returning Show', language: 'en', mediaType: 'tv', kind: 'global_premiere', isTheatrical: false,
    platform: null, platforms: [], region: null, tmdbId: 50, posterUrl: null, rating: null, overview: null, origin: 'tmdb',
    originRegion: null, originReleaseDate: null, prominence: 'main', networks: ['Netflix'], ...overrides,
  });
  const month = (entries: CalendarEntryDTO[]) =>
    vi.mocked(fetchCalendarMonth).mockImplementation(async (m) => ({ month: m, entries: entries.filter((e) => e.releaseDate.startsWith(m)) }));

  it('lists seasons starting in the window and says the dates are worldwide', async () => {
    vi.mocked(fetchDigest).mockResolvedValue(digest([]));
    month([
      show({ seasonPremiere: { season: 3, coverage: 'First airs anywhere', source: 'TMDB', sourceUrl: 'https://www.themoviedb.org/tv/50', checkedAt: '2026-08-01' } }),
      show({ tmdbId: 51, title: 'Next Week Show', releaseDate: '2026-08-25' }),
      show({ tmdbId: 52, title: 'Obscure Show', prominence: 'minor' }),
      show({ tmdbId: 53, title: 'A Film', mediaType: 'movie', kind: 'theatrical' }),
    ]);
    renderHome();
    expect(await screen.findByRole('link', { name: 'Returning Show' })).toHaveAttribute('href', '/title/tv/50');
    expect(screen.getByText('Season 3 · 18 Aug')).toBeInTheDocument();
    expect(screen.getByText('First air dates worldwide')).toBeInTheDocument();
    for (const hidden of ['Next Week Show', 'Obscure Show', 'A Film']) expect(screen.queryByText(hidden)).not.toBeInTheDocument();
    expect(screen.queryByText(/Nothing found for this window/)).not.toBeInTheDocument();
  });

  it('does not save a season date as the show\'s own release date', async () => {
    const { watchlistStub } = await import('@/test/watchlistStub');
    watchlistStub.addToWatchlist.mockClear();
    vi.mocked(fetchDigest).mockResolvedValue(digest([]));
    month([show({ seasonPremiere: { season: 2, coverage: 'First airs anywhere', source: 'TMDB', sourceUrl: 'https://www.themoviedb.org/tv/50', checkedAt: '2026-08-01' } })]);
    renderHome();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Add to Watchlist' }));
    expect(watchlistStub.addToWatchlist).toHaveBeenCalledWith(expect.objectContaining({ id: 50, mediaType: 'tv', releaseDate: '' }));
  });

  it('reads both months when the window crosses a month end', async () => {
    const crossing = digest([]);
    crossing.out_now = { ...crossing.out_now, start: '2026-08-28', end: '2026-09-03' };
    vi.mocked(fetchDigest).mockResolvedValue(crossing);
    month([show({ releaseDate: '2026-08-30' }), show({ tmdbId: 51, title: 'September Show', releaseDate: '2026-09-02' })]);
    renderHome();
    expect(await screen.findByText('Returning Show')).toBeInTheDocument();
    expect(await screen.findByText('September Show')).toBeInTheDocument();
  });

  it('leaves the week alone when the calendar cannot be read', async () => {
    vi.mocked(fetchDigest).mockResolvedValue(digest([release({ title: 'Streaming Film' })]));
    vi.mocked(fetchCalendarMonth).mockRejectedValue(new Error('down'));
    renderHome();
    expect(await screen.findByText('Streaming Film')).toBeInTheDocument();
    expect(screen.queryByText('New shows & seasons')).not.toBeInTheDocument();
  });
});

describe('Home while the shows are on their way', () => {
  it('waits for them before saying there is nothing', async () => {
    vi.mocked(fetchDigest).mockResolvedValue(digest([]));
    let arrive!: () => void;
    vi.mocked(fetchCalendarMonth).mockReturnValue(new Promise((resolve) => { arrive = () => resolve({ month: '2026-08', entries: [] }); }));
    renderHome();
    expect(await screen.findByRole('status', { name: 'Loading new shows' })).toBeInTheDocument();
    expect(screen.queryByText(/Nothing found/)).not.toBeInTheDocument();
    arrive();
    expect(await screen.findByText('Nothing found for this window yet.')).toBeInTheDocument();
  });

  it('offers another try when they cannot be loaded', async () => {
    vi.mocked(fetchDigest).mockResolvedValue(digest([]));
    vi.mocked(fetchCalendarMonth).mockRejectedValue(new Error('down'));
    renderHome();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the new shows');
    vi.mocked(fetchCalendarMonth).mockImplementation(async (month) => ({ month, entries: [] }));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing found for this window yet.')).toBeInTheDocument();
  });

  it('blames the filters when it is the filters', async () => {
    vi.mocked(fetchDigest).mockResolvedValue(digest([release({})]));
    renderHome(['/?section=english']);
    expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument();
  });
});
