import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const auth = vi.hoisted(() => ({ isAuthenticated: false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));

import { useRelations } from './useRelations';

const answer = (title: string) => ({
  mustWatch: { before: [], after: [] }, canWatch: [], origin: { title, posterUrl: null, releaseDate: null }, depth: 1, hasMore: false,
});
const requested = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url));

beforeEach(() => {
  auth.isAuthenticated = false;
  vi.stubGlobal('fetch', vi.fn(async (url) =>
    new Response(JSON.stringify(answer(String(url).includes('viewer') ? 'personal' : 'shared')), {
      headers: { 'content-type': 'application/json' },
    }),
  ));
});
afterEach(() => vi.unstubAllGlobals());

it('asks for a personal answer once signed in, keeping the shared one on screen meanwhile', async () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(() => useRelations('movie', 10), { wrapper });
  await waitFor(() => expect(result.current.data?.origin?.title).toBe('shared'));
  expect(requested()).toEqual(['/api/relations?type=movie&id=10&depth=1']);

  auth.isAuthenticated = true;
  rerender();
  expect(result.current.isLoading).toBe(false);
  expect(result.current.data?.origin?.title).toBe('shared');
  await waitFor(() => expect(result.current.data?.origin?.title).toBe('personal'));
  expect(requested()[1]).toBe('/api/relations?type=movie&id=10&depth=1&viewer=me');
});

it('does not show one title\'s relations while another loads', async () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(({ id }) => useRelations('movie', id), { wrapper, initialProps: { id: 10 } });
  await waitFor(() => expect(result.current.data).toBeTruthy());
  rerender({ id: 11 });
  expect(result.current.data).toBeUndefined();
});
