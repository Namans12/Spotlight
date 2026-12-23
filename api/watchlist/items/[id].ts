import type { IncomingMessage, ServerResponse } from "http";
import { getDb } from "../../../lib/db.js";
import { requireUserId } from "../../../lib/auth.js";
import { moveWatchlistItem, removeWatchlistItem } from "../../../lib/watchlistDb.js";
import { parseId, readJsonObject } from "../../../lib/http.js";
import { parsePlacement, sendJson, sendWatchlistError } from "../../../lib/watchlistHttp.js";

// Split out of api/watchlist/[...path].ts: that catch-all's route pattern only
// ever matches a SINGLE path segment on this deployment (confirmed via
// X-Vercel-Id — a failing request never leaves the edge region, so it's Vercel
// never invoking the function at all, not a bug in the handler). Every /:id
// path under /api/watchlist therefore needs its own single-bracket dynamic
// file rather than living behind the catch-all one level deeper.

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const userId = await requireUserId(req, res);
  if (userId === null) return;

  const url = new URL(req.url ?? "/", "http://localhost");
  const segments = url.pathname.split("/api/watchlist/items/")[1]?.split("/").filter(Boolean) ?? [];
  const dbId = parseId(segments[0]);
  if (dbId === null) return sendJson(res, 400, { error: "invalid id" });

  const sql = getDb();

  try {
    if (req.method === "PATCH") {
      const { bucket, listId } = parsePlacement(await readJsonObject(req));
      const item = await moveWatchlistItem(sql, userId, dbId, bucket, listId);
      if (!item) return sendJson(res, 404, { error: "not found" });
      return sendJson(res, 200, item);
    }
    if (req.method === "DELETE") {
      await removeWatchlistItem(sql, userId, dbId);
      return sendJson(res, 204, undefined);
    }
    return sendJson(res, 405, { error: "method not allowed" });
  } catch (err) {
    return sendWatchlistError(res, err);
  }
}
