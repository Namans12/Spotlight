import { describe, expect, it, vi } from "vitest";
import { boardSql, newBoardDb, type BoardDb } from "./testing/boardFakes.js";
import { createTitleLookup, type TitleSql } from "./titleHeader.js";

const fakeSql = (rows: Pick<Partial<BoardDb>, "releases" | "calendar">) => boardSql(newBoardDb(rows)) as unknown as TitleSql;
const key = { tmdbId: 7, mediaType: "movie" as const };
const detail = { title: "From TMDB", posterUrl: "https://img/p.jpg", releaseDate: "2026-12-01" };

describe("createTitleLookup", () => {
  it("prefers a verified streaming release and does not call TMDB", async () => {
    const tmdb = vi.fn(async () => detail);
    const sql = fakeSql({
      releases: [{ tmdb_id: 7, media_type: "movie", title: "Local", poster_url: "https://img/l.jpg", release_date: "2026-11-05" }],
      calendar: [{ tmdb_id: 7, media_type: "movie", title: "Cal", release_date: "2026-12-06", entry_type: "Movie" }],
    });
    expect(await createTitleLookup(sql, tmdb)(key)).toEqual({ title: "Local", posterUrl: "https://img/l.jpg", releaseDate: "2026-11-05" });
    expect(tmdb).not.toHaveBeenCalled();
  });

  it("falls back to the latest calendar entry, then to TMDB only when the calendar does not show the title", async () => {
    const tmdb = vi.fn(async () => detail);
    const entry = { tmdb_id: 7, media_type: "movie" as const, title: "Cal", entry_type: "Movie" };
    const cal = fakeSql({ calendar: [{ ...entry, release_date: "2026-11-06" }, { ...entry, release_date: "2026-10-06" }] });
    expect(await createTitleLookup(cal, tmdb)(key)).toEqual({ title: "Cal", posterUrl: null, releaseDate: "2026-11-06" });
    const listed = fakeSql({ calendar: [{ ...entry, release_date: "2026-11-06", origin: "wikipedia" }] });
    expect(await createTitleLookup(listed, tmdb)(key)).toMatchObject({ releaseDate: "2026-11-06", dateNote: "Date to be confirmed" });
    expect(tmdb).not.toHaveBeenCalled();

    // A row the calendar leaves out must not supply a date (or a wrong title) here either.
    const hidden = fakeSql({ releases: [{ tmdb_id: 7, media_type: "movie", title: "Old", release_date: "2026-11-05", evidence: null }], calendar: [{ ...entry, release_date: "2026-11-06", origin: "tmdb_upcoming" }] });
    expect(await createTitleLookup(hidden, tmdb)(key)).toEqual(detail);
    expect(tmdb).toHaveBeenCalledWith("movie", 7);
  });

  it("maps an empty TMDB date to null and a TMDB failure to null", async () => {
    const empty = vi.fn(async () => ({ ...detail, releaseDate: "" }));
    expect((await createTitleLookup(fakeSql({}), empty)(key))?.releaseDate).toBeNull();
    const boom = vi.fn(async () => { throw new Error("TMDB_API_KEY is not set"); });
    expect(await createTitleLookup(fakeSql({}), boom)(key)).toBeNull();
  });

  it("lets a database failure propagate so the caller can report it", async () => {
    await expect(createTitleLookup((() => Promise.reject(new Error("db down"))) as unknown as TitleSql, vi.fn())(key)).rejects.toThrow("db down");
  });
});
