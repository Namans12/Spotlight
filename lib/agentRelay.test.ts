// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import handler from '../api/agent-relay';
import { __resetRateLimitForTests } from './rateLimit';

// Over a real socket: whether an oversized upload gets its 413, or a reset
// connection, is not something a stand-in request can show.
const realFetch = globalThis.fetch;
let server: http.Server;
let url = '';

beforeAll(async () => {
  server = http.createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/agent-relay`;
});
afterAll(() => {
  vi.unstubAllGlobals();
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  __resetRateLimitForTests();
  vi.stubGlobal('fetch', vi.fn());
});

const send = (body: string) => realFetch(url, { method: 'POST', body });

it('answers 413 for an oversized body', async () => {
  const res = await send(JSON.stringify({ apiKey: 'k', messages: ['x'.repeat(1_500_000)] }));
  expect(res.status).toBe(413);
});

it('answers 400 for a body that is not an object', async () => {
  expect((await send('null')).status).toBe(400);
});

it('answers 502 when the provider stalls partway through its reply', async () => {
  const stalled = new ReadableStream({ start: (c) => c.error(new Error('timed out')) });
  vi.mocked(fetch).mockResolvedValue(new Response(stalled));
  const res = await send(JSON.stringify({ apiKey: 'k', messages: [] }));
  expect(res.status).toBe(502);
  expect((await res.json()).error).toContain('openai');
});
