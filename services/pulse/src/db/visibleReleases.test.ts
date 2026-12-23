import { describe, expect, it } from "vitest";
import { boardSql, monthsRead, newBoardDb, type BoardDb } from "../testing/boardFakes.js";
import { forgetVisibleReleases, visibleReleases, type VisibleSql } from "./visibleReleases.js";

const rel = (id: number, over: Partial<BoardDb["releases"][number]> = {}) =>
  ({ tmdb_id: id, media_type: "movie" as const, title: `Fake Release ${id}`, release_date: "2026-10-23", ...over });
const cal = (id: number, over: Partial<BoardDb["calendar"][number]> = {}) =>
  ({ tmdb_id: id, media_type: "movie" as const, title: `Fake Entry ${id}`, release_date: "2026-10-24", entry_type: "Movie", ...over });
const sqlOf = (db: BoardDb) => boardSql(db) as unknown as VisibleSql;
const ids = async (db: BoardDb) => (await visibleReleases(sqlOf(db))).map((r) => r.tmdbId).sort((a, b) => a - b);

describe("visibleReleases", () => {
  it("lists what the calendar shows, in every month there is data for", async () => {
    const db = newBoardDb({ releases: [rel(1), rel(2, { release_date: "2026-12-01" })], calendar: [cal(3)] });
    expect(await ids(db)).toEqual([1, 2, 3]);
    expect(monthsRead(db)).toEqual(["2026-10-01", "2026-12-01"]);
  });

  it("leaves out what the calendar leaves out", async () => {
    const unverifiedId = { region: "IN", date_source: "tmdb_regional_theatrical", source_url: "https://www.themoviedb.org/movie/12" };
    const db = newBoardDb({
      releases: [rel(10, { evidence: null }), rel(11, { evidence: { region: "US", date_source: "tmdb_regional_digital" } })],
      calendar: [
        cal(12, { origin: "wikipedia", evidence: unverifiedId }), // TMDB id not independently matched to the listing
        cal(13, { origin: "tmdb_upcoming" }), // no evidence, no review
        cal(14, { media_type: null, entry_type: "Documentary" }), // no media type, so no title page
        cal(15),
      ],
    });
    expect(await ids(db)).toEqual([15]);
  });

  it("derives the media type from entry_type and carries title, poster, date and platform", async () => {
    const db = newBoardDb({ calendar: [cal(5, { media_type: null, entry_type: "Show", platform_or_distributor: "Netflix" })], releases: [rel(6, { poster_url: "https://img/6.jpg" })] });
    const out = await visibleReleases(sqlOf(db));
    expect(out.find((r) => r.tmdbId === 5)).toMatchObject({ mediaType: "tv", title: "Fake Entry 5", platform: "Netflix", releaseDate: "2026-10-24" });
    expect(out.find((r) => r.tmdbId === 6)).toMatchObject({ mediaType: "movie", posterUrl: "https://img/6.jpg", platform: "Netflix" });
  });

  it("reads once for overlapping and repeated calls, again after five minutes, or when told to forget", async () => {
    const db = newBoardDb({ releases: [rel(1)] });
    const sql = sqlOf(db);
    let t = 0;
    const read = () => visibleReleases(sql, () => t);
    await Promise.all([read(), read()]);
    t = 299_000; await read();
    expect(monthsRead(db)).toHaveLength(1);
    t = 300_001; await read();
    expect(monthsRead(db)).toHaveLength(2);
    forgetVisibleReleases(sql); await read();
    expect(monthsRead(db)).toHaveLength(3);
  });

  it("does not keep a failed read", async () => {
    const good = sqlOf(newBoardDb({ releases: [rel(1)] }));
    let fail = true;
    const sql = ((s: TemplateStringsArray, ...v: unknown[]) => (fail ? Promise.reject(new Error("db down")) : good(s, ...v))) as VisibleSql;
    await expect(visibleReleases(sql)).rejects.toThrow("db down");
    fail = false;
    expect(await visibleReleases(sql)).toHaveLength(1);
  });
});
