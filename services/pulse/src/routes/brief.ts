import { streamBrief, type BriefDeps } from "../brief.js";
import { startNdjson } from "../http/ndjson.js";
import { clientAddress, type RateLimiter } from "../http/rateLimit.js";
import type { Handler } from "../http/router.js";
import { createStreamCounter, type StreamCounter } from "../http/streamCap.js";
import type { TitleKey } from "../resolve.js";
import { callerKeys } from "../usage.js";
import { json, parseTitleParams, type TitleParams } from "./params.js";

export interface BriefRouteDeps extends BriefDeps {
  /** True when Spotlight already knows the title (release data, or resolved before). */
  isKnown: (key: TitleKey) => Promise<boolean>;
  rateLimiter: RateLimiter;
  /** Briefs open right now per client address; one is made if not given. */
  streams?: StreamCounter;
}

/** One uncached brief queues around nine Qloo calls, so a client may have only
 *  a few open at once. Shared with plan-night, which has its own counter. */
export const MAX_OPEN_PER_CLIENT = 3;

/** GET /brief?city=&type=&mediaType=&tmdbId=. Everything is decided before
 *  the first byte of the stream, because after that the status is already 200
 *  and the only way to report a problem is inside the stream. The order is
 *  cheapest first: validation, then the per-client rate limit and the cap on
 *  open briefs (so a flood is refused before any database work), then the
 *  known-title gate (so a made-up id costs no Qloo or TMDB call), then the
 *  stream. */
export function briefHandler(deps: BriefRouteDeps): Handler {
  const streams = deps.streams ?? createStreamCounter(MAX_OPEN_PER_CLIENT);

  return async (req, res, url) => {
    const params = parseTitleParams(url);
    if (!params.ok) return json(res, 400, { error: params.error });

    const address = clientAddress(req);
    const decision = deps.rateLimiter.check(address);
    if (!decision.allowed) return json(res, 429, { error: "rate_limited" }, { "Retry-After": String(decision.retryAfterSec) });

    const release = streams.tryAcquire(address);
    if (!release) return json(res, 429, { error: "too_many_streams" }, { "Retry-After": "5" });
    // Freed once, by whichever comes first: the handler ending or the connection closing.
    res.once("close", release);
    try {
      await serve(req, res, params);
    } finally {
      release();
    }
  };

  async function serve(req: Parameters<Handler>[0], res: Parameters<Handler>[1], { city, businessType, key }: Extract<TitleParams, { ok: true }>): Promise<void> {
    let known: boolean;
    try {
      known = await deps.isKnown(key);
    } catch (err) {
      console.error("brief known-title check failed:", err instanceof Error ? err.message : String(err));
      return json(res, 503, { error: "unavailable" });
    }
    if (!known) return json(res, 404, { error: "unknown_title" });

    const stream = startNdjson(res);
    try {
      for await (const event of streamBrief(deps, { city, businessType, key, caller: callerKeys(req, deps.now?.() ?? new Date()), signal: stream.signal })) {
        if (!stream.write(event)) break; // the client is gone; leaving the loop also stops the generator
      }
    } catch (err) {
      // streamBrief reports failures as sections, so reaching here is a bug.
      // The stream is already open, so end it (without `done`, which tells the
      // client it is incomplete) rather than send a second, broken response.
      console.error("brief stream failed:", err instanceof Error ? err.message : String(err));
    } finally {
      stream.end();
    }
  }
}
