// Where the brief's header gets its title, poster and date: the releases the
// calendar shows, and TMDB only for a title it does not, since a TMDB call is a
// network round trip and a quota unit.

import type { TitleSummary } from "./brief.js";
import type { EntityKey } from "./db/entities.js";
import { dateNoteOf, latestPerTitle, visibleReleases } from "./db/visibleReleases.js";

export type TitleSql = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

/** The slice of lib/tmdbProxy's tmdbDetail this needs, so tests need no network. */
export type TmdbDetail = (mediaType: "movie" | "tv", id: number) => Promise<{ title: string; posterUrl: string | null; releaseDate: string }>;

/** A database error propagates (the brief reports it and still streams); a
 *  TMDB error does not, because "unknown title" is the honest answer then. */
export function createTitleLookup(sql: TitleSql, tmdbDetail: TmdbDetail): (key: EntityKey) => Promise<TitleSummary | null> {
  return async (key) => {
    const mine = (await visibleReleases(sql)).filter((r) => r.tmdbId === key.tmdbId && r.mediaType === key.mediaType);
    const streaming = mine.filter((r) => r.kind === "streaming");
    const [release] = latestPerTitle(streaming.length > 0 ? streaming : mine);
    if (release) return { title: release.title, posterUrl: release.posterUrl, releaseDate: release.releaseDate, ...dateNoteOf(release) };

    try {
      const d = await tmdbDetail(key.mediaType, key.tmdbId);
      return { title: d.title, posterUrl: d.posterUrl, releaseDate: d.releaseDate || null };
    } catch {
      return null;
    }
  };
}
