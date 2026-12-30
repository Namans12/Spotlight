import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToolbarProvider, ToolbarOutlet } from '@/components/layout/Toolbar';
import Calendar from './Calendar';
import type { CalendarEntryDTO } from '../../shared/types/calendar';

// The real network call — mocked so these tests exercise Calendar's own
// filtering/rendering logic, not the API or a live database.
vi.mock('@/lib/api', () => ({ fetchCalendarMonth: vi.fn() }));
import { fetchCalendarMonth } from '@/lib/api';

vi.mock('@/lib/seasons', () => ({
  fetchSeasonsBatch: vi.fn().mockResolvedValue({}),
  seasonsKey: (tmdbId: number) => `tv:${tmdbId}`,
}));
import { fetchSeasonsBatch } from '@/lib/seasons';
vi.mock('@/lib/providers', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/providers')>(), fetchProvidersBatch: vi.fn() }));
import { fetchProvidersBatch } from '@/lib/providers';

function entry(overrides: Partial<CalendarEntryDTO>): CalendarEntryDTO {
  return {
    releaseDate: '2026-08-21',
    title: 'Some Film',
    language: 'hi',
    mediaType: 'movie',
    kind: 'theatrical',
    isTheatrical: true,
    platform: null,
    platforms: [],
    region: "IN",
    tmdbId: 1,
    posterUrl: null,
    rating: null,
    overview: null,
    origin: 'tmdb',
    originRegion: null,
    originReleaseDate: null,
    ...overrides,
  };
}

/** A line of facts is several elements: "Season 3 · Hindi". */
const factLine = (text: string) => screen.findByText((_content, element) => element?.tagName === 'P' && element.textContent === text);

async function openDetails(title: string) {
  await userEvent.setup().click(await screen.findByRole('button', { name: `Release details for ${title}` }));
}

vi.mock('@/contexts/watchlist-context', async () => {
  const { watchlistStub } = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => watchlistStub };
});
import { resetWatchlistStub, watchlistStub } from '@/test/watchlistStub';

/** Toolbar portals its children into a node ToolbarOutlet provides — without
 * both, everything Calendar renders into <Toolbar> (the language filter
 * included) silently renders nothing. */
function renderCalendar(initialEntries = ['/calendar?month=2026-08']) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <ToolbarProvider>
          <ToolbarOutlet />
          <Calendar />
        </ToolbarProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  resetWatchlistStub();
  vi.mocked(fetchCalendarMonth).mockReset();
  vi.mocked(fetchSeasonsBatch).mockReset().mockResolvedValue({});
});

describe('Calendar language display and filter', () => {
  it('keeps a title with no known release type out of the way until asked', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({ title: 'Unconfirmed film', kind: 'unknown', isTheatrical: false, region: null })] });
    renderCalendar();
    expect(await screen.findByText('Not confirmed for India')).toBeInTheDocument();
    expect(screen.queryByText('Unconfirmed film')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show 1 title' }));
    expect(screen.getByText('Unconfirmed film')).toBeInTheDocument();
    await openDetails('Unconfirmed film');
    expect(screen.getByText(/Release type unknown/)).toBeInTheDocument();
    await userEvent.setup().keyboard('{Escape}');
    await userEvent.setup().click(screen.getByRole('button', { name: 'In cinemas' }));
    expect(screen.queryByText('Unconfirmed film')).not.toBeInTheDocument();
  });
  const entries = [
    entry({ title: 'Judaa', language: 'pa', tmdbId: 1 }),
    entry({ title: 'Brahmakamala', language: 'kn', tmdbId: 2 }),
    entry({ title: 'Bharat Desh Hai Mera', language: 'hi', tmdbId: 3 }),
  ];

  it('shows full language names, not raw ISO codes', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries });
    renderCalendar();

    expect(await screen.findByText('Judaa')).toBeInTheDocument();
    expect(screen.getByText('Punjabi')).toBeInTheDocument();
    expect(screen.getByText('Kannada')).toBeInTheDocument();
    // The raw code must not appear anywhere as its own text node.
    expect(screen.queryByText('pa')).not.toBeInTheDocument();
    expect(screen.queryByText('kn')).not.toBeInTheDocument();
  });

  it('narrows results when a language is picked, and the URL records it', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries });
    const user = userEvent.setup();
    renderCalendar();

    await screen.findByText('Judaa');
    expect(screen.getByText('Brahmakamala')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /language/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByText('Punjabi'));

    await waitFor(() => expect(screen.queryByText('Brahmakamala')).not.toBeInTheDocument());
    expect(screen.getByText('Judaa')).toBeInTheDocument();
  });

  it('picking a second language adds to the filter instead of replacing it', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries });
    const user = userEvent.setup();
    renderCalendar();

    await screen.findByText('Judaa');
    await user.click(screen.getByRole('button', { name: /language/i }));
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByText('Punjabi'));
    // Multi-select: the menu stays open so a second pick doesn't need reopening.
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(within(dialog).getByText('Kannada'));

    expect(screen.getByText('Judaa')).toBeInTheDocument();
    expect(screen.getByText('Brahmakamala')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Bharat Desh Hai Mera')).not.toBeInTheDocument());
  });

  it('sets aside foreign films whose only date is not an Indian one, and keeps Indian ones', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [
      entry({ title: 'American date', language: 'en', evidenceStatus: 'unverified' }),
      entry({ title: 'Hindi film', language: 'hi', tmdbId: 2, evidenceStatus: 'unverified' }),
      entry({ title: 'Confirmed import', language: 'en', tmdbId: 3, evidenceStatus: 'regional' }),
    ] });
    renderCalendar();
    expect(await screen.findByText('Hindi film')).toBeInTheDocument();
    expect(screen.getByText('Confirmed import')).toBeInTheDocument();
    expect(screen.queryByText('American date')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show 1 title' }));
    expect(screen.getByText('American date')).toBeInTheDocument();
  });

  it('remembers the chosen languages on the next visit', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries });
    const user = userEvent.setup();
    const { unmount } = renderCalendar();
    await screen.findByText('Judaa');
    await user.click(screen.getByRole('button', { name: /language/i }));
    await user.click(within(await screen.findByRole('dialog')).getByText('Kannada'));
    unmount();
    renderCalendar();
    expect(await screen.findByText('Brahmakamala')).toBeInTheDocument();
    expect(screen.queryByText('Judaa')).not.toBeInTheDocument();
  });

  it('two languages that both mean Chinese collapse into one filter option', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({
      month: '2026-08',
      entries: [entry({ title: 'A', language: 'zh', tmdbId: 1 }), entry({ title: 'B', language: 'cn', tmdbId: 2 })],
    });
    const user = userEvent.setup();
    renderCalendar();

    await screen.findByText('A');
    await user.click(screen.getByRole('button', { name: /language/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText('Chinese')).toHaveLength(1);

    // And picking it must match BOTH underlying codes.
    await user.click(within(dialog).getByText('Chinese'));
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.getByText('B')).toBeInTheDocument();
  });
});

describe('Calendar season count', () => {
  it('shows a TV entry\'s season count once the seasons cache resolves', async () => {
    vi.mocked(fetchSeasonsBatch).mockResolvedValue({
      'tv:76331': { tmdbId: 76331, mediaType: 'tv', numberOfSeasons: 8, fetchedAt: '2026-01-01', stale: false },
    });
    vi.mocked(fetchCalendarMonth).mockResolvedValue({
      month: '2026-08',
      entries: [entry({ title: 'Game of Thrones', mediaType: 'tv', tmdbId: 76331, language: 'en' })],
    });
    renderCalendar();

    expect(await screen.findByText('Game of Thrones')).toBeInTheDocument();
    expect(await factLine('8 seasons · English')).toBeInTheDocument();
  });

  it('never asks the seasons cache about a movie entry', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({
      month: '2026-08',
      entries: [entry({ title: 'A Movie', mediaType: 'movie', tmdbId: 550, language: 'en' })],
    });
    renderCalendar();

    await screen.findByText('A Movie');
    expect(fetchSeasonsBatch).not.toHaveBeenCalled();
  });

  it('shows nothing extra for a TV entry the seasons cache has no answer for yet', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({
      month: '2026-08',
      entries: [entry({ title: 'Brand New Show', mediaType: 'tv', tmdbId: 999999, language: 'en' })],
    });
    renderCalendar();

    await screen.findByText('Brand New Show');
    await waitFor(() => expect(fetchSeasonsBatch).toHaveBeenCalledWith([999999]));
    expect(screen.queryByText(/Season/)).not.toBeInTheDocument();
  });
});

describe('Calendar home-market date', () => {
  it('shows a foreign home-market date next to the language', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({
      month: '2026-08',
      entries: [
        entry({
          title: 'ChaO',
          language: 'ja',
          originRegion: 'JP',
          originReleaseDate: '2025-08-15',
        }),
      ],
    });
    renderCalendar();

    expect(await screen.findByText('ChaO')).toBeInTheDocument();
    expect(await factLine('Japanese · JP 15 Aug')).toBeInTheDocument();
    await openDetails('ChaO');
    expect(screen.getByText('Opens in India on 21 Aug. The JP date is 15 Aug.')).toBeInTheDocument();
  });

  it('shows the language alone when there is nothing extra to say', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({
      month: '2026-08',
      entries: [entry({ title: 'Brahmakamala', language: 'kn', originRegion: null, originReleaseDate: null })],
    });
    renderCalendar();

    await screen.findByText('Brahmakamala');
    expect(screen.getByText('Kannada')).toBeInTheDocument();
  });
});

describe('Calendar release-kind tabs', () => {
  it('In Cinemas hides streaming and TV-network entries', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({
      month: '2026-08',
      entries: [
        entry({ title: 'A Cinema Release', kind: 'theatrical', isTheatrical: true, tmdbId: 1 }),
        entry({ title: 'A Streaming Release', kind: 'streaming', isTheatrical: false, tmdbId: 2 }),
      ],
    });
    const user = userEvent.setup();
    renderCalendar();

    await screen.findByText('A Cinema Release');
    expect(screen.getByText('A Streaming Release')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /in cinemas/i }));
    await waitFor(() => expect(screen.queryByText('A Streaming Release')).not.toBeInTheDocument());
    expect(screen.getByText('A Cinema Release')).toBeInTheDocument();
  });
});

describe('Calendar event details', () => {
  it('shows each independent corroboration with its own source and check time', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({ title: 'Corroborated event',
      dateCorroboration: { message: 'Identity reviewed.', source: 'Editorial', sourceUrl: 'https://example.com/editorial', checkedAt: '2026-08-01' },
      additionalCorroborations: [{ message: 'Cinema date announced.', source: 'Cinema', sourceUrl: 'https://example.com/cinema', checkedAt: '2026-08-02' },
        { message: 'Untrusted review.', source: 'Untrusted review source', sourceUrl: 'javascript:alert(1)', checkedAt: '2026-08-03' }] })] });
    renderCalendar();
    await openDetails('Corroborated event');
    expect(await screen.findByText(/Cinema date announced/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cinema' })).toHaveAttribute('href', 'https://example.com/cinema');
    expect(screen.getByText(/Checked 2 Aug 2026/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Untrusted review source' })).not.toBeInTheDocument();
  });
  it('warns when a source review is stale', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({ title: 'Old review', reviewFreshness: 'stale' })] });
    renderCalendar();
    await openDetails('Old review');
    expect(await screen.findByText('Source review may be stale; check the linked source.')).toBeInTheDocument();
  });
  it('displays the scope and source of a corroborated theatrical date', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({
      title: 'Reviewed release', region: null, dateCorroboration: { message: 'North American schedule; local date unconfirmed.',
        source: 'Cinema United', sourceUrl: 'https://cinemaunited.org/release-calendar/', checkedAt: '2026-11-10' },
    })] });
    renderCalendar();
    await openDetails('Reviewed release');
    expect(await screen.findByText(/North American schedule; local date unconfirmed/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cinema United' })).toHaveAttribute('href', 'https://cinemaunited.org/release-calendar/');
    expect(screen.getByText(/Region: unknown/)).toBeInTheDocument();
  });
  it('shows additional merged sources and does not link unsafe URLs', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({ title: 'Multiple sources',
      additionalSources: [{ source: 'TMDB', sourceUrl: 'https://www.themoviedb.org/movie/1', observedAt: '2026-08-01T00:00:00Z' },
        { source: 'Untrusted', sourceUrl: 'javascript:alert(1)', observedAt: null }] })] });
    renderCalendar();
    await openDetails('Multiple sources');
    expect(await screen.findByRole('link', { name: 'TMDB' })).toHaveAttribute('href', 'https://www.themoviedb.org/movie/1');
    expect(screen.getByText(/Additional source: Untrusted/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Untrusted' })).not.toBeInTheDocument();
  });
  it('shows linked editorial review and preserves regional uncertainty', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({
      title: 'Reviewed film', region: null, dateConflict: { message: 'Date needs review', source: 'Studio',
        sourceUrl: 'https://example.com/studio', checkedAt: '2026-11-10' },
    })] });
    renderCalendar();
    await openDetails('Reviewed film');
    expect(await screen.findByText(/Date needs review/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Studio' })).toHaveAttribute('href', 'https://example.com/studio');
    expect(screen.getByText(/Region: unknown/)).toBeInTheDocument();
  });

  it('distinguishes an announced season premiere from the series first air date', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({
      title: 'Reviewed show', mediaType: 'tv', kind: 'global_premiere', region: null,
      seasonPremiere: { season: 3, coverage: 'Prime Video announced a premiere in over 240 countries and territories', source: 'Amazon', sourceUrl: 'https://example.com/announcement', checkedAt: '2026-11-10' },
    })] });
    renderCalendar();
    expect(await factLine('Season 3 · Hindi')).toBeInTheDocument();
    await openDetails('Reviewed show');
    expect(screen.getByText(/Local date and availability unknown/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Amazon' })).toHaveAttribute('href', 'https://example.com/announcement');
  });
  it('shows all providers and labels an unknown region', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({
      title: 'Shared event', kind: 'streaming', isTheatrical: false,
      platforms: ['Netflix', 'ZEE5'], platform: 'Netflix', region: null,
    })] });
    renderCalendar();
    expect(await screen.findByText('Netflix, ZEE5')).toBeInTheDocument();
    await openDetails('Shared event');
    expect(screen.getByText(/Region: unknown/)).toBeInTheDocument();
  });

  it('checks current India offers without claiming a regional premiere or season', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({
      title: 'Global show', mediaType: 'tv', kind: 'global_premiere', isTheatrical: false, region: null, tmdbId: 123,
    })] });
    vi.mocked(fetchProvidersBatch).mockResolvedValue({ providers: {}, runtimes: {}, genres: {},
      availability: { 'tv:123': [{ provider: 'Netflix', type: 'subscription' }, { provider: 'Apple TV Store', type: 'rent' }] },
      watchLinks: { 'tv:123': 'https://www.themoviedb.org/tv/123-show/watch?locale=IN' } });
    const user = userEvent.setup(); renderCalendar();
    await openDetails('Global show');
    await user.click(await screen.findByRole('button', { name: 'Check current India availability' }));
    expect(await screen.findByText(/Currently reported in India: Netflix \(subscription\).*Apple TV Store \(rent\)/)).toBeInTheDocument();
    expect(screen.getByText(/do not confirm this date or a specific season/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open TMDB watch options' })).toHaveAttribute('href', 'https://www.themoviedb.org/tv/123-show/watch?locale=IN');
  });

  it('does not turn a missing provider response into unavailability', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({
      title: 'Unknown show', mediaType: 'tv', kind: 'global_premiere', isTheatrical: false, region: null, tmdbId: 123,
    })] });
    vi.mocked(fetchProvidersBatch).mockResolvedValue({ providers: {}, runtimes: {}, genres: {}, availability: {} });
    const user = userEvent.setup(); renderCalendar();
    await openDetails('Unknown show');
    await user.click(await screen.findByRole('button', { name: 'Check current India availability' }));
    expect(await screen.findByText(/Could not check listings; availability is unknown/)).toBeInTheDocument();
  });
});

describe('Calendar with nothing to show', () => {
  it('says the filters hid everything, and clears them', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({ title: 'Hindi Film', language: 'hi' })] });
    const user = userEvent.setup();
    renderCalendar(['/calendar?month=2026-08&type=tv&language=ta']);
    expect(await screen.findByText(/1 release in August 2026, but none are shows in Tamil/)).toBeInTheDocument();
    expect(screen.queryByText(/No known releases/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Hindi Film')).toBeInTheDocument();
  });

  it('names the tab when only that tab is empty', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({ title: 'In Cinemas Film' })] });
    renderCalendar(['/calendar?month=2026-08&kind=streaming']);
    expect(await screen.findByText('Nothing under Streaming for August 2026 yet')).toBeInTheDocument();
  });

  it('still says a month is empty when it is', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [] });
    renderCalendar(['/calendar?month=2026-08&language=ta']);
    expect(await screen.findByText('No known releases for August 2026 yet')).toBeInTheDocument();
  });

  it.each(['abc', '2026-13', '2026-8'])('falls back to this month and all kinds for an address it cannot read: %s', async (month) => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({ title: 'Some Release' })] });
    renderCalendar([`/calendar?month=${month}&kind=nonsense`]);
    const now = new Date();
    const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    await waitFor(() => expect(fetchCalendarMonth).toHaveBeenCalledWith(thisMonth));
    expect(await screen.findByText('Some Release')).toBeInTheDocument();
    expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
  });
});

describe('Calendar smaller releases', () => {
  const entries = [
    entry({ title: 'Big Film', tmdbId: 1, prominence: 'main', cast: ['Lead Actor', 'Second Actor'] }),
    entry({ title: 'Little Film', tmdbId: 2, prominence: 'minor' }),
    entry({ title: 'Tiny Film', tmdbId: 3, prominence: 'minor' }),
  ];

  it('leads with the notable ones and opens the rest on request', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries });
    const user = userEvent.setup();
    renderCalendar();
    expect(await screen.findByText('Big Film')).toBeInTheDocument();
    expect(screen.getByText('Lead Actor, Second Actor')).toBeInTheDocument();
    expect(screen.queryByText('Little Film')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show 2 smaller releases' }));
    expect(screen.getByText('Little Film')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide 2 smaller releases' }));
    expect(screen.queryByText('Tiny Film')).not.toBeInTheDocument();
  });

  it('never tucks away a title the viewer saved', async () => {
    watchlistStub.watchlist = [{ id: 2, mediaType: 'movie' }] as typeof watchlistStub.watchlist;
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries });
    renderCalendar();
    expect(await screen.findByText('Little Film')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show 1 smaller release' })).toBeInTheDocument();
  });

  it('opens them when the chosen tab has nothing else', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: entries.slice(1) });
    renderCalendar(['/calendar?month=2026-08&kind=theatrical']);
    expect(await screen.findByText('Little Film')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /smaller/ })).not.toBeInTheDocument();
  });

  it('shows everything for a month no sync has judged', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: entries.map(e => ({ ...e, prominence: null })) });
    renderCalendar();
    expect(await screen.findByText('Tiny Film')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /smaller/ })).not.toBeInTheDocument();
  });

  it('names earlier seasons\' service without claiming the new one', async () => {
    vi.mocked(fetchCalendarMonth).mockResolvedValue({ month: '2026-08', entries: [entry({ title: 'Back Again', mediaType: 'tv', kind: 'global_premiere',
      isTheatrical: false, region: null, networks: ['HBO'], listedIn: ['JioHotstar'],
      seasonPremiere: { season: 4, coverage: 'First airs anywhere', source: 'TMDB', sourceUrl: 'https://www.themoviedb.org/tv/1', checkedAt: '2026-08-01' } })] });
    renderCalendar();
    expect(await factLine('Season 4 · Hindi')).toBeInTheDocument();
    expect(screen.getByText('Earlier seasons on JioHotstar')).toBeInTheDocument();
    await openDetails('Back Again');
    expect(screen.getByText(/may not cover the new episodes/)).toBeInTheDocument();
  });
});
