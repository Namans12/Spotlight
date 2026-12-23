import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';

// The real routes and providers with only the network replaced, for what
// depends on how App puts them together.

const detail = (id: number) => ({
  id, mediaType: 'movie', title: `Film ${id}`, overview: '', posterPath: null, posterUrl: null, backdropPath: null, backdropUrl: null,
  releaseDate: '2020-01-01', rating: null, runtime: null, genres: [], providers: [], availability: [], tmdbUrl: 'https://example.test',
  originalLanguage: 'en', numberOfSeasons: null, numberOfEpisodes: null, seasons: [], tagline: null, status: null,
  certification: null, budget: null, revenue: null, logoPath: null, trailer: null,
});
const suggestion = (id: number) => ({
  id, title: `Film ${id}`, mediaType: 'movie', posterPath: null, backdropPath: null, overview: '', releaseDate: '2020-01-01', voteAverage: 0, originalLanguage: 'en',
});

function answer(url: string): unknown {
  const { pathname, searchParams } = new URL(url, 'http://localhost');
  const id = Number(searchParams.get('id'));
  if (pathname === '/api/auth') return { authenticated: false, user: null };
  if (pathname === '/api/tmdb/detail') return detail(id);
  if (pathname === '/api/tmdb/you-may-also-like') return [suggestion(id + 1)];
  if (pathname === '/api/tmdb/credits') return { cast: [], directors: [] };
  if (pathname === '/api/tmdb/providers-batch') return { providers: {}, runtimes: {}, genres: {} };
  return null;
}

beforeEach(() => {
  sessionStorage.setItem('spotlight:intro-seen', '1');
  window.history.replaceState(null, '', '/title/movie/1');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(answer(url)))));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width'), addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('scrollTo', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

it('opens each title fresh, at the top, with the same shell around it', async () => {
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole('heading', { name: 'Film 1' }, { timeout: 5000 });
  const shell = screen.getByRole('main');
  const suggested = await screen.findByRole('link', { name: 'Film 2' });

  // Hide the row here; the next title must not inherit that.
  await user.click(screen.getByRole('button', { name: /You may also like/ }));
  expect(suggested).not.toBeInTheDocument();
  act(() => {
    window.history.pushState(null, '', '/title/movie/5');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

  await screen.findByRole('heading', { name: 'Film 5' });
  const link = await screen.findByRole('link', { name: 'Film 6' });
  expect(window.scrollTo).not.toHaveBeenCalled();

  await user.click(link);
  await screen.findByRole('heading', { name: 'Film 6' });
  expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  expect(screen.getByRole('main')).toBe(shell);
  await waitFor(() => expect(document.title).toMatch(/^Film 6/));
}, 15000);
