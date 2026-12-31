import type { ProviderOffer, AvailabilityType } from "../shared/types/availability.js";
import { normalizePlatform, normalizePlatforms } from "../shared/platforms.js";
import { sortByRelease, type CollectionPart } from "../shared/collectionShapes.js";
import type { CandidateBucket } from "./recommendations.js";
import { isWithheld } from "./calendarGuard.js";
import { parseId, RequestError } from "./http.js";

const TMDB_BASE_URL = "https://api.themoviedb.org/3";

// TMDB splits availability across buckets. "flatrate" (included with a
// subscription), "ads" (free with adverts) and "free" all mean "you can watch
// it on this service right now", so all three count as a platform.
const AVAILABILITY_BUCKETS = ["flatrate", "ads", "free"] as const;
// These mean "you can watch it, but you pay per title".
const PURCHASE_BUCKETS = ["rent", "buy"] as const;

const BUY_RENT_SUFFIX = " (Buy/Rent)";
// Used when a title is known to be purchase-only but no usable store name
// survived normalization — better than showing nothing, which implies we know
// nothing at all.
const GENERIC_BUY_RENT = "Buy/Rent";
// A title can be purchasable in 30+ territories; listing every store is noise.
const MAX_PROVIDERS = 3;

interface TmdbProviderRegion {
  link?: unknown;
  [bucket: string]: unknown;
}
interface TmdbProviderDetails {
  'watch/providers'?: { results?: Record<string, TmdbProviderRegion | undefined> };
  [key: string]: unknown;
}

interface TmdbResultRow {
  id: number;
  title?: string;
  name?: string;
  media_type?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  original_language?: string;
  genre_ids?: unknown;
  vote_count?: unknown;
}

function regionEntries(details: TmdbProviderDetails | null | undefined, region: string, bucket: string): unknown[] {
  const entries = details?.['watch/providers']?.results?.[region]?.[bucket];
  return Array.isArray(entries) ? entries : [];
}

function providerName(entry: unknown): string {
  if (!entry || typeof entry !== 'object') return '';
  const name = (entry as Record<string, unknown>).provider_name;
  return typeof name === 'string' ? name : '';
}

/** One entry per listing, empty string included. A nameless purchase-bucket
 * entry is kept deliberately: "there is a listing here but we cannot name the
 * store" still means the title is buyable. `normalizePlatforms` drops blanks
 * before anything reaches the UI, so this never yields a phantom platform. */
function namesInRegion(details: TmdbProviderDetails | null | undefined, region: string, buckets: readonly string[]): string[] {
  const names: string[] = [];
  for (const bucket of buckets) {
    for (const entry of regionEntries(details, region, bucket)) {
      names.push(providerName(entry));
    }
  }
  return names;
}

function flatrateProviders(details: TmdbProviderDetails | null | undefined, region: string): string[] {
  return normalizePlatforms(namesInRegion(details, region, AVAILABILITY_BUCKETS));
}

/** Labels purchase-only availability so it can never read as a subscription —
 * telling someone "Amazon Prime" when the title is really a paid rental there
 * is a worse error than telling them nothing. */
function tagBuyRent(names: string[]): string[] {
  const tagged = normalizePlatforms(names)
    .slice(0, MAX_PROVIDERS)
    .map((n) => `${n}${BUY_RENT_SUFFIX}`);
  if (tagged.length > 0) return tagged;
  return names.length > 0 ? [GENERIC_BUY_RENT] : [];
}

function rentBuyProviders(details: TmdbProviderDetails | null | undefined, region: string): string[] {
  return tagBuyRent(namesInRegion(details, region, PURCHASE_BUCKETS));
}

/** Only listings explicitly observed in the requested region qualify. */
export function resolveProviders(details: TmdbProviderDetails | null | undefined, region: string): string[] {
  const subs = flatrateProviders(details, region);
  return subs.length > 0 ? subs.slice(0, MAX_PROVIDERS) : rentBuyProviders(details, region);
}

/** Preserve each local offer and monetization type independently. */
export function resolveProviderOffers(details: TmdbProviderDetails | null | undefined, region: string): ProviderOffer[] {
  const buckets: [string, AvailabilityType][] = [
    ["flatrate", "subscription"], ["free", "free"], ["ads", "ads"], ["rent", "rent"], ["buy", "buy"],
  ];
  const offers: ProviderOffer[] = [];
  const seen = new Set<string>();
  for (const [bucket, type] of buckets) {
    for (const entry of regionEntries(details, region, bucket)) {
      const provider = normalizePlatform(providerName(entry));
      const key = `${provider}:${type}`;
      if (provider && !seen.has(key)) { seen.add(key); offers.push({ provider, type }); }
    }
  }
  return offers;
}

export interface TmdbMovieResult {
  id: number;
  title: string;
  mediaType: "movie" | "tv";
  posterPath: string | null;
  backdropPath: string | null;
  overview: string;
  releaseDate: string;
  voteAverage: number;
  originalLanguage: string;
  /** Present on list/discover rows, absent on some detail-shaped payloads.
   *  Carried through because lib/recommendations.ts scores genre overlap and
   *  filters the thinly-rated long tail, and re-fetching every candidate to
   *  learn two fields TMDB already sent would cost a request per result. */
  genreIds?: number[];
  voteCount?: number;
}

/** Fewer votes than this and the score is a few friends' opinion: 10.0 from one
 *  person. Shown as no score. Twin of MIN_VOTES in lib_py/ratings.py. */
const MIN_VOTES = 10;

/** A score enough people stand behind, or 0. */
function settledScore(score: unknown, votes: unknown): number {
  return typeof score === "number" && !(typeof votes === "number" && votes < MIN_VOTES) ? score : 0;
}

/** The calendar's blocking rules, for listings that come straight from TMDB.
 *  A title enough people have rated is a real one, however odd its name, so
 *  only the block by id applies to it. */
function isHidden(r: TmdbResultRow, mediaType = r.media_type, established = false): boolean {
  const rated = typeof r.vote_count === "number" && r.vote_count >= MIN_VOTES;
  return isWithheld(rated ? null : r.title || r.name || null, mediaType ?? null, r.id, established);
}

function mapResult(r: TmdbResultRow, mediaType?: string): TmdbMovieResult {
  return {
    id: r.id,
    title: r.title || r.name || "",
    mediaType: (mediaType || r.media_type || (r.title ? "movie" : "tv")) as "movie" | "tv",
    posterPath: r.poster_path ?? null,
    backdropPath: r.backdrop_path ?? null,
    overview: r.overview || "",
    releaseDate: r.release_date || r.first_air_date || "",
    voteAverage: settledScore(r.vote_average, r.vote_count),
    originalLanguage: r.original_language || "",
    genreIds: Array.isArray(r.genre_ids) ? r.genre_ids.filter((g: unknown) => typeof g === "number") : undefined,
    voteCount: typeof r.vote_count === "number" ? r.vote_count : undefined,
  };
}

function requireApiKey(): string {
  const key = process.env.TMDB_API_KEY;
  if (!key) throw new Error("TMDB_API_KEY is not set");
  return key;
}

export async function tmdbSearchMulti(query: string): Promise<TmdbMovieResult[]> {
  if (!query.trim()) return [];
  const url = `${TMDB_BASE_URL}/search/multi?api_key=${requireApiKey()}&query=${encodeURIComponent(query)}&include_adult=false`;
  const res = await fetchWithRetry(url);
  if (!res.ok) throw new Error(`TMDB search failed: ${res.status}`);
  const data = await res.json();
  return (data.results ?? [])
    .filter((r: TmdbResultRow) => (r.media_type === "movie" || r.media_type === "tv") && !isHidden(r))
    .slice(0, 20)
    .map((r: TmdbResultRow) => mapResult(r));
}

export async function tmdbTrending(): Promise<TmdbMovieResult[]> {
  const url = `${TMDB_BASE_URL}/trending/all/week?api_key=${requireApiKey()}`;
  const res = await fetchWithRetry(url);
  if (!res.ok) throw new Error(`TMDB trending failed: ${res.status}`);
  const data = await res.json();
  return (data.results ?? [])
    .filter((r: TmdbResultRow) => (r.media_type === "movie" || r.media_type === "tv") && !isHidden(r))
    .slice(0, 20)
    .map((r: TmdbResultRow) => mapResult(r));
}

export async function tmdbPopularMovies(): Promise<TmdbMovieResult[]> {
  const url = `${TMDB_BASE_URL}/movie/popular?api_key=${requireApiKey()}`;
  const res = await fetchWithRetry(url);
  if (!res.ok) throw new Error(`TMDB popular movies failed: ${res.status}`);
  const data = await res.json();
  return (data.results ?? [])
    .filter((r: TmdbResultRow) => !isHidden(r, "movie"))
    .slice(0, 10)
    .map((r: TmdbResultRow) => mapResult(r, "movie"));
}

export async function tmdbPopularTV(): Promise<TmdbMovieResult[]> {
  const url = `${TMDB_BASE_URL}/tv/popular?api_key=${requireApiKey()}`;
  const res = await fetchWithRetry(url);
  if (!res.ok) throw new Error(`TMDB popular TV failed: ${res.status}`);
  const data = await res.json();
  return (data.results ?? [])
    .filter((r: TmdbResultRow) => !isHidden(r, "tv"))
    .slice(0, 10)
    .map((r: TmdbResultRow) => mapResult(r, "tv"));
}

/** Throws unless TMDB answered. A 404 is TMDB saying the id does not exist, so
 *  it is the caller's mistake rather than an outage. */
function assertFound(res: Response, what: string): void {
  if (res.status === 404) throw new RequestError(404, "not found");
  if (!res.ok) throw new Error(`TMDB ${what} failed: ${res.status}`);
}

async function tmdbList(path: string, mediaType?: "movie" | "tv", deadline?: number): Promise<TmdbMovieResult[]> {
  const joiner = path.includes("?") ? "&" : "?";
  const res = await fetchWithRetry(`${TMDB_BASE_URL}${path}${joiner}api_key=${requireApiKey()}`, 3, deadline);
  assertFound(res, "request");
  const data = await res.json();
  return (data.results ?? [])
    .filter((r: TmdbResultRow) => (mediaType || r.media_type === "movie" || r.media_type === "tv") && !isHidden(r, mediaType))
    .slice(0, 20)
    .map((r: TmdbResultRow) => mapResult(r, mediaType));
}

/** TMDB's own "recommendations" — behaviour-derived, generally stronger than /similar. */
export function tmdbRecommendations(mediaType: "movie" | "tv", id: number, deadline?: number): Promise<TmdbMovieResult[]> {
  return tmdbList(`/${mediaType}/${id}/recommendations`, mediaType, deadline);
}

/** Metadata-derived neighbours. Used to backfill when recommendations is thin. */
export function tmdbSimilar(mediaType: "movie" | "tv", id: number, deadline?: number): Promise<TmdbMovieResult[]> {
  return tmdbList(`/${mediaType}/${id}/similar`, mediaType, deadline);
}

// Vercel kills a function at vercel.json's maxDuration (15s) with a bare
// platform error page — the app's own graceful-degradation code never runs
// if TMDB just hangs rather than erroring. 8s (matching lib/omdb.ts) leaves
// room for a retry to still land inside that budget.
const REQUEST_TIMEOUT_MS = 8_000;
// All attempts together, so retries cannot add up past maxDuration either.
const REQUEST_BUDGET_MS = 12_000;

/** The one fetch path every TMDB call in this file goes through: a timeout so
 *  a hung connection fails fast instead of riding the function to its hard
 *  Vercel kill, plus a couple of retries on transient failures. Retries a
 *  network error, a timeout, or a 5xx; never retries a 404, which is a real
 *  answer. */
async function fetchWithRetry(
  url: string,
  attempts = 3,
  deadline = Date.now() + REQUEST_BUDGET_MS,
): Promise<Response> {
  let lastError: unknown = new Error("no attempt made");
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // Retrying stops once the wall-clock budget is spent, rather than at a
    // fixed attempt count. Attempt counts and
    // time budgets are not interchangeable: a call chain that makes several
    // sequential requests can stay under its attempt cap and still blow far
    // past the function's maxDuration.
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;

    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, remaining)) });
      if (res.status < 500) return res;
      lastError = new Error(`TMDB HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }

    if (attempt < attempts - 1) {
      const backoff = 250 * 2 ** attempt;
      if (Date.now() + backoff >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, backoff));
    }
  }
  throw lastError;
}

export type { CollectionPart } from "../shared/collectionShapes.js";

export interface TmdbCollection {
  /** Needed by the caller, not decorative: whether a collection's parts form
   *  a real prerequisite chain is a fact about the *collection*, looked up by
   *  id in data/collection-shapes.json. Returning only the parts (as this used
   *  to) makes that lookup impossible, which is how the known-wrong Star Wars
   *  trilogy-boundary edge reached production. */
  id: number;
  name: string;
  parts: CollectionPart[];
}

/** A movie's TMDB collection, with every part in release order.
 *
 *  Returns null when the title belongs to no collection — a real answer worth
 *  caching as a tombstone. Throws when TMDB could not be reached, which the
 *  caller must NOT cache: "we learned nothing" is not "there is nothing".
 *
 *  This makes *two* sequential calls, which share one `budgetMs`: past
 *  vercel.json's 15s maxDuration the platform would kill the function and
 *  replace the caller's graceful degradation with an opaque error page.
 *  Retries still happen — they just stop when the time is gone, which keeps a
 *  transient reset recoverable without risking the kill.
 *
 *  TV has no collection concept on TMDB, so this is movies only. */
export async function tmdbCollectionParts(
  tmdbId: number,
  attempts = 3,
  budgetMs = REQUEST_BUDGET_MS,
): Promise<TmdbCollection | null> {
  const key = requireApiKey();
  const deadline = Date.now() + budgetMs;

  const detailRes = await fetchWithRetry(`${TMDB_BASE_URL}/movie/${tmdbId}?api_key=${key}`, attempts, deadline);
  if (detailRes.status === 404) return null;
  if (!detailRes.ok) throw new Error(`TMDB detail failed: ${detailRes.status}`);
  const detail = await detailRes.json();

  const collectionId = detail?.belongs_to_collection?.id;
  if (typeof collectionId !== "number") return null;

  const collectionRes = await fetchWithRetry(
    `${TMDB_BASE_URL}/collection/${collectionId}?api_key=${key}`,
    attempts,
    deadline,
  );
  if (collectionRes.status === 404) return null;
  if (!collectionRes.ok) throw new Error(`TMDB collection failed: ${collectionRes.status}`);
  const collection = await collectionRes.json();

  const parts: CollectionPart[] = (collection?.parts ?? [])
    .filter((p: TmdbResultRow) => typeof p?.id === "number" && !isHidden(p, "movie"))
    .map((p: TmdbResultRow) => ({
      id: p.id,
      title: p.title || "Untitled",
      posterPath: p.poster_path ?? null,
      releaseDate: p.release_date || null,
    }));

  // Undated parts sort last so an unannounced entry never slots in ahead of a
  // dated one and invents a prerequisite. planCollection re-sorts defensively;
  // this keeps the returned value meaningful on its own.
  const ordered = sortByRelease(parts);
  return ordered.length >= 2
    ? { id: collectionId, name: collection?.name || String(collectionId), parts: ordered }
    : null;
}

export interface CreditsPerson {
  id: number;
  name: string;
  /** Bare TMDB path, not a URL: the client sizes it (src/lib/tmdbImage.ts) and
   *  a 45px avatar has no business downloading a w500. Null for the many crew
   *  and bit-part credits TMDB has no photo for. */
  profilePath: string | null;
}

export interface CastMember extends CreditsPerson {
  /** Who they play. The reason a cast list is worth reading at all — "Anne
   *  Hathaway" is a fact, "Anne Hathaway as Denise Platt" is the cast list. */
  character: string | null;
}

export interface CreditsResult {
  cast: CastMember[];
  directors: CreditsPerson[];
}

// Enough to fill a scrolling row two or three screens wide without turning the
// page into a phone book. TMDB orders `cast` by billing, so the first N are
// the billed leads — the ones a reader is scanning for.
const MAX_CAST = 18;

export async function tmdbCredits(mediaType: "movie" | "tv", id: number): Promise<CreditsResult> {
  const res = await fetchWithRetry(`${TMDB_BASE_URL}/${mediaType}/${id}/credits?api_key=${requireApiKey()}`);
  assertFound(res, "credits");
  const data = await res.json();
  return {
    cast: (data.cast ?? []).slice(0, MAX_CAST).map((c: TmdbRow) => ({
      id: c.id,
      name: c.name,
      profilePath: c.profile_path ?? null,
      character: nonEmptyString(c.character),
    })),
    // By job, never by department: "Directing" also holds assistant directors
    // and script supervisors, often listed first. A show with no credited
    // director gets none rather than a wrong name.
    directors: (data.crew ?? [])
      .filter((c: TmdbRow) => c.job === "Director")
      .slice(0, 3)
      .map((c: TmdbRow) => ({ id: c.id, name: c.name, profilePath: c.profile_path ?? null })),
  };
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export interface PersonCreditEntry {
  id: number;
  mediaType: "movie" | "tv";
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  overview: string;
  releaseDate: string;
  voteAverage: number;
  originalLanguage: string;
  /** What they did in it — a character name, or a crew job. */
  role: string | null;
  /** TMDB's own popularity for the title, used only for ordering — the client
   *  never shows it. Kept on the wire because the ranking is done here. */
  popularity: number;
}

export interface PersonResult {
  id: number;
  name: string;
  profilePath: string | null;
  biography: string;
  knownFor: string | null;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  credits: PersonCreditEntry[];
}

// A prolific actor has hundreds of credits, most of them a single guest
// episode. Popularity ordering puts the work they are actually known for
// first, and the cut keeps the page to a browsable grid.
const MAX_PERSON_CREDITS = 40;

/**
 * "Was on the telly once" vs. "was in it".
 *
 * Sorting a filmography by popularity has one failure mode, and it is severe:
 * TMDB's popularity scores for long-running talk shows dwarf those of any
 * film, so a single guest spot on The Tonight Show outranks the work someone
 * spent a year making. Owen Wilson's page opened with The Daily Show, Colbert,
 * SNL and Graham Norton — six chat shows before a single film.
 *
 * Three rules, all of them already established elsewhere in this file:
 *   - talk / news / reality genres are not filmography (TV_NOISE_GENRE_IDS,
 *     the same set the recommendation engine screens out)
 *   - a TV credit under MIN_TV_EPISODES is a guest appearance, not a part
 *   - playing yourself is an appearance, whatever the show
 */
function isAppearanceNotARole(credit: TmdbRow, mediaType: "movie" | "tv"): boolean {
  if (/^(self|him|her)self$|^self\b/i.test(String(credit?.character ?? "").trim())) return true;
  if (mediaType !== "tv") return false;
  if ((credit?.genre_ids ?? []).some((g: number) => TV_NOISE_GENRE_IDS.has(g))) return true;
  return typeof credit?.episode_count === "number" && credit.episode_count < MIN_TV_EPISODES;
}

/**
 * A person, and what they have been in.
 *
 * `combined_credits` rather than /discover: TMDB's discover endpoint has no
 * person filter for TV at all (see tmdbDiscover), and even for film it returns
 * a popularity-ranked slice rather than the filmography. This is one request
 * for both halves of the page.
 */
export async function tmdbPerson(id: number): Promise<PersonResult> {
  const url = `${TMDB_BASE_URL}/person/${id}?api_key=${requireApiKey()}&append_to_response=combined_credits`;
  const res = await fetchWithRetry(url);
  assertFound(res, "person");
  const r = await res.json();

  const raw = [...(r.combined_credits?.cast ?? []), ...(r.combined_credits?.crew ?? [])];
  // One person can hold several credits on the same title (actor and producer,
  // or two characters). Keep the first — cast is concatenated first, so an
  // acting credit wins over a crew one, which is the more interesting answer.
  const byKey = new Map<string, PersonCreditEntry>();
  for (const c of raw) {
    const mediaType = c.media_type === "tv" ? "tv" : "movie";
    const key = `${mediaType}:${c.id}`;
    if (byKey.has(key)) continue;
    if (typeof c.id !== "number" || isHidden(c, mediaType)) continue;
    if (isAppearanceNotARole(c, mediaType)) continue;
    byKey.set(key, {
      id: c.id,
      mediaType,
      title: c.title || c.name || "Untitled",
      posterPath: c.poster_path ?? null,
      backdropPath: c.backdrop_path ?? null,
      overview: c.overview || "",
      releaseDate: c.release_date || c.first_air_date || "",
      voteAverage: settledScore(c.vote_average, c.vote_count),
      originalLanguage: c.original_language || "",
      role: nonEmptyString(c.character) ?? nonEmptyString(c.job),
      popularity: typeof c.popularity === "number" ? c.popularity : 0,
    });
  }

  // Ranked by the title's own popularity, not by date.
  //
  // Recency is the obvious ordering and the wrong one: TMDB carries announced
  // projects years ahead of release, so a newest-first filmography opens with
  // three unmade films nobody can name and buries the work the person is
  // actually known for. Sorting by popularity is what makes the heading true.
  //
  // Unreleased titles are pushed behind released ones regardless of how much
  // buzz they carry, because "what has this person been in" is a question
  // about work that exists.
  const today = new Date().toISOString().slice(0, 10);
  const released = (c: PersonCreditEntry) => Boolean(c.releaseDate) && c.releaseDate <= today;

  const credits = [...byKey.values()]
    .sort((a, b) => {
      if (released(a) !== released(b)) return released(a) ? -1 : 1;
      if (b.popularity !== a.popularity) return b.popularity - a.popularity;
      return b.releaseDate.localeCompare(a.releaseDate);
    })
    .slice(0, MAX_PERSON_CREDITS);

  return {
    id: r.id,
    name: r.name || "Unknown",
    profilePath: r.profile_path ?? null,
    biography: r.biography || "",
    knownFor: nonEmptyString(r.known_for_department),
    birthday: nonEmptyString(r.birthday),
    deathday: nonEmptyString(r.deathday),
    placeOfBirth: nonEmptyString(r.place_of_birth),
    credits,
  };
}

export interface DiscoverParams {
  mediaType: "movie" | "tv";
  genres?: string;
  cast?: string;
  crew?: string;
  page?: number;
  language?: string;
  releasedOnly?: boolean;
  /** Well-regarded titles that can be watched in India, Indian or from anywhere. */
  lane?: DiscoverLane;
  /** For a lane: only what streams, or what can be rented or bought as well. */
  offers?: LaneOffers;
  /** Longest sitting in minutes. Titles with no known length are left out. */
  maxRuntime?: number;
}

export const DISCOVER_LANES = ["indian", "global"] as const;
export type DiscoverLane = (typeof DISCOVER_LANES)[number];
export const LANE_OFFERS = ["stream", "any"] as const;
export type LaneOffers = (typeof LANE_OFFERS)[number];

export const INDIAN_LANGUAGES = new Set(["hi", "ta", "te", "ml", "kn", "bn", "mr", "pa", "gu"]);
// Indian titles collect far fewer TMDB votes than Hollywood ones, so one floor
// for both would either admit obscure imports or hide most Indian releases.
const LANE_FLOORS = {
  indian: { rating: "6", votes: { movie: "30", tv: "10" } },
  global: { rating: "6.5", votes: { movie: "500", tv: "200" } },
  otherLanguage: { rating: "6.5", votes: { movie: "100", tv: "100" } },
};
/** News, Reality, Soap, Talk. */
const LANE_TV_EXCLUDED_GENRES = "10763,10764,10766,10767";

function applyLane(qs: URLSearchParams, mediaType: "movie" | "tv", lane: DiscoverLane, offers: LaneOffers, language: string | null): void {
  const floor = language ? LANE_FLOORS[INDIAN_LANGUAGES.has(language) ? "indian" : "otherLanguage"] : LANE_FLOORS[lane];
  if (!language && lane === "indian") qs.set("with_origin_country", "IN");
  qs.set("vote_average.gte", floor.rating);
  qs.set("vote_count.gte", floor.votes[mediaType]);
  qs.set("watch_region", "IN");
  qs.set("with_watch_monetization_types", offers === "any" ? "flatrate|free|ads|rent|buy" : "flatrate|free|ads");
  if (mediaType === "tv") qs.set("without_genres", LANE_TV_EXCLUDED_GENRES);
}

// Each person is a TMDB call of its own. The app only ever asks about one.
const MAX_DISCOVER_PEOPLE = 5;

export async function tmdbDiscover({ mediaType, genres, cast, crew, page, language, releasedOnly, lane, offers = "stream", maxRuntime }: DiscoverParams): Promise<TmdbMovieResult[]> {
  // /discover/tv has no person filter at all. with_cast and with_crew are
  // movie-only, and with_people — which this used to fall back to — is not a
  // /discover/tv parameter either: TMDB accepts it, ignores it, and answers
  // with all TV sorted by popularity. So the home page's "Starring Bryan
  // Cranston" row for a show was really "popular TV right now", silently.
  //
  // A person's own credit list is the correct source, and a better one:
  // it is the actual filmography rather than a popularity-ranked slice.
  const personId = cast || crew;
  if (mediaType === "tv" && personId) {
    const ids = [...new Set(personId.split("|").map(parseId))].filter((id) => id !== null);
    const lists = await Promise.all(ids.slice(0, MAX_DISCOVER_PEOPLE).map((id) => tmdbPersonCredits("tv", id)));
    const byId = new Map<number, TmdbMovieResult>();
    for (const list of lists) for (const item of list) if (!byId.has(item.id)) byId.set(item.id, item);
    return withoutTvNoise("tv", [...byId.values()]).slice(0, 20);
  }

  const qs = new URLSearchParams({ sort_by: "popularity.desc", include_adult: "false" });
  if (page) qs.set("page", String(Math.max(1, Math.min(50, Math.floor(page)))));
  const originalLanguage = language && /^[a-z]{2}$/.test(language) ? language : null;
  if (originalLanguage) qs.set("with_original_language", originalLanguage);
  if (lane) applyLane(qs, mediaType, lane, offers, originalLanguage);
  if (releasedOnly || lane) {
    qs.set(mediaType === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte', new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
  }
  if (maxRuntime) {
    qs.set("with_runtime.gte", "1");
    qs.set("with_runtime.lte", String(maxRuntime));
  }
  if (genres) qs.set("with_genres", genres);
  if (cast) qs.set("with_cast", cast);
  if (crew) qs.set("with_crew", crew);
  return tmdbList(`/discover/${mediaType}?${qs.toString()}`, mediaType);
}

export interface TitleSeasonSummary {
  seasonNumber: number;
  episodeCount: number;
  airDate: string | null;
  name: string;
}

export interface TitleDetailResult {
  id: number;
  mediaType: "movie" | "tv";
  title: string;
  overview: string;
  posterPath: string | null;
  posterUrl: string | null;
  backdropPath: string | null;
  backdropUrl: string | null;
  releaseDate: string;
  rating: number | null;
  runtime: number | null;
  genres: string[];
  /** Needed by /discover, which filters on ids rather than names. */
  genreIds: number[];
  providers: string[];
  availability: ProviderOffer[];
  watchUrl: string | null;
  tmdbUrl: string;
  originalLanguage: string;
  /** TV only; null for movies and for a show TMDB has no season count for.
   *  Free here — this is the one TMDB call already made for every title-detail
   *  page view, so no separate seasons lookup is needed on this page. */
  numberOfSeasons: number | null;
  /** TV only. */
  numberOfEpisodes: number | null;
  /** TV only, and free: the /tv/{id} payload this already fetches carries the
   *  full season list. Needed to know how long each season is, which is what
   *  turns "where am I up to" into "what do I put on next". Season 0 is TMDB's
   *  "Specials" and is passed through as-is — src/lib/progress.ts is where it
   *  gets excluded, because that is where the meaning of "a season" lives. */
  seasons: TitleSeasonSummary[];
  /** The marketing one-liner. Often absent, often better than the synopsis. */
  tagline: string | null;
  /** "Released", "Post Production", "Returning Series", "Ended", ... */
  status: string | null;
  /** Age rating for the reader's own country where TMDB has one, falling back
   *  to the US certificate. Region-tagged so the UI can say which body issued
   *  it — "UA" and "PG-13" mean different things and come from different
   *  regulators, and an untagged badge would quietly conflate them. */
  certification: { value: string; region: string } | null;
  /** Movies only, whole US dollars, 0 when TMDB doesn't know. */
  budget: number | null;
  revenue: number | null;
  /** The title's own wordmark/logo artwork, bare TMDB path (client sizes it) —
   *  null for the titles TMDB has none for, which is common outside big
   *  studio releases. This is what lets a hero show the film's actual title
   *  treatment over the backdrop instead of a plain-text heading rendered in
   *  the site's own font. Free: `images` is one more append on a call this
   *  page already makes. */
  logoPath: string | null;
  /** The best trailer to point at, or null. Never embedded — see
   *  resolveTrailer for why this is a link, not a player. */
  trailer: { key: string; site: "YouTube"; name: string } | null;
}

const IMG_BASE = "https://image.tmdb.org/t/p/w500";
const BACKDROP_BASE = "https://image.tmdb.org/t/p/w1280";

/**
 * The age rating, from whichever of TMDB's two differently-shaped endpoints
 * applies. Movies carry `release_dates` (a list of releases per country, each
 * with its own certificate); TV carries `content_ratings` (one certificate per
 * country). Both are already appended to the single detail call.
 *
 * Preference is the reader's own region, then the US — not because the US
 * matters more, but because it is the one certificate TMDB almost always has,
 * and "PG-13 (US)" is a more useful answer than nothing. The region travels
 * with the value so the label can never imply a certificate was issued by a
 * board that never saw the film.
 */
function resolveCertification(payload: TmdbRow, mediaType: "movie" | "tv", region: string) {
  const preferred = [region, "US"];

  if (mediaType === "movie") {
    const results = payload?.release_dates?.results ?? [];
    for (const wanted of preferred) {
      const entry = results.find((x: TmdbRow) => x?.iso_3166_1 === wanted);
      for (const release of entry?.release_dates ?? []) {
        const value = nonEmptyString(release?.certification);
        if (value) return { value, region: wanted };
      }
    }
    return null;
  }

  const results = payload?.content_ratings?.results ?? [];
  for (const wanted of preferred) {
    const entry = results.find((x: TmdbRow) => x?.iso_3166_1 === wanted);
    const value = nonEmptyString(entry?.rating);
    if (value) return { value, region: wanted };
  }
  return null;
}

/** TMDB reports 0 for an unknown budget or box office, which is essentially
 *  never a real zero. Collapsed to null so the UI can omit the row entirely
 *  rather than assert that a film earned nothing. */
function positiveOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * The title's own logo artwork, for the hero.
 *
 * TMDB serves logos in whatever language a studio submitted them in, most
 * often the title's own original language plus English — and, confusingly,
 * `null` for "no language tag", which covers a lot of the actually-useful
 * generic wordmarks. English is preferred because this app's own chrome
 * (nav, buttons, everything else on the page) is in English, and a page that
 * mixes a Hindi logo with an English interface around it looks like a
 * rendering bug rather than a deliberate choice. Language-untagged assets are
 * the fallback, ahead of every other language, on the theory that a symbol
 * mark with no language commitment sits more comfortably in an English UI
 * than a wordmark in a third language would.
 *
 * TMDB's own popularity-ish ordering within a language is trusted for the
 * final tie-break rather than re-sorted by, say, aspect ratio — chasing a
 * "best" logo by pixel dimensions is exactly the kind of scoring that looks
 * clever on one title and picks the cropped-off backup logo on the next.
 */
function resolveLogo(payload: TmdbRow): string | null {
  const logos: TmdbRow[] = payload?.images?.logos ?? [];
  if (logos.length === 0) return null;

  for (const wanted of ["en", null]) {
    const match = logos.find((logo) => (logo?.iso_639_1 ?? null) === wanted);
    if (match?.file_path) return match.file_path;
  }
  return nonEmptyString(logos[0]?.file_path);
}

/**
 * The one trailer worth pointing at.
 *
 * Deliberately a link, never an embed. An embedded YouTube player loads
 * YouTube's own script and sets YouTube's own cookies on every title page
 * view, for every reader, whether or not they ever press play — a
 * third-party tracking surface added to get a thumbnail with a play button
 * on it. `youtube.com/watch?v=…` in a new tab gets the same outcome (someone
 * chooses to go watch the trailer) without that cost landing on people who
 * don't.
 *
 * Preference order: an official trailer, then any trailer, then an official
 * teaser, then anything at all with a name — because a title with no
 * trailer yet (freshly announced, or obscure) often still has a teaser, and
 * "nothing" is a worse answer than a teaser labelled as such.
 */
function resolveTrailer(payload: TmdbRow): TitleDetailResult["trailer"] {
  const videos: TmdbRow[] = (payload?.videos?.results ?? []).filter((v: TmdbRow) => v?.site === "YouTube" && v?.key);
  if (videos.length === 0) return null;

  const pick =
    videos.find((v) => v.type === "Trailer" && v.official) ??
    videos.find((v) => v.type === "Trailer") ??
    videos.find((v) => v.type === "Teaser" && v.official) ??
    videos.find((v) => typeof v.name === "string" && v.name.trim());

  if (!pick) return null;
  return { key: pick.key, site: "YouTube", name: nonEmptyString(pick.name) ?? "Trailer" };
}

export async function tmdbDetail(mediaType: "movie" | "tv", id: number, region = "IN"): Promise<TitleDetailResult> {
  const path = mediaType === "movie" ? "movie" : "tv";
  const certAppend = mediaType === "movie" ? "release_dates" : "content_ratings";
  const url =
    `${TMDB_BASE_URL}/${path}/${id}?api_key=${requireApiKey()}` +
    `&append_to_response=${certAppend},watch/providers,images,videos` +
    // Restricts the logos array to what resolveLogo actually chooses between
    // (English, then language-untagged). A well-covered title can carry
    // logos in thirty languages that would never be picked; asking TMDB to
    // filter server-side is one query param versus shipping all thirty back
    // to throw most of them away here.
    `&include_image_language=en,null`;
  const res = await fetchWithRetry(url);
  assertFound(res, "detail");
  const r = await res.json();
  if (isHidden(r, mediaType, Boolean(r.imdb_id && r.production_companies?.length))) throw new RequestError(404, "not found");

  const providers = resolveProviders(r, region);

  return {
    id: r.id,
    mediaType,
    title: r.title || r.name || "Untitled",
    overview: r.overview || "",
    posterPath: r.poster_path ?? null,
    posterUrl: r.poster_path ? `${IMG_BASE}${r.poster_path}` : null,
    backdropPath: r.backdrop_path ?? null,
    backdropUrl: r.backdrop_path ? `${BACKDROP_BASE}${r.backdrop_path}` : null,
    releaseDate: r.release_date || r.first_air_date || "",
    rating: settledScore(r.vote_average, r.vote_count) || null,
    runtime: mediaType === "movie" ? r.runtime ?? null : r.episode_run_time?.[0] ?? null,
    genres: (r.genres ?? []).map((g: { name: string }) => g.name),
    genreIds: (r.genres ?? []).map((g: { id: unknown }) => g.id).filter((id: unknown) => typeof id === "number"),
    providers,
    availability: resolveProviderOffers(r, region),
    watchUrl: regionalWatchLink(r, region, { mediaType, id }),
    tmdbUrl: `https://www.themoviedb.org/${path}/${id}`,
    originalLanguage: r.original_language || "",
    numberOfSeasons:
      mediaType === "tv" && typeof r.number_of_seasons === "number" && r.number_of_seasons > 0
        ? r.number_of_seasons
        : null,
    numberOfEpisodes: mediaType === "tv" ? positiveOrNull(r.number_of_episodes) : null,
    seasons:
      mediaType === "tv"
        ? (r.seasons ?? [])
            .filter((s: TmdbRow) => typeof s?.season_number === "number")
            .map((s: TmdbRow) => ({
              seasonNumber: s.season_number,
              episodeCount: typeof s.episode_count === "number" && s.episode_count > 0 ? s.episode_count : 0,
              airDate: nonEmptyString(s.air_date),
              name: nonEmptyString(s.name) ?? `Season ${s.season_number}`,
            }))
        : [],
    tagline: nonEmptyString(r.tagline),
    status: nonEmptyString(r.status),
    certification: resolveCertification(r, mediaType, region),
    budget: mediaType === "movie" ? positiveOrNull(r.budget) : null,
    revenue: mediaType === "movie" ? positiveOrNull(r.revenue) : null,
    logoPath: resolveLogo(r),
    trailer: resolveTrailer(r),
  };
}

export interface ProviderKey {
  mediaType: "movie" | "tv";
  id: number;
}

export function providerCacheKey(key: ProviderKey): string {
  return `${key.mediaType}:${key.id}`;
}

// A grid can plausibly ask for more titles than fit in one request budget.
// 100 matches api/ratings.ts and api/seasons.ts's own batch caps -- though
// unlike those two (DB-cache-only, per their own comments), every key here is
// a live TMDB fetch. That's safe to match anyway: the legs run concurrently
// (see tmdbWatchProvidersBatch) and each now gets one attempt capped at
// REQUEST_TIMEOUT_MS, so 100 legs in flight cost the same wall-clock worst
// case as 10 -- the ceiling exists to bound the size of one function
// invocation and one upstream burst, not to ration sequential latency.
export const MAX_PROVIDER_BATCH_KEYS = 100;

/** Minutes for one sitting: a film's runtime, or a series' typical episode
 *  length. Episode length is the right number for a series — "I have 40
 *  minutes" is answered by one episode of a drama, never by the whole show. */
export type RuntimeMap = Record<string, number>;
export type GenreMap = Record<string, string[]>;

export interface ProviderBatchResult {
  providers: Record<string, string[]>;
  availability: Record<string, ProviderOffer[]>;
  watchLinks: Record<string, string>;
  /** Free: this batch already fetches each title's full detail payload to read
   *  its providers and discards the rest, and the runtime is in there. A
   *  separate lookup would double the request count to learn a number TMDB
   *  already sent. Absent for a title TMDB has no runtime for. */
  runtimes: RuntimeMap;
  /** Free for the same reason runtimes are — the detail payload this batch
   *  already fetches carries the genre list. Read by the year-in-review page,
   *  which needs a genre for every saved title and would otherwise make one
   *  detail request per title to learn something TMDB has already sent. */
  genres: GenreMap;
  /** True if any key failed to resolve (network error, TMDB 5xx, a 429 from
   *  hitting TMDB's own limit with this many concurrent legs). The caller
   *  (api/tmdb/[...path].ts) must not stamp its usual long cache lifetime on a
   *  response where this is true — see this function's own comment on why a
   *  failed leg is omitted rather than defaulted to `[]`. */
  hadFailures: boolean;
}

/** Only forward the same title and territory's official TMDB watch link. */
export function regionalWatchLink(details: TmdbProviderDetails | null | undefined, region: string, key: ProviderKey): string | null {
  const raw = details?.['watch/providers']?.results?.[region]?.link;
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    const path = new RegExp(`^/${key.mediaType}/${key.id}(?:-[^/]*)?/watch/?$`);
    return url.origin === 'https://www.themoviedb.org' && !url.username && !url.password &&
      path.test(url.pathname) && url.searchParams.get('locale')?.toUpperCase() === region.toUpperCase() ? url.href : null;
  } catch { return null; }
}

/** Providers for many titles in one call. Every key gets its own TMDB fetch —
 * there is no bulk watch/providers endpoint — but they run in parallel and the
 * caller only makes one round trip, which is what keeps a grid of dozens of
 * posters from firing dozens of requests of its own.
 *
 * A failed key (a bad id, a transient TMDB error, a 429) is omitted from
 * `providers` entirely rather than mapped to `[]`. `[]` is a real, cacheable
 * answer -- no listings returned by this source -- and a failure is not that; the
 * client's `useProviders` already treats a missing key as "still unknown" the
 * same way it treats one that hasn't resolved yet, so nothing downstream reads
 * this any differently than before. What changes is the cache: see
 * `hadFailures`, which a title TMDB has deleted (404) does not set.
 *
 * Each leg gets exactly one attempt (`fetchWithRetry(url, 1)`), not the
 * default three. `Promise.allSettled` below waits for the *slowest* leg to
 * settle before returning anything -- with up to `MAX_PROVIDER_BATCH_KEYS`
 * legs running concurrently, letting even one of them retry (worst case ~25s:
 * three 8s timeouts plus backoff) would carry the whole batch past Vercel's
 * 15s `maxDuration` and kill every key, not just the slow one. One attempt
 * caps the worst case at REQUEST_TIMEOUT_MS regardless of how many legs are
 * in flight, since they run in parallel rather than queued. */
export async function tmdbWatchProvidersBatch(
  keys: ProviderKey[],
  region = "IN",
): Promise<ProviderBatchResult> {
  const trimmed = keys.slice(0, MAX_PROVIDER_BATCH_KEYS);
  const key = requireApiKey();

  const results = await Promise.allSettled(
    trimmed.map(async ({ mediaType, id }) => {
      const path = mediaType === "movie" ? "movie" : "tv";
      const url = `${TMDB_BASE_URL}/${path}/${id}?api_key=${key}&append_to_response=watch/providers`;
      const res = await fetchWithRetry(url, 1);
      // TMDB deleted the title. Asking again will not bring it back.
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`TMDB detail failed: ${res.status}`);
      const detail = await res.json();
      // episode_run_time is an array and can be empty or carry several
      // lengths; the first is TMDB's typical episode.
      const raw = mediaType === "movie" ? detail?.runtime : detail?.episode_run_time?.[0];
      const runtime = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
      const genres = (detail?.genres ?? [])
        .map((g: TmdbRow) => g?.name)
        .filter((name: unknown): name is string => typeof name === "string" && name.length > 0);
      return { providers: resolveProviders(detail, region), availability: resolveProviderOffers(detail, region),
        watchLink: regionalWatchLink(detail, region, { mediaType, id }), runtime, genres };
    }),
  );

  const providers: Record<string, string[]> = {};
  const availability: Record<string, ProviderOffer[]> = {};
  const watchLinks: Record<string, string> = {};
  const runtimes: RuntimeMap = {};
  const genres: GenreMap = {};
  let hadFailures = false;
  trimmed.forEach((k, i) => {
    const result = results[i];
    if (result.status === "fulfilled") {
      if (!result.value) return;
      providers[providerCacheKey(k)] = result.value.providers;
      availability[providerCacheKey(k)] = result.value.availability;
      if (result.value.watchLink) watchLinks[providerCacheKey(k)] = result.value.watchLink;
      if (result.value.runtime !== null) runtimes[providerCacheKey(k)] = result.value.runtime;
      if (result.value.genres.length > 0) genres[providerCacheKey(k)] = result.value.genres;
    } else {
      hadFailures = true;
    }
  });
  if (keys.length > trimmed.length) {
    // Not a failure (nothing was fetched and failed) -- a deliberate scope
    // limit -- but still worth a server-side trace, since a caller silently
    // getting fewer answers than keys it sent is otherwise invisible.
    console.warn(
      `[tmdb] providers-batch truncated ${keys.length - trimmed.length} of ${keys.length} requested keys`,
    );
  }
  return { providers, availability, watchLinks, runtimes, genres, hadFailures };
}

// ---------------------------------------------------------------------------
// "You may also like"
// ---------------------------------------------------------------------------

/** A raw TMDB JSON row. The API is untyped and its shapes differ per endpoint
 *  (movie vs tv, credits vs aggregate_credits), so it is named once here
 *  rather than restated as an inline `any` at every field access below. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TmdbRow = any;

/** Talk, News, Reality. Excluded from TV candidates wherever they can appear:
 *  a chat show books every famous guest there is, so it shares a cast member
 *  with almost every series and would otherwise surface as a peer of all of
 *  them. Applied to the person buckets too, which come from person credits
 *  rather than /discover and so cannot use without_genres. */
const TV_NOISE_GENRE_IDS = new Set([10767, 10763, 10764]);

function withoutTvNoise(mediaType: "movie" | "tv", results: TmdbMovieResult[]): TmdbMovieResult[] {
  if (mediaType !== "tv") return results;
  return results.filter((r) => !(r.genreIds ?? []).some((g) => TV_NOISE_GENRE_IDS.has(g)));
}

/** Everything about the viewed title that the ranker asks TMDB questions from.
 *  Fetched in ONE request via append_to_response rather than three. */
interface TitleProfile {
  language: string;
  genreIds: number[];
  /** Billing order preserved — the lead is a far stronger signal than the
   *  eighth-billed actor, so only the top few are ever queried on. */
  cast: { id: number; name: string }[];
  /** Directors for a film, creators for a series. TV rarely credits a
   *  "Director" at series level, so `created_by` is the equivalent. */
  authors: { id: number; name: string }[];
  keywords: { id: number; name: string }[];
  companies: { id: number; name: string }[];
  /** Movies only; TMDB has no TV equivalent. */
  collectionId: number | null;
}

async function fetchTitleProfile(mediaType: "movie" | "tv", id: number, deadline: number): Promise<TitleProfile> {
  const key = requireApiKey();
  // Plain /credits for both, deliberately not aggregate_credits for TV.
  // aggregate_credits carries every guest across every season: for Friends it
  // is 286 KB against 13 KB for /credits, and that payload was failing often
  // enough on a normal connection to silently drop five of the seven buckets
  // below — leaving a show with only /recommendations and /similar, which is
  // the behaviour this whole file exists to replace. /credits returns the
  // series regulars, which is exactly what a "you may also like" wants, and
  // the creators come off the detail payload's created_by regardless.
  const url = `${TMDB_BASE_URL}/${mediaType}/${id}?api_key=${key}&append_to_response=credits,keywords`;

  // Three attempts, not two: if this call fails, every metadata signal is lost
  // and the row silently degrades to the old behaviour with nothing to say so.
  const res = await fetchWithRetry(url, 3, deadline);
  assertFound(res, "profile");
  const r = await res.json();

  const credits = r?.credits ?? {};
  const cast = (credits.cast ?? []).slice(0, 6).map((c: TmdbRow) => ({ id: c.id, name: c.name }));

  const crewAuthors = (credits.crew ?? [])
    .filter((c: TmdbRow) => c.job === "Director" || c.jobs?.some?.((j: TmdbRow) => j.job === "Director"))
    .map((c: TmdbRow) => ({ id: c.id, name: c.name }));
  const created = (r.created_by ?? []).map((c: TmdbRow) => ({ id: c.id, name: c.name }));
  // Dedupe by id — a director credited on several episodes appears repeatedly
  // in aggregate_credits.
  const authors = [...new Map([...created, ...crewAuthors].map((a: TmdbRow) => [a.id, a])).values()].slice(0, 2) as {
    id: number;
    name: string;
  }[];

  // TMDB puts movie keywords under `keywords` and TV keywords under `results`.
  const rawKeywords = r?.keywords?.keywords ?? r?.keywords?.results ?? [];

  return {
    language: r.original_language || "",
    genreIds: (r.genres ?? []).map((g: TmdbRow) => g.id).filter((g: TmdbRow) => typeof g === "number"),
    cast,
    authors,
    keywords: rawKeywords.slice(0, 6).map((k: TmdbRow) => ({ id: k.id, name: k.name })),
    companies: (r.production_companies ?? []).slice(0, 3).map((c: TmdbRow) => ({ id: c.id, name: c.name })),
    collectionId: typeof r?.belongs_to_collection?.id === "number" ? r.belongs_to_collection.id : null,
  };
}

/** Every other part of a movie's collection, newest first. */
async function collectionSiblings(
  collectionId: number,
  excludeId: number,
  deadline: number,
): Promise<TmdbMovieResult[]> {
  const url = `${TMDB_BASE_URL}/collection/${collectionId}?api_key=${requireApiKey()}`;
  const res = await fetchWithRetry(url, 2, deadline);
  assertFound(res, "collection");
  const data = await res.json();
  return (data.parts ?? [])
    .filter((p: TmdbRow) => typeof p?.id === "number" && p.id !== excludeId && !isHidden(p, "movie"))
    .map((p: TmdbRow) => mapResult(p, "movie"))
    .slice(0, 12);
}

/** The shows or films one person is credited on, cast or crew.
 *
 *  Needed because /discover/tv has NO person filter. `with_cast` and
 *  `with_crew` are movie-only, and `with_people` — which this used to fall
 *  back to — is not a /discover/tv parameter either: TMDB accepts it, ignores
 *  it, and answers with all TV sorted by popularity. That is not a subtle
 *  degradation. It put Paradise Hotel and Watch What Happens Live in the
 *  "people" bucket for Breaking Bad, identical to the "director" bucket,
 *  because both queries were really just "popular TV".
 *
 *  A person's credit list is also a better answer than a discover query would
 *  have been: it is the actual filmography rather than a popularity-ranked
 *  slice of one. */
/** A TV credit below this many episodes is a guest appearance, not a role.
 *  Jennifer Aniston is in 30 Rock, South Park and The Larry Sanders Show for
 *  one episode each; counting those as "shared cast" put all three above The
 *  Big Bang Theory as peers of Friends. */
const MIN_TV_EPISODES = 5;

async function tmdbPersonCredits(
  mediaType: "movie" | "tv",
  personId: number,
  deadline?: number,
): Promise<TmdbMovieResult[]> {
  const path = mediaType === "tv" ? "tv_credits" : "movie_credits";
  const url = `${TMDB_BASE_URL}/person/${personId}/${path}?api_key=${requireApiKey()}`;
  const res = await fetchWithRetry(url, 2, deadline);
  assertFound(res, "person credits");
  const data = await res.json();
  const rows = [...(data.cast ?? []), ...(data.crew ?? [])];
  const byId = new Map<number, TmdbRow>();
  for (const row of rows) {
    if (typeof row?.id !== "number" || isHidden(row, mediaType)) continue;
    // episode_count is absent on movie credits and on some TV crew rows;
    // only exclude when TMDB actually says the run was short.
    if (mediaType === "tv" && typeof row.episode_count === "number" && row.episode_count < MIN_TV_EPISODES) {
      continue;
    }
    // A crew member credited on many episodes appears once per credit.
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()]
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
    .slice(0, 20)
    .map((r) => mapResult(r, mediaType));
}

/** /discover with this file's defaults.
 *
 *  `sort_by` matters more than it looks. A person query returns a filmography,
 *  where popularity.desc is the right order. A keyword or studio query returns
 *  a catalogue — "everything Warner Bros. Television made" is thousands of
 *  shows — and popularity.desc there returns whatever is trending this week
 *  rather than the title a viewer would recognise as a peer. Ranked by
 *  vote_count.desc instead, "sitcom" surfaces Friends, The Big Bang Theory and
 *  How I Met Your Mother rather than this month's reality output. */
function discoverWith(
  mediaType: "movie" | "tv",
  params: Record<string, string>,
  deadline: number,
): Promise<TmdbMovieResult[]> {
  const qs = new URLSearchParams({ sort_by: "popularity.desc", include_adult: "false", ...params });
  return tmdbList(`/discover/${mediaType}?${qs.toString()}`, mediaType, deadline);
}

// The profile has to arrive before anything else can be asked, so it may use
// only part of the request's budget.
const PROFILE_BUDGET_MS = 7_000;

/**
 * Gathers the candidate pools "You may also like" is ranked from.
 *
 * Every query runs concurrently and every one is allowed to fail: the result
 * degrades from "well-explained" to "still reasonable" rather than to empty.
 * `hadFailures` says it happened, so the caller does not cache that for long.
 * See lib/recommendations.ts for why these particular questions, and why the
 * answers are scored by which query returned them rather than by re-fetching.
 */
export async function tmdbRecommendationBuckets(
  mediaType: "movie" | "tv",
  id: number,
): Promise<{ buckets: CandidateBucket[]; profile: TitleProfile | null; hadFailures: boolean }> {
  const started = Date.now();
  const deadline = started + REQUEST_BUDGET_MS;
  let hadFailures = false;
  const orElse = <T>(fallback: T) => () => {
    hadFailures = true;
    return fallback;
  };
  const orEmpty = orElse<TmdbMovieResult[]>([]);

  const profile = await fetchTitleProfile(mediaType, id, started + PROFILE_BUDGET_MS).catch(orElse(null));

  // Movies get /discover (with_cast and with_crew are real parameters there,
  // and popularity ordering is what a filmography wants). TV has no person
  // filter on /discover at all, so it goes through tmdbPersonCredits — see
  // that function for what the old with_people fallback actually did.
  //
  // Either way a person is matched across roles, which is the point: Farhan
  // Akhtar directed Dil Chahta Hai and acted in Zindagi Na Milegi Dobara, and
  // a cast-to-cast comparison never connects the two.
  //
  // One query per person rather than one OR'd query for all of them. Two
  // reasons, both load-bearing: /discover cannot say *which* of the people it
  // matched, so a single query can only produce a vague "shares this cast"
  // label; and a title that shares two of them should score twice, which is
  // exactly how Wake Up Sid (Ranbir Kapoor AND Ayan Mukerji) separates itself
  // from a film that merely shares one.
  const creditsFor = async (person: { id: number }, crewSide: boolean): Promise<TmdbMovieResult[]> => {
    if (mediaType === "movie") {
      return discoverWith(mediaType, { [crewSide ? "with_crew" : "with_cast"]: String(person.id) }, deadline);
    }
    return withoutTvNoise(mediaType, await tmdbPersonCredits(mediaType, person.id, deadline));
  };

  const leads = profile?.cast.slice(0, 2) ?? [];
  const authors = profile?.authors.slice(0, 1) ?? [];
  const keywords = profile?.keywords.slice(0, 3) ?? [];
  // Just the primary studio. Two OR'd together would make the label a guess —
  // "From Dharma Productions" when the match was actually the other one — and
  // the first credited company is the one a viewer would recognise anyway.
  const companies = profile?.companies.slice(0, 1) ?? [];

  const broadQueryParams: Record<string, string> = {
    sort_by: "vote_count.desc",
    // Broad questions stay in the title's own language. This is the rule the
    // old /similar path already applied and for the same reason: the
    // plausible peers of a Hindi film are other Hindi films, and a keyword
    // like "love" or a studio's back catalogue otherwise answers with whatever
    // is best-rated worldwide. Yeh Jawaani Hai Deewani was returning The
    // Kissing Booth 2 and People We Meet on Vacation this way.
    //
    // Only the broad buckets. The person, director and behavioural queries are
    // left unconstrained — a shared lead is a real connection whatever
    // language the other title is in.
    ...(profile?.language ? { with_original_language: profile.language } : {}),
    ...(profile?.genreIds.length ? { with_genres: profile.genreIds.join("|") } : {}),
    // Talk (10767), News (10763) and Reality (10764). A chat show books every
    // famous guest there is, so it shares a "cast" member with almost any
    // series and surfaces as a peer of everything. Nothing in those three
    // genres is a plausible answer to "you may also like Breaking Bad".
    ...(mediaType === "tv" ? { without_genres: "10767,10763,10764" } : {}),
  };

  const [recommendations, similar, byPeople, byAuthor, byKeyword, byCompany, franchise] = await Promise.all([
    tmdbRecommendations(mediaType, id, deadline).catch(orEmpty),
    tmdbSimilar(mediaType, id, deadline).catch(orEmpty),
    Promise.all(leads.map((p) => creditsFor(p, false).catch(orEmpty))),
    Promise.all(authors.map((p) => creditsFor(p, true).catch(orEmpty))),
    // Keyword and studio are broad questions, so they are asked narrowly:
    // constrained to this title's own genres and ranked by vote_count rather
    // than by what happens to be popular right now. Without the genre
    // constraint, "made by Warner Bros. Television" answers with The Mentalist
    // and Reacher when the title in hand is Friends. The person and director
    // queries above are deliberately left unconstrained — a shared lead is
    // specific enough on its own, and constraining by genre there would lose
    // Brahmastra as a peer of Yeh Jawaani Hai Deewani, which it is despite
    // sharing no genre with it at all.
    keywords.length
      ? discoverWith(
          mediaType,
          { with_keywords: keywords.map((k) => k.id).join("|"), ...broadQueryParams },
          deadline,
        ).catch(orEmpty)
      : Promise.resolve([] as TmdbMovieResult[]),
    companies.length
      ? discoverWith(
          mediaType,
          { with_companies: companies.map((c) => c.id).join("|"), ...broadQueryParams },
          deadline,
        ).catch(orEmpty)
      : Promise.resolve([] as TmdbMovieResult[]),
    // The rest of the franchise, straight from the collection. Every other
    // signal here ranks by popularity or votes, which is exactly wrong for a
    // sequel: Cars 3 sits below Toy Story and WALL-E on both counts and fell
    // out of the top 20 of every bucket, while being the single most obvious
    // thing to show someone looking at Cars.
    profile?.collectionId
      ? collectionSiblings(profile.collectionId, id, deadline).catch(orEmpty)
      : Promise.resolve([] as TmdbMovieResult[]),
  ]);

  const buckets: CandidateBucket[] = [
    { kind: "recommendation", results: recommendations },
    { kind: "similar", results: similar },
  ];

  if (franchise.length) {
    buckets.push({ kind: "franchise", label: "Part of the same series", results: franchise });
  }

  leads.forEach((person, i) => {
    if (byPeople[i]?.length) {
      buckets.push({ kind: "person", label: `Also stars ${person.name}`, results: byPeople[i] });
    }
  });
  authors.forEach((person, i) => {
    if (byAuthor[i]?.length) {
      buckets.push({
        kind: "director",
        label: mediaType === "tv" ? `Also from ${person.name}` : `Also directed by ${person.name}`,
        results: byAuthor[i],
      });
    }
  });
  if (byKeyword.length && keywords.length) {
    // Deliberately unnamed. The query ORs several keywords, so TMDB never says
    // which one matched, and naming the first produced labels that were both
    // clumsy and sometimes false — "Also ship" on Troy, "Also new mexico" on
    // Narcos. "Similar themes" claims exactly as much as is actually known.
    buckets.push({ kind: "keyword", label: "Similar themes", results: byKeyword });
  }
  if (byCompany.length && companies.length) {
    buckets.push({ kind: "company", label: `From ${companies[0].name}`, results: byCompany });
  }

  return { buckets, profile, hadFailures };
}
