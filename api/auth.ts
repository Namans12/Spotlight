import type { IncomingMessage, ServerResponse } from "http";
import {
  createSessionCookie,
  clearSessionCookie,
  getSessionUserId,
  hasSessionCookie,
  requireUserId,
  verifyGoogleIdToken,
} from "../lib/auth.js";
import { getDb } from "../lib/db.js";
import { readJsonObject, RequestError } from "../lib/http.js";
import {
  upsertUserFromGoogle,
  upsertGuestUser,
  getUserById,
  guestSessionsEnabled,
  isGuestUser,
  setNotifyWatchlistDrops,
} from "../lib/usersDb.js";

/** The body, or null once an error response has been sent. */
async function readBodyOrReject(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> {
  try {
    return await readJsonObject(req);
  } catch (err) {
    const known = err instanceof RequestError;
    res.statusCode = known ? err.status : 400;
    res.end(JSON.stringify({ error: known ? err.message : "could not read the request" }));
    return null;
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");

  if (req.method === "GET") {
    try {
      const userId = await getSessionUserId(req);
      // The cookie only proves an id; the row it names may have been deleted
      // (or never existed, if the signing secret rotated). Treat that as
      // logged-out rather than erroring the whole app.
      const user = userId === null ? null : await getUserById(getDb(), userId);
      // Expired, tampered with, or a guest session on a deployment that no
      // longer offers one: drop it so the browser stops sending it.
      if (userId === null && hasSessionCookie(req)) res.setHeader("Set-Cookie", clearSessionCookie());
      res.statusCode = 200;
      res.end(JSON.stringify({ authenticated: user !== null, user }));
    } catch (err) {
      console.error("[auth] session check failed", err);
      res.statusCode = 500;
      res.end(JSON.stringify({ error: "could not check your session" }));
    }
    return;
  }

  if (req.method === "POST") {
    // JSON only. A cross-site form can post text/plain without a CORS check,
    // which would let another site sign a visitor in to an account of its own.
    if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
      res.statusCode = 415;
      res.end(JSON.stringify({ error: "content type must be application/json" }));
      return;
    }

    // Parsed outside the main try so a malformed body is a 400 and everything
    // below — which includes two database writes — can be a 500. Collapsing
    // the two (as this used to) reported a Postgres outage as a client error
    // AND echoed the driver's message to the browser from a public,
    // unauthenticated endpoint.
    const parsed = await readBodyOrReject(req, res);
    if (!parsed) return;

    try {
      // Guest sign-in: no Google identity involved, just the same session
      // cookie pointing at one fixed demo account — lets a WebMCP tool call
      // establish a session on its own, with nothing for a judge to click
      // through first. See upsertGuestUser for why it's the same account
      // every time rather than a fresh row per visit.
      //
      // Gated on DEMO_GUEST because that shared account is only acceptable on
      // the hackathon deployment (see guestSessionsEnabled). A public host
      // leaves it off and every visitor signs in with Google, which is what
      // makes "private per account" actually true. 404, not 403: with the
      // flag off this route does not exist on this deployment.
      if (parsed.guest === true) {
        if (!guestSessionsEnabled()) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: "guest sessions are not enabled on this deployment" }));
          return;
        }
        const user = await upsertGuestUser(getDb());
        res.statusCode = 200;
        res.setHeader("Set-Cookie", createSessionCookie(user.id, true));
        res.end(JSON.stringify({ ok: true, user }));
        return;
      }

      const { idToken } = parsed;

      if (typeof idToken !== "string" || !idToken) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "idToken is required" }));
        return;
      }

      // Ours to fix, not the visitor's: reported as a server error below.
      if (!process.env.GOOGLE_CLIENT_ID) throw new Error("GOOGLE_CLIENT_ID is not set");

      let google;
      try {
        google = await verifyGoogleIdToken(idToken);
      } catch (err) {
        // Google's library repeats the whole token after a colon.
        const reason = err instanceof Error ? err.message.split(":")[0] : "unknown error";
        console.error("[auth] Google token not accepted", reason);
        const unreachable = /verification certificates/i.test(reason);
        res.statusCode = unreachable ? 503 : 401;
        res.end(JSON.stringify({ error: unreachable ? "Google could not be reached. Please try again." : "Google sign-in could not be verified" }));
        return;
      }

      const user = await upsertUserFromGoogle(getDb(), google);

      res.statusCode = 200;
      res.setHeader("Set-Cookie", createSessionCookie(user.id));
      res.end(JSON.stringify({ ok: true, user }));
    } catch (err) {
      // Reached only by a genuine server-side failure now (a database write,
      // a missing AUTH_SECRET). Logged in full, reported generically —
      // matching api/calendar.ts and the watchlist routes.
      console.error("[auth] sign-in failed", err);
      res.statusCode = 500;
      res.end(JSON.stringify({ error: "could not complete sign-in" }));
    }
    return;
  }

  // Account preferences. Folded into this function rather than given its own
  // route because Vercel Hobby caps a deployment at 12 serverless functions
  // and this one is already at the cap — see api/ratings.ts for the same
  // reasoning applied to a two-mode read.
  if (req.method === "PATCH") {
    const userId = await requireUserId(req, res);
    if (userId === null) return;

    const parsed = await readBodyOrReject(req, res);
    if (!parsed) return;

    // Strictly boolean. Accepting anything truthy would let a stray "false"
    // string switch email alerts *on* for a real address.
    if (typeof parsed.notifyWatchlistDrops !== "boolean") {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: "notifyWatchlistDrops must be true or false" }));
      return;
    }

    try {
      // Shared by every visitor who takes it, so its address is nobody's.
      const current = await getUserById(getDb(), userId);
      if (current && isGuestUser(current)) {
        res.statusCode = 403;
        res.end(JSON.stringify({ error: "the shared demo account cannot receive email" }));
        return;
      }
      const user = await setNotifyWatchlistDrops(getDb(), userId, parsed.notifyWatchlistDrops);
      if (!user) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: "account not found" }));
        return;
      }
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, user }));
    } catch (err) {
      console.error("[auth] preference update failed", err);
      res.statusCode = 500;
      res.end(JSON.stringify({ error: "could not save that preference" }));
    }
    return;
  }

  if (req.method === "DELETE") {
    res.statusCode = 200;
    res.setHeader("Set-Cookie", clearSessionCookie());
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.statusCode = 405;
  res.end(JSON.stringify({ error: "method not allowed" }));
}
