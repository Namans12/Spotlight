import type { IncomingMessage, ServerResponse } from "http";
import {
  tmdbSearchMulti,
  tmdbTrending,
  tmdbPopularMovies,
  tmdbPopularTV,
  tmdbDetail,
  tmdbRecommendations,
  tmdbSimilar,
  tmdbCredits,
  tmdbPerson,
  tmdbDiscover,
  tmdbWatchProvidersBatch,
  tmdbRecommendationBuckets,
  MAX_PROVIDER_BATCH_KEYS,
  DISCOVER_LANES,
  LANE_OFFERS,
  type ProviderKey,
} from "../../lib/tmdbProxy.js";
import { scoreCandidates } from "../../lib/recommendations.js";
import { isRateLimited, retryAfterSeconds } from "../../lib/rateLimit.js";
import { parseId, RequestError } from "../../lib/http.js";

// "movie:603,tv:1399" -> keys, same format api/ratings.ts's batch route uses.
// Malformed entries are dropped rather than rejected: one bad id in a grid
// request shouldn't blank the whole page.
function parseProviderKeys(raw: string): ProviderKey[] {
  const keys: ProviderKey[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const [mediaType, idRaw] = part.trim().split(":");
    if (mediaType !== "movie" && mediaType !== "tv") continue;
    const id = parseId(idRaw);
    if (id === null) continue;
    const cacheKey = `${mediaType}:${id}`;
    if (seen.has(cacheKey)) continue;
    seen.add(cacheKey);
    keys.push({ mediaType, id });
  }
  return keys;
}

// An answer missing something TMDB failed to send: worth absorbing a burst with,
// not worth keeping.
const PARTIAL_CACHE_CONTROL = "public, s-maxage=30, stale-while-revalidate=60";

// A batch makes one upstream call per title. Browse asks for about 75 titles a
// visit and Tonight for 80 per search, so a unit per title would turn ordinary
// visitors away; a unit per ten still holds one caller to 1,200 lookups a minute.
const TITLES_PER_UNIT = 10;

/** Rate-limit units for one request, rising with the upstream calls it makes. */
function requestCost(route: string, params: URLSearchParams): number {
  if (route === "you-may-also-like") return 4;
  if (route === "providers-batch") {
    const titles = Math.min(MAX_PROVIDER_BATCH_KEYS, parseProviderKeys(params.get("ids") ?? "").length);
    return Math.max(1, Math.ceil(titles / TITLES_PER_UNIT));
  }
  return 1;
}

// Single catch-all for every /api/tmdb/* route (Vercel Hobby caps a deployment
// at 12 serverless functions, so search/trending/popular-movies/popular-tv/
// detail all share this one function instead of five separate files).
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const segments = url.pathname.split("/").filter(Boolean); // ["api", "tmdb", ...]
  const route = segments[segments.length - 1];

  if (isRateLimited(req, requestCost(route, url.searchParams))) {
    res.statusCode = 429;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Retry-After", String(retryAfterSeconds(req)));
    res.end(JSON.stringify({ error: "Too many requests" }));
    return;
  }

  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");

  try {
    let body: unknown;
    let cacheControl = "public, s-maxage=900, stale-while-revalidate=3600";

    switch (route) {
      case "search":
        body = await tmdbSearchMulti(url.searchParams.get("q") ?? "");
        break;
      case "trending":
        body = await tmdbTrending();
        break;
      case "popular-movies":
        body = await tmdbPopularMovies();
        break;
      case "popular-tv":
        body = await tmdbPopularTV();
        break;
      case "you-may-also-like": {
        const type = url.searchParams.get("type");
        const id = parseId(url.searchParams.get("id"));
        if ((type !== "movie" && type !== "tv") || id === null) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "type (movie|tv) and id are required" }));
          return;
        }
        // Composed server-side rather than in the browser: this is up to eight
        // TMDB calls, and doing it here means one client request, one edge
        // cache entry, and the TMDB key never leaving the server.
        const { buckets, profile, hadFailures } = await tmdbRecommendationBuckets(type, id);
        body = scoreCandidates(buckets, {
          originId: id,
          originMediaType: type,
          originLanguage: profile?.language,
          originGenreIds: profile?.genreIds,
          limit: 20,
        });
        cacheControl = hadFailures ? PARTIAL_CACHE_CONTROL : "public, s-maxage=3600, stale-while-revalidate=86400";
        break;
      }
      case "detail":
      case "recommendations":
      case "similar":
      case "credits": {
        const type = url.searchParams.get("type");
        const id = parseId(url.searchParams.get("id"));
        if ((type !== "movie" && type !== "tv") || id === null) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "type (movie|tv) and id are required" }));
          return;
        }
        if (route === "detail") body = await tmdbDetail(type, id);
        else if (route === "recommendations") body = await tmdbRecommendations(type, id);
        else if (route === "similar") body = await tmdbSimilar(type, id);
        else body = await tmdbCredits(type, id);
        cacheControl = "public, s-maxage=3600, stale-while-revalidate=86400";
        break;
      }
      case "providers-batch": {
        const keys = parseProviderKeys(url.searchParams.get("ids") ?? "");
        if (keys.length === 0) {
          body = {};
        } else {
          const { providers, availability, watchLinks, runtimes, genres, hadFailures } = await tmdbWatchProvidersBatch(keys);
          // Wrapped rather than the bare providers map this used to return.
          // `runtimes` rides along for free — the batch already fetches each
          // title's full detail to read providers and discarded the rest, and
          // a separate lookup would double the request count to learn a number
          // TMDB already sent. src/lib/providers.ts still accepts the old flat
          // shape, because a CDN entry cached before this deploy keeps being
          // served for up to an hour after it.
          body = { providers, availability, watchLinks, runtimes, genres, hadFailures };
          // A batch where any leg failed (TMDB 429/5xx, a timeout) must not get
          // the long cache lifetime the happy path does -- that would bake a
          // transient rate-limit hit in as "confirmed: nothing to watch this
          // on" for up to an hour. Retry soon instead of trusting it.
          cacheControl = hadFailures
            ? PARTIAL_CACHE_CONTROL
            : "public, s-maxage=3600, stale-while-revalidate=86400";
        }
        break;
      }
      case "person": {
        const personId = parseId(url.searchParams.get("id"));
        if (personId === null) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "id is required" }));
          return;
        }
        body = await tmdbPerson(personId);
        // A filmography changes when a new film is announced, not by the hour.
        cacheControl = "public, s-maxage=86400, stale-while-revalidate=604800";
        break;
      }
      case "discover": {
        const type = url.searchParams.get("type");
        if (type !== "movie" && type !== "tv") {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "type (movie|tv) is required" }));
          return;
        }
        const laneParam = url.searchParams.get("lane");
        const offersParam = url.searchParams.get("offers");
        const lane = DISCOVER_LANES.find((name) => name === laneParam);
        const offers = LANE_OFFERS.find((name) => name === offersParam);
        if ((laneParam !== null && !lane) || (offersParam !== null && !offers)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: "lane must be indian or global, and offers stream or any" }));
          return;
        }
        body = await tmdbDiscover({
          mediaType: type,
          lane,
          offers,
          genres: url.searchParams.get("genres") ?? undefined,
          page: Math.max(1, Math.min(50, Number(url.searchParams.get("page")) || 1)),
          language: url.searchParams.get("language") ?? undefined,
          maxRuntime: Math.max(0, Math.min(600, Math.floor(Number(url.searchParams.get("maxRuntime")) || 0))) || undefined,
          releasedOnly: url.searchParams.get("releasedOnly") === 'true',
          cast: url.searchParams.get("cast") ?? undefined,
          crew: url.searchParams.get("crew") ?? undefined,
        });
        cacheControl = "public, s-maxage=3600, stale-while-revalidate=86400";
        break;
      }
      default:
        res.statusCode = 404;
        res.end(JSON.stringify({ error: "not found" }));
        return;
    }

    res.statusCode = 200;
    res.setHeader("Cache-Control", cacheControl);
    res.end(JSON.stringify(body));
  } catch (err) {
    if (err instanceof RequestError) {
      res.statusCode = err.status;
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ error: err.message }));
      return;
    }
    // Upstream exceptions may contain credential-bearing request URLs.
    console.error("[tmdb] proxy request failed");
    res.statusCode = 500;
    res.setHeader("Cache-Control", "no-store");
    // Keep both the client response and server log free of upstream URLs.
    res.end(JSON.stringify({ error: "could not reach TMDB" }));
  }
}
