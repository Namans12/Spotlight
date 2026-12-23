// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { callHandler } from './testHttp';

const dispatch = vi.hoisted(() => ({ claimRefreshDispatch: vi.fn(), markRefreshDispatched: vi.fn() }));
vi.mock('./db.js', () => ({ getDb: () => ({}) }));
vi.mock('./auth.js', () => ({ requireUserId: async () => 7 }));
vi.mock('./refreshDispatchDb.js', async (original) => ({
  ...(await original<typeof import('./refreshDispatchDb')>()),
  ...dispatch,
}));

import handler from '../api/releases-refresh';

const refresh = () => callHandler(handler, '/api/releases-refresh', { method: 'POST' });

beforeEach(() => {
  vi.stubEnv('GITHUB_DISPATCH_TOKEN', 'token');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  dispatch.claimRefreshDispatch.mockReset().mockResolvedValue({ allowed: true, dispatchId: 11 });
  dispatch.markRefreshDispatched.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('counts a refresh against the quota only once GitHub accepted it', async () => {
  expect((await refresh()).status).toBe(202);
  expect(dispatch.markRefreshDispatched).toHaveBeenCalledWith({}, 11);

  dispatch.markRefreshDispatched.mockClear();
  vi.mocked(fetch).mockResolvedValue(new Response('no', { status: 500 }));
  expect((await refresh()).status).toBe(502);
  expect(dispatch.markRefreshDispatched).not.toHaveBeenCalled();
});

it('does not contact GitHub when the claim is refused', async () => {
  dispatch.claimRefreshDispatch.mockResolvedValue({ allowed: false, retryAfterSeconds: 60, reason: 'wait' });
  const res = await refresh();
  expect(res.status).toBe(429);
  expect(res.headers['retry-after']).toBe('60');
  expect(fetch).not.toHaveBeenCalled();
});

it('answers JSON when the database is down', async () => {
  dispatch.claimRefreshDispatch.mockRejectedValue(new Error('ECONNREFUSED'));
  expect((await refresh()).json).toEqual({ error: 'could not queue a refresh' });
});
