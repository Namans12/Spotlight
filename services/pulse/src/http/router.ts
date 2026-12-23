import type { IncomingMessage, ServerResponse } from "node:http";

export type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

/** Dispatches on an exact "METHOD /path" key. A table lookup rather than a
 *  framework: the service has a handful of fixed routes and no path
 *  parameters, so there is nothing a routing library would add. */
export function createRouter(routes: Record<string, Handler>): Handler {
  // Object.hasOwn rather than `routes[key]`, so a request for "GET /constructor"
  // cannot resolve to something inherited from Object.prototype.
  return async (req, res, url) => {
    const key = `${req.method ?? "GET"} ${url.pathname}`;
    const handler = Object.hasOwn(routes, key) ? routes[key] : undefined;
    if (!handler) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }
    await handler(req, res, url);
  };
}

const fail = (res: ServerResponse, status: number, error: string) => {
  if (!res.headersSent) res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error }));
};

/** Parses the request target and runs the router. A target that is not a URL
 *  ("//" is one) is the caller's mistake, so it is a 400; anything a handler
 *  throws is ours, so it is logged and answered with a 500 that says nothing. */
export async function dispatch(route: Handler, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let url: URL;
  try {
    // The Host header is client-controlled and only needed to parse the path
    // and query, so a fixed base avoids trusting it.
    url = new URL(req.url ?? "/", "http://pulse.local");
  } catch {
    return fail(res, 400, "bad_request");
  }
  try {
    await route(req, res, url);
  } catch (err) {
    console.error("unhandled request error", err);
    fail(res, 500, "internal_error");
  }
}
