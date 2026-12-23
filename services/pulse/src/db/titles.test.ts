import { describe, expect, it } from "vitest";
import { boardSql, newBoardDb } from "../testing/boardFakes.js";
import { getPopularity, isKnownTitle, type TitlesSql } from "./titles.js";

function recorder(rows: Record<string, unknown>[]) {
  const calls: { text: string; values: unknown[] }[] = [];
  const sql = ((s: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: s.join("?").replace(/\s+/g, " ").trim(), values });
    return Promise.resolve(rows);
  }) as unknown as TitlesSql;
  return { sql, calls };
}
const key = { tmdbId: 7, mediaType: "tv" as const };

describe("isKnownTitle", () => {
  const known = (db: Parameters<typeof newBoardDb>[0], k = key) => isKnownTitle(boardSql(newBoardDb(db)), k);
  const release = { tmdb_id: 7, media_type: "tv" as const, title: "Fake", release_date: "2026-10-23" };
  const entry = { ...release, entry_type: "Show" };

  it("knows a title the calendar shows, from either release table", async () => {
    expect(await known({ releases: [release] })).toBe(true);
    expect(await known({ calendar: [{ ...entry, media_type: null }] })).toBe(true);
    expect(await known({ releases: [release] }, { tmdbId: 7, mediaType: "movie" as never })).toBe(false);
  });
  it("does not know a title whose only rows the calendar leaves out", async () => {
    expect(await known({ releases: [{ ...release, evidence: null }], calendar: [{ ...entry, origin: "tmdb_upcoming" }] })).toBe(false);
  });
  it("knows a title resolved to a Qloo entity before, but not a cached miss", async () => {
    const row = { tmdb_id: 7, media_type: "tv", qloo_entity_id: "q", method: "imdb", not_found: false, resolved_at: new Date() };
    expect(await known({ entities: [row] })).toBe(true);
    expect(await known({ entities: [{ ...row, qloo_entity_id: null, method: null, not_found: true }] })).toBe(false);
    expect(await known({})).toBe(false);
  });
});

describe("getPopularity", () => {
  it("reads the highest popularity per title in one statement, coercing NUMERIC strings", async () => {
    const { sql, calls } = recorder([
      { tmdb_id: "7", media_type: "movie", popularity: "41.250" },
      { tmdb_id: "7", media_type: "tv", popularity: "3" }, // same id, other media type, not asked for
      { tmdb_id: "8", media_type: "tv", popularity: "n/a" },
    ]);
    const out = await getPopularity(sql, [{ tmdbId: 7, mediaType: "movie" }, { tmdbId: 8, mediaType: "tv" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toContain("MAX(popularity)");
    expect(calls[0].text).toContain("FROM release_items WHERE tmdb_id = ANY(?) GROUP BY tmdb_id, media_type");
    expect(calls[0].values).toEqual([[7, 8]]);
    expect(out.get("movie:7")).toBe(41.25);
    expect(out.has("tv:7")).toBe(false);
    expect(out.has("tv:8")).toBe(false); // not a number
  });

  it("issues no statement for no titles", async () => {
    const { sql, calls } = recorder([]);
    expect((await getPopularity(sql, [])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
