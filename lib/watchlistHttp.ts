import type { ServerResponse } from "http";
import { RequestError, parseId } from "./http.js";
import type { AddWatchlistItemBody, Bucket } from "../shared/types/watchlist.js";

// Input rules and response helpers shared by the three /api/watchlist files.

const BUCKETS: readonly Bucket[] = ["watchlist", "watchLater", "watched", "custom"];
const MAX_LIST_NAME = 200;
const MAX_TITLE = 500;
const MAX_OVERVIEW = 5_000;
const MAX_INT32 = 2_147_483_647;

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  if (body === undefined) {
    res.end();
  } else {
    res.end(JSON.stringify(body));
  }
}

export function sendWatchlistError(res: ServerResponse, err: unknown) {
  if (err instanceof RequestError) return sendJson(res, err.status, { error: err.message });
  // The session names an account that has since been deleted.
  const { code, constraint_name } = (err ?? {}) as { code?: string; constraint_name?: string };
  if (code === "23503" && constraint_name?.endsWith("_user_id_fkey")) {
    return sendJson(res, 401, { error: "unauthorized" });
  }
  // Logged in full, reported generically: a raw driver message can carry
  // table names, column names, constraint names and connection detail, and
  // these routes are reachable by any signed-in user. Matches api/calendar.ts.
  console.error("[watchlist] request failed", err);
  return sendJson(res, 500, { error: "could not complete that request" });
}

/** Text Postgres can store: a string, not blank, without NUL. */
function cleanText(raw: unknown, max: number, label: string): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text || text.includes("\u0000")) throw new RequestError(400, `${label} is required`);
  if (text.length > max) throw new RequestError(400, `${label} must be ${max} characters or fewer`);
  return text;
}

/** Optional display text. Never worth failing an add over, so it degrades. */
function optionalText(raw: unknown, max: number): string {
  return typeof raw === "string" ? raw.replaceAll("\u0000", "").slice(0, max) : "";
}

export function parseListName(raw: unknown): string {
  return cleanText(raw, MAX_LIST_NAME, "name");
}

/** Where an item is going. `listId` is non-null exactly when it is a custom
 *  list, which is what the table's own CHECK constraint requires. */
export function parsePlacement(body: Record<string, unknown>): { bucket: Bucket; listId: number | null } {
  const bucket = body.bucket as Bucket;
  if (!BUCKETS.includes(bucket)) throw new RequestError(400, "bucket is required");
  if (bucket !== "custom") return { bucket, listId: null };
  const listId = parseId(body.listId);
  if (listId === null) throw new RequestError(400, "listId is required for a custom list");
  return { bucket, listId };
}

export function parseAddItem(body: Record<string, unknown>): AddWatchlistItemBody {
  const tmdbId = parseId(body.tmdbId);
  const { mediaType, voteAverage } = body;
  if (tmdbId === null || (mediaType !== "movie" && mediaType !== "tv")) {
    throw new RequestError(400, "tmdbId, mediaType, and bucket are required");
  }
  const { bucket, listId } = parsePlacement(body);
  return {
    tmdbId,
    mediaType,
    title: cleanText(body.title, MAX_TITLE, "title"),
    posterPath: optionalText(body.posterPath, 500) || null,
    backdropPath: optionalText(body.backdropPath, 500) || null,
    overview: optionalText(body.overview, MAX_OVERVIEW),
    releaseDate: optionalText(body.releaseDate, 40),
    voteAverage: typeof voteAverage === "number" && voteAverage >= 0 && voteAverage <= 10 ? voteAverage : 0,
    originalLanguage: optionalText(body.originalLanguage, 20),
    bucket,
    ...(listId === null ? {} : { listId }),
  };
}

/** A season or episode number: positive, and within the INTEGER column. */
export function parseEpisodeNumber(raw: unknown): number | null {
  const value = parseId(raw);
  return value !== null && value <= MAX_INT32 ? value : null;
}
