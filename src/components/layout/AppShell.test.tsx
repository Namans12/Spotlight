import { lazy, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { RouteErrorBoundary } from '@/components/system/RouteErrorBoundary';
import { TooltipProvider } from '@/components/ui/tooltip';
import { resetWatchlistStub } from '@/test/watchlistStub';
import { AppShell } from './AppShell';

vi.mock('@/contexts/watchlist-context', async () => {
  const { watchlistStub } = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => watchlistStub };
});

const auth = {
  isAuthenticated: true,
  user: { id: 1, email: 'a@example.test', displayName: 'Asha', avatarUrl: null, notifyWatchlistDrops: false },
  logout: { mutate: vi.fn() },
  setNotifyWatchlistDrops: { mutate: vi.fn(), isPending: false },
};
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));

let shellMounts = 0;
function CountedShell() {
  useEffect(() => { shellMounts++; }, []);
  return <AppShell />;
}
const Slow = lazy(() => new Promise<{ default: () => JSX.Element }>(() => {}));
function Broken(): never { throw new Error('kaboom'); }
function Back() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>go back</button>;
}

function renderApp(path = '/browse') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[path]}>
          <RouteErrorBoundary>
            <Routes>
              <Route element={<CountedShell />}>
                <Route path="/browse" element={<Link to="/title/movie/1">open title</Link>} />
                <Route path="/title/:type/:id" element={<Back />} />
                <Route path="/calendar" element={<p>calendar page</p>} />
                <Route path="/duel" element={<Slow />} />
                <Route path="/tonight" element={<Broken />} />
                <Route path="/list/watchlist" element={<p>my list</p>} />
              </Route>
            </Routes>
          </RouteErrorBoundary>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const canonical = () => document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
const ogUrl = () => document.head.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content;
const sidebarLink = (name: string) => screen.getAllByRole('link', { name })[0];

beforeEach(() => {
  window.localStorage.clear();
  shellMounts = 0;
  resetWatchlistStub();
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width'), addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('scrollTo', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe('moving between pages', () => {
  it('keeps the shell, and the focus in it', async () => {
    const user = userEvent.setup();
    renderApp();
    const link = sidebarLink('Calendar');
    link.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('calendar page')).toBeInTheDocument();
    expect(shellMounts).toBe(1);
    expect(link).toHaveFocus();
  });

  it('keeps the navigation on screen while a page loads or when it breaks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp('/duel');
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(sidebarLink('Calendar')).toBeVisible();

    await user.click(sidebarLink('Tonight'));
    expect(await screen.findByText(/Something broke on this page/)).toBeInTheDocument();
    // One broken page must not follow the reader to the next.
    await user.click(sidebarLink('Calendar'));
    expect(screen.getByText('calendar page')).toBeInTheDocument();
    vi.mocked(console.error).mockRestore();
  });

  it('starts a new page at the top, and leaves Back to the browser', async () => {
    const user = userEvent.setup();
    renderApp();
    vi.mocked(window.scrollTo).mockClear();
    await user.click(screen.getByText('open title'));
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    await user.click(screen.getByText('go back'));
    expect(screen.getByText('open title')).toBeInTheDocument();
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
  });

  it('points shared links at the page on screen, not the one before it', async () => {
    const user = userEvent.setup();
    renderApp();
    expect(canonical()).toBe('http://localhost:3000/browse');
    await user.click(screen.getByText('open title'));
    expect(canonical()).toBe('http://localhost:3000/title/movie/1');
    expect(ogUrl()).toBe('http://localhost:3000/title/movie/1');
    await user.click(sidebarLink('Calendar'));
    expect(canonical()).toBe('http://localhost:3000/calendar');
    expect(document.title).toMatch(/Release calendar/);
    expect(document.head.querySelector<HTMLMetaElement>('meta[name="description"]')?.content).toMatch(/month by month/);
  });
});

describe('the sidebar', () => {
  it('hides from its own button and comes back from the logo', async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    expect(screen.queryByRole('button', { name: 'Hide sidebar' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Expand sidebar' })[0]);
    expect(screen.getByRole('button', { name: 'Hide sidebar' })).toBeInTheDocument();
  });

  it('folds a group away, remembers it, and still shows every page when narrow', async () => {
    const user = userEvent.setup();
    const view = renderApp();
    const pages = () => screen.getByRole('navigation', { name: 'Pages' });
    await user.click(screen.getByRole('button', { name: 'My Library' }));
    expect(within(pages()).queryByRole('link', { name: /Watchlist/ })).not.toBeInTheDocument();
    expect(within(pages()).getByRole('link', { name: 'Home' })).toBeInTheDocument();
    view.unmount();
    renderApp();
    expect(screen.getByRole('button', { name: 'My Library' })).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    expect(within(pages()).getByRole('link', { name: /Watchlist/ })).toBeInTheDocument();
  });

  it('does not scroll the page behind it', () => {
    renderApp();
    const pages = screen.getByRole('navigation', { name: 'Pages' });
    const wheel = () => { const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 }); pages.dispatchEvent(event); return event; };
    expect(wheel().defaultPrevented).toBe(true);
    // A list long enough to scroll keeps its own scrolling.
    Object.defineProperty(pages, 'scrollHeight', { configurable: true, value: 900 });
    Object.defineProperty(pages, 'clientHeight', { configurable: true, value: 300 });
    expect(wheel().defaultPrevented).toBe(false);
  });
});

describe('the top bar', () => {
  it('offers Movies/Shows only where it changes something', () => {
    const view = renderApp('/browse');
    expect(screen.getAllByRole('tablist', { name: 'Media type' }).length).toBeGreaterThan(0);
    view.unmount();
    renderApp('/list/watchlist');
    expect(screen.queryByRole('tablist', { name: 'Media type' })).not.toBeInTheDocument();
  });

  it('closes the account menu on Escape and hands focus back', async () => {
    const user = userEvent.setup();
    renderApp();
    const button = screen.getByRole('button', { name: 'Account menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    screen.getByRole('checkbox').focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: /Sign out/ })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });
});

describe('blocked storage', () => {
  it('still renders the app', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });
    try {
      renderApp('/calendar');
      await act(async () => {});
      await waitFor(() => expect(screen.getByText('calendar page')).toBeInTheDocument());
    } finally {
      Object.defineProperty(window, 'localStorage', descriptor);
    }
  });
});
