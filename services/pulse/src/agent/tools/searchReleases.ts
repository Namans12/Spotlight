import { cleanText } from "../../campaign.js";
import type { EvidenceSql } from "../../db/evidence.js";
import { dateNoteOf, latestPerTitle, visibleReleases, type VisibleRelease } from "../../db/visibleReleases.js";
import type { AgentTool, AgentToolDeps } from "./types.js";

const MAX_QUERY = 80;
const LIMIT = 10;
/** How many hits the model is shown (the brief tool still searches the wider 10 to pick a media type). */
const SHOWN = 6;

export interface ReleaseHit { tmdbId: number; mediaType: "movie" | "tv"; title: string; date: string | null; dateNote?: string; platform: string | null }

/** Case-insensitive title search over the releases the calendar shows. The
 *  model's text is compared as plain text. One row per title, the exact title
 *  first, then the most recent. Rows come back at most `limit`. */
export async function searchReleases(sql: EvidenceSql, query: string, limit = LIMIT): Promise<ReleaseHit[]> {
  const wanted = query.toLowerCase();
  const exact = (r: VisibleRelease) => Number(r.title.toLowerCase() === wanted);
  return latestPerTitle((await visibleReleases(sql)).filter((r) => r.title.toLowerCase().includes(wanted)))
    .sort((a, b) => exact(b) - exact(a) || b.releaseDate.localeCompare(a.releaseDate) || a.tmdbId - b.tmdbId)
    .slice(0, limit)
    .map((r) => ({
      tmdbId: r.tmdbId,
      mediaType: r.mediaType,
      title: cleanText(r.title, 100),
      date: r.releaseDate,
      ...dateNoteOf(r),
      platform: r.platform ? cleanText(r.platform, 40) : null,
    }));
}

/** The query as it will be searched, or null when there is nothing to search for. */
export function queryArg(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const q = [...v.trim()].slice(0, MAX_QUERY).join("").trim();
  return q === "" ? null : q;
}

export function searchReleasesTool(deps: AgentToolDeps): AgentTool {
  return {
    spec: {
      type: "function",
      function: {
        name: "search_releases",
        description: "Find releases Spotlight knows by part of the title (case-insensitive). Returns up to 6 with tmdbId, mediaType, title, date and platform. Use it to turn a title the user names into a tmdbId before release_brief.",
        parameters: { type: "object", properties: { query: { type: "string", description: "Part of a title, at most 80 characters." } }, required: ["query"], additionalProperties: false },
      },
    },
    async run(args) {
      const query = queryArg(args.query);
      if (query === null) return { error: "empty_query", hint: "Pass part of a release title." };
      const results = (await searchReleases(deps.sql, query)).slice(0, SHOWN);
      return {
        summary: `${results.length} release(s) match "${query}".`,
        query,
        results: results.map((r) => ({ tmdbId: r.tmdbId, mediaType: r.mediaType, title: r.title, date: r.date, ...(r.dateNote ? { dateNote: r.dateNote } : {}), platform: r.platform })),
        ...(results.length === 0 ? { note: "No release in Spotlight's data matches that text; it may not be tracked, or may be spelled differently." } : {}),
      };
    },
  };
}
