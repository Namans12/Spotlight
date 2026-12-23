// A fake of the postgres.js client for the board: the statements listCandidates
// and buildBoard issue (release and calendar rows, popularity, cached
// entities, hooks), layered over the evidence and neighbourhood fake in
// fakes.ts. No test framework is imported, as with fakes.ts.

import type { EvidenceSection } from "../../../../shared/types/pulse.js";
import type { BoardDeps } from "../board.js";
import { fakeSql, newDb, type FakeDb, type Row } from "./fakes.js";

export interface BoardDb extends FakeDb {
  /** release_items rows (streaming), release_date as YYYY-MM-DD. `evidence`
   *  defaults to what the release bot writes for a verified regional date;
   *  null is a row from before evidence was recorded. */
  releases: { tmdb_id: number; media_type: "movie" | "tv"; title: string; release_date: string; popularity?: number; poster_url?: string | null; providers?: string[]; evidence?: Row | null }[];
  /** calendar_entries rows; `origin` defaults to the hand-kept seed. */
  calendar: { tmdb_id: number | null; media_type: "movie" | "tv" | null; title: string; release_date: string; entry_type: string; platform_or_distributor?: string | null; origin?: string; evidence?: Row | null; source_url?: string | null; language?: string }[];
  /** qloo_entities rows. */
  entities: Row[];
  /** title_locations rows for any city. */
  titleLocations: { tmdb_id: number; media_type: string; city_slug: string; kind: "filmed" | "set"; source: string | null; landmark_label: string | null }[];
}

export function newBoardDb(init: Partial<BoardDb> = {}): BoardDb {
  return { ...newDb(), releases: [], calendar: [], entities: [], titleLocations: [], ...init };
}

/** The evidence column of a release row whose date is verified for India, as JSON text. */
export const VERIFIED_RELEASE = JSON.stringify({ region: "IN", date_source: "tmdb_regional_digital", provider_source: "tmdb_regional_availability" });
const verifiedRelease = (r: { tmdb_id: number; media_type: string }): Row => ({
  ...JSON.parse(VERIFIED_RELEASE),
  source_url: `https://www.themoviedb.org/${r.media_type}/${r.tmdb_id}`, observed_at: "2026-10-20T00:00:00Z",
});
/** Tells lib/calendarDb.ts's month reads from every other statement on the same tables. */
const isCalendarRead = (text: string) => text.includes("date_trunc('month', release_date::timestamp)");
/** The first day of each calendar month read so far, in order. */
export const monthsRead = (db: BoardDb): string[] =>
  db.calls.filter((c) => c.text.includes("FROM release_items") && isCalendarRead(c.text)).map((c) => String(c.values[1]));
const inMonth = (date: string, month: string) => date.startsWith(month);

export function boardSql(db: BoardDb) {
  const base = fakeSql(db) as unknown as (s: TemplateStringsArray, ...v: unknown[]) => Promise<Row[]>;
  return ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?").replace(/\s+/g, " ").trim();
    // The two reads of lib/calendarDb.ts's getCalendarMonth. Only the filters
    // that decide which rows a visitor may see are repeated here.
    if (text.includes("FROM release_items") && isCalendarRead(text)) {
      db.calls.push({ text, values });
      const [region, monthStart] = values as string[];
      return Promise.resolve(db.releases.map((r) => ({ ...r, evidence: r.evidence === undefined ? verifiedRelease(r) : r.evidence }))
        .filter((r) => inMonth(r.release_date, monthStart.slice(0, 7)) && r.evidence?.region === region && r.evidence.date_source === "tmdb_regional_digital")
        .map((r) => ({
          tmdb_id: String(r.tmdb_id), media_type: r.media_type, title: r.title, language: "en", release_date: r.release_date,
          rating: null, poster_url: r.poster_url ?? null, overview: "", providers: r.providers ?? ["Netflix"], evidence: r.evidence,
        })));
    }
    if (text.includes("FROM calendar_entries") && isCalendarRead(text)) {
      db.calls.push({ text, values });
      const month = String(values[0]).slice(0, 7);
      return Promise.resolve(db.calendar.filter((r) => inMonth(r.release_date, month)).map((r, id) => ({
        id, origin: r.origin ?? "csv_seed", release_date: r.release_date, title: r.title, language: r.language ?? "en", entry_type: r.entry_type,
        platform_or_distributor: r.platform_or_distributor ?? null, tmdb_id: r.tmdb_id === null ? null : String(r.tmdb_id),
        media_type: r.media_type, details: null, poster_url: null, origin_region: null, origin_release_date: null,
        event_region: r.evidence?.region ?? null, evidence: r.evidence ?? null, source: null, source_url: r.source_url ?? null, observation_fingerprint: null,
      })));
    }
    if (text.includes("to_char(release_date, 'YYYY-MM') AS month")) {
      db.calls.push({ text, values });
      const months = new Set([...db.releases, ...db.calendar].map((r) => r.release_date.slice(0, 7)));
      return Promise.resolve([...months].sort().map((month) => ({ month })));
    }
    if (text.includes("MAX(popularity)") && text.includes("FROM release_items")) {
      db.calls.push({ text, values });
      const ids = new Set((values[0] as number[]).map(Number));
      return Promise.resolve(db.releases.filter((r) => ids.has(r.tmdb_id)).map((r) => ({ tmdb_id: String(r.tmdb_id), media_type: r.media_type, popularity: String(r.popularity ?? 0) })));
    }
    if (text.includes("FROM qloo_entities")) {
      db.calls.push({ text, values });
      const ids = new Set((values[0] as number[]).map(Number));
      return Promise.resolve(db.entities.filter((e) => ids.has(Number(e.tmdb_id))).map((e) => ({ ...e, tmdb_id: String(e.tmdb_id) })));
    }
    if (text.includes("FROM title_locations")) {
      db.calls.push({ text, values });
      const [slug, ids] = values as [string, number[]];
      const want = new Set(ids.map(Number));
      return Promise.resolve(db.titleLocations.filter((l) => l.city_slug === slug && l.source !== null && want.has(l.tmdb_id)).map((l) => ({ ...l, tmdb_id: String(l.tmdb_id) })));
    }
    return base(strings, ...values);
  }) as unknown as BoardDeps["sql"];
}

/** Puts a fresh, usable section in the evidence cache. */
export function seedEvidence(db: BoardDb, entityId: string, citySlug: string, kind: string, section: EvidenceSection<unknown>, fetchedAt: Date): void {
  db.evidence.set(`${entityId}|${citySlug}|${kind}`, { status: section.status, payload: section, fetched_at: fetchedAt });
}
