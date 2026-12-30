// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { callHandler } from './testHttp';

const GUEST = { id: 5, email: 'guest@spotlight.demo' };
const PERSON = { id: 6, email: 'personal@example.test' };
const users = vi.hoisted(() => ({
  getUserById: vi.fn(), findGuestUserId: vi.fn(), setNotifyWatchlistDrops: vi.fn(), upsertGuestUser: vi.fn(),
}));
const db = vi.hoisted(() => ({ getWatchlistState: vi.fn() }));
vi.mock('./db.js', () => ({ getDb: () => ({}) }));
vi.mock('./usersDb.js', async (original) => ({ ...(await original<typeof import('./usersDb')>()), ...users }));
vi.mock('./watchlistDb.js', async (original) => ({ ...(await original<typeof import('./watchlistDb')>()), ...db }));

const google = vi.hoisted(() => ({ verifyIdToken: vi.fn() }));
vi.mock('google-auth-library', () => ({ OAuth2Client: class { verifyIdToken = google.verifyIdToken; } }));

import handler from '../api/auth';
import watchlist from '../api/watchlist/[...path]';
import { createSessionCookie, __resetGuestLookupForTests } from './auth';

const cookieHeader = (setCookie: string) => ({ cookie: setCookie.split(';')[0] });
const signedIn = (id: number, guest = false) => cookieHeader(createSessionCookie(id, guest));
/** A cookie from before sessions said whether they were the guest. */
function legacyCookie(userId: number) {
  const payload = Buffer.from(JSON.stringify({ userId, iat: Date.now() })).toString('base64url');
  const signature = createHmac('sha256', 'test-secret').update(payload).digest('base64url');
  return { cookie: `spotlight_session=${payload}.${signature}` };
}
const auth = (options = {}) => callHandler(handler, '/api/auth', options);
const state = (headers: Record<string, string>) => callHandler(watchlist, '/api/watchlist/state', { headers });

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'test-secret');
  vi.stubEnv('DEMO_GUEST', '');
  __resetGuestLookupForTests();
  users.getUserById.mockReset().mockImplementation(async (_sql, id) => [GUEST, PERSON].find((u) => u.id === id) ?? null);
  users.findGuestUserId.mockReset().mockResolvedValue(GUEST.id);
  users.setNotifyWatchlistDrops.mockReset().mockResolvedValue(PERSON);
  users.upsertGuestUser.mockReset().mockResolvedValue(GUEST);
  db.getWatchlistState.mockReset().mockResolvedValue({ watchlist: [] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe('guest sessions once demo mode is off', () => {
  it.each([['marked', () => signedIn(GUEST.id, true)], ['legacy', () => legacyCookie(GUEST.id)]])(
    'ends a %s guest cookie everywhere, not only on the session check',
    async (_label, headers) => {
      const res = await auth({ headers: headers() });
      expect(res.json).toEqual({ authenticated: false, user: null });
      expect(res.headers['set-cookie']).toContain('Max-Age=0');
      expect((await state(headers())).status).toBe(401);
      expect(db.getWatchlistState).not.toHaveBeenCalled();
    },
  );

  it('keeps personal accounts signed in, old cookie or new', async () => {
    for (const headers of [signedIn(PERSON.id), legacyCookie(PERSON.id)]) {
      expect((await auth({ headers })).json).toEqual({ authenticated: true, user: PERSON });
      expect((await state(headers)).status).toBe(200);
    }
  });

  it('looks the guest account up once, and never for a new cookie', async () => {
    await state(signedIn(PERSON.id));
    expect(users.findGuestUserId).not.toHaveBeenCalled();
    await state(legacyCookie(PERSON.id));
    await state(legacyCookie(PERSON.id));
    expect(users.findGuestUserId).toHaveBeenCalledTimes(1);
  });
});

describe('guest sessions while demo mode is on', () => {
  beforeEach(() => vi.stubEnv('DEMO_GUEST', '1'));

  it('issues a working session', async () => {
    const res = await auth({ method: 'POST', body: { guest: true } });
    expect(res.status).toBe(200);
    expect((await state(cookieHeader(res.headers['set-cookie']))).status).toBe(200);
  });

  it('cannot turn on email for the shared account', async () => {
    const patch = (id: number) =>
      auth({ method: 'PATCH', headers: signedIn(id, id === GUEST.id), body: { notifyWatchlistDrops: true } });
    expect((await patch(GUEST.id)).status).toBe(403);
    expect(users.setNotifyWatchlistDrops).not.toHaveBeenCalled();
    expect((await patch(PERSON.id)).status).toBe(200);
  });
});

describe('request handling', () => {
  it('only signs in from a JSON request, which another site cannot send without CORS', async () => {
    vi.stubEnv('DEMO_GUEST', '1');
    const res = await auth({ method: 'POST', headers: { 'content-type': 'text/plain' }, body: { guest: true } });
    expect(res.status).toBe(415);
    expect(res.headers['set-cookie']).toBeUndefined();
    const withCharset = { 'content-type': 'application/json; charset=utf-8' };
    expect((await auth({ method: 'POST', headers: withCharset, body: { guest: true } })).status).toBe(200);
  });

  it('answers 400 for a body that is not an object', async () => {
    expect((await auth({ method: 'POST', body: 'null' })).status).toBe(400);
    expect((await auth({ method: 'PATCH', headers: signedIn(PERSON.id), body: 'null' })).status).toBe(400);
  });

  it('answers JSON rather than crashing when the database is down', async () => {
    users.getUserById.mockRejectedValue(new Error('ECONNREFUSED'));
    expect((await auth({ headers: signedIn(PERSON.id) })).status).toBe(500);
    users.findGuestUserId.mockRejectedValue(new Error('ECONNREFUSED'));
    expect((await state(legacyCookie(PERSON.id))).status).toBe(500);
  });

  it('never lets a session response be stored', async () => {
    expect((await auth()).headers['cache-control']).toBe('private, no-store');
  });
});

describe('Google sign-in failures', () => {
  const signIn = () => auth({ method: 'POST', headers: { 'content-type': 'application/json' }, body: { idToken: 'header.payload.signature' } });

  it.each([
    ['a bad token', 'Invalid token signature: header.payload.signature', 401],
    ['Google being unreachable', 'Failed to retrieve verification certificates: network error', 503],
  ])('answers %s for what it is, and never logs the token', async (_label, message, status) => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client');
    google.verifyIdToken.mockRejectedValueOnce(new Error(message));
    expect((await signIn()).status).toBe(status);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain(message.split(':')[0]);
    expect(logged).not.toContain('header.payload');
  });

  it('is a server error when sign-in was never set up', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    expect((await signIn()).status).toBe(500);
  });
});
