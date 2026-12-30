import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToolbarProvider } from '@/components/layout/Toolbar';
import Calendar from './Calendar';
import PersonDetail from './PersonDetail';
import TitleDetail from './TitleDetail';
import TitleConnections from './TitleConnections';

vi.mock('@/contexts/watchlist-context', async () => {
  const { watchlistStub } = await import('@/test/watchlistStub');
  return { useWatchlistContext: () => watchlistStub };
});

// One failed request used to leave these pages with a sentence and no way on
// but reloading the browser.
describe('a page that did not load', () => {
  it.each([
    ['/calendar', /Could not load the calendar/],
    ['/person/5', /Could not load this person/],
    ['/title/movie/5', /Could not load this title/],
    ['/title/movie/5/connections', /Could not load the watch order/],
  ])('%s offers to try again', async (path, message) => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><ToolbarProvider><Routes>
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/person/:id" element={<PersonDetail />} />
        <Route path="/title/:type/:id" element={<TitleDetail />} />
        <Route path="/title/:type/:id/connections" element={<TitleConnections />} />
      </Routes></ToolbarProvider></MemoryRouter></QueryClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    const before = fetchMock.mock.calls.length;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(fetchMock.mock.calls.length).toBeGreaterThan(before);
    vi.unstubAllGlobals();
  });
});
