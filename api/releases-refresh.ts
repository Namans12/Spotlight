import type { IncomingMessage, ServerResponse } from "http";
import { requireUserId } from "../lib/auth.js";
import { getDb } from "../lib/db.js";
import { claimRefreshDispatch, isRateLimited, markRefreshDispatched } from "../lib/refreshDispatchDb.js";

// Which repository's workflow this endpoint triggers. Env-configured rather
// than hardcoded so a fork, a staging deployment, or a renamed repo does not
// need a code change — and so the public source does not name the private
// automation target of whatever deployment happens to be running it.
const REPO_OWNER = process.env.GITHUB_DISPATCH_OWNER || "Namans12";
const REPO_NAME = process.env.GITHUB_DISPATCH_REPO || "Spotlight";
const WORKFLOW_FILE = process.env.GITHUB_DISPATCH_WORKFLOW || "ott-radar-nightly.yml";

// Below vercel.json's 15s maxDuration, so a hung GitHub still gets an answer.
const DISPATCH_TIMEOUT_MS = 10_000;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const userId = await requireUserId(req, res);
  if (userId === null) return;

  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");

  if (req.method !== "POST") {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: "method not allowed" }));
    return;
  }

  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) {
    res.statusCode = 501;
    res.end(JSON.stringify({ error: "GITHUB_DISPATCH_TOKEN is not configured" }));
    return;
  }

  try {
    const sql = getDb();
    // The claim is what starts the global cooldown, so an attempt that then
    // fails still counts toward it but never toward the per-user quota.
    const claim = await claimRefreshDispatch(sql, userId);
    // isRateLimited rather than `!claim.allowed` — see its definition for
    // why the shorthand type-checks locally but breaks the Vercel build.
    if (isRateLimited(claim)) {
      res.statusCode = 429;
      res.setHeader("Retry-After", String(claim.retryAfterSeconds));
      res.end(JSON.stringify({ error: claim.reason }));
      return;
    }

    const ghRes = await fetch(
      `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ref: "main" }),
        signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
      },
    );

    if (!ghRes.ok) {
      // GitHub's own body can name the repository, the workflow file, and the
      // token's scopes — none of which a caller needs, and all of which help
      // someone probing this endpoint. Logged in full, reported as a status.
      console.error(`[releases-refresh] GitHub dispatch failed ${ghRes.status}`, await ghRes.text());
      res.statusCode = 502;
      res.end(JSON.stringify({ error: `could not queue a refresh (upstream returned ${ghRes.status})` }));
      return;
    }

    await markRefreshDispatched(sql, claim.dispatchId);
    res.statusCode = 202;
    res.end(JSON.stringify({ queued: true, message: "Refresh queued — check back in ~1-2 minutes." }));
  } catch (err) {
    console.error("[releases-refresh] dispatch failed", err);
    res.statusCode = 500;
    res.end(JSON.stringify({ error: "could not queue a refresh" }));
  }
}
