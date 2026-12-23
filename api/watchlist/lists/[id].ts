import type { IncomingMessage, ServerResponse } from "http";
import { getDb } from "../../../lib/db.js";
import { requireUserId } from "../../../lib/auth.js";
import { renameCustomList, deleteCustomList } from "../../../lib/watchlistDb.js";
import { parseId, readJsonObject } from "../../../lib/http.js";
import { parseListName, sendJson, sendWatchlistError } from "../../../lib/watchlistHttp.js";

// See api/watchlist/items/[id].ts for why this lives in its own file rather
// than behind the api/watchlist/[...path].ts catch-all one level deeper.

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const userId = await requireUserId(req, res);
  if (userId === null) return;

  const url = new URL(req.url ?? "/", "http://localhost");
  const segments = url.pathname.split("/api/watchlist/lists/")[1]?.split("/").filter(Boolean) ?? [];
  const listId = parseId(segments[0]);
  if (listId === null) return sendJson(res, 400, { error: "invalid id" });

  const sql = getDb();

  try {
    if (req.method === "PATCH") {
      const name = parseListName((await readJsonObject(req)).name);
      const list = await renameCustomList(sql, userId, listId, name);
      if (!list) return sendJson(res, 404, { error: "not found" });
      return sendJson(res, 200, list);
    }
    if (req.method === "DELETE") {
      await deleteCustomList(sql, userId, listId);
      return sendJson(res, 204, undefined);
    }
    return sendJson(res, 405, { error: "method not allowed" });
  } catch (err) {
    return sendWatchlistError(res, err);
  }
}
