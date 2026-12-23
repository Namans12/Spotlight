import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRouter, dispatch, type Handler } from "./router.js";

let server: Server | null = null;
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = null;
});

/** Sends the request target exactly as given (fetch would normalise it) and returns the raw response. */
async function raw(target: string, handler: Handler): Promise<string> {
  const route = createRouter({ "GET /ok": handler });
  server = createServer((req, res) => { void dispatch(route, req, res); });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return new Promise((resolve, reject) => {
    const socket = connect((server!.address() as AddressInfo).port, "127.0.0.1", () => {
      socket.write(`GET ${target} HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n`);
    });
    let out = "";
    socket.on("data", (d) => { out += d; }).on("end", () => resolve(out)).on("error", reject);
  });
}

const ok: Handler = async (_req, res, url) => { res.writeHead(200); res.end(`${url.host} ${url.searchParams.get("a")}`); };

describe("dispatch", () => {
  it("routes on the path and query against a fixed host", async () => {
    expect(await raw("/ok?a=1", ok)).toMatch(/^HTTP\/1\.1 200 [\s\S]*pulse\.local 1$/m);
  });
  it.each(["//", "http://[", "//a:b"])("answers 400 bad_request to a target that is not a URL (%s), without logging a crash", async (target) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await raw(target, ok);
    expect(res).toMatch(/^HTTP\/1\.1 400 /);
    expect(res).toContain('{"error":"bad_request"}');
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
  it("answers 500 without details when a handler throws, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await raw("/ok", async () => { throw new Error("secret detail"); });
    expect(res).toMatch(/^HTTP\/1\.1 500 /);
    expect(res).toContain('{"error":"internal_error"}');
    expect(res).not.toContain("secret detail");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
