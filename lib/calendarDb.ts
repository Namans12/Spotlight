import type postgres from "postgres";
import type { CalendarEntryDTO } from "../shared/types/calendar.js";
import { classifyPlatform, isKnownStreamer, mediaTypeFromEntryType, normalizePlatforms, splitPlatformField } from "../shared/platforms.js";
import { reviewedCalendarEntry, reviewedTmdbReviewAfterEvidence } from "./calendarReconciliation.js";
import { reviewFreshness } from "../shared/calendarFreshness.js";
import { isWithheld } from "./calendarGuard.js";
import { isGlobalAirDate, prominenceOf, readSignals } from "./calendarSignals.js";
import { dateHasMoved, daysApart, hideRepeatedListings, lastChecked, REVIEW_HOLDS_MS, type MovedListing, type RecordedDate } from "./calendarRepeats.js";
import { hasUnverifiedEditorialTmdbIdentity, reviewedEditorialDateConflict, reviewedEditorialTmdbIdentity } from "./calendarIdentity.js";

/** Only merge observations when all event dimensions are known and agree.
 * An unknown season is not interchangeable with a known season. */
function eventKey(entry: CalendarEntryDTO): string | null {
  if (entry.kind === 'global_premiere' && entry.evidenceStatus === 'global' && entry.mediaType === 'tv' && entry.tmdbId)
    return JSON.stringify(['global_first_air', entry.mediaType, entry.tmdbId, entry.releaseDate]);
  if (!entry.region || !entry.mediaType || !entry.tmdbId) return null;
  const part = entry.title.match(/\b(?:season|series|s|part|chapter)\s*(\d+)\s*$/i);
  return JSON.stringify([entry.region, entry.mediaType, entry.tmdbId, entry.releaseDate, entry.kind,
    part ? `${part[0].replace(/\s+/g, " ").toLowerCase()}` : null]);
}

export async function getCalendarMonth(sql: postgres.Sql, month: string, region = process.env.REGION ?? "IN"): Promise<CalendarEntryDTO[]> {
  const monthStart = `${month}-01`;
  const releaseRows = await sql`
    SELECT tmdb_id, media_type, title, language, release_date::text AS release_date, rating, poster_url, overview,
      CASE WHEN evidence->>'provider_source' = 'tmdb_regional_availability' THEN providers ELSE ARRAY[]::text[] END AS providers, evidence
    FROM release_items
    WHERE region = ${region} AND evidence->>'region' = region
      AND evidence->>'date_source' = 'tmdb_regional_digital'
      AND date_trunc('month', release_date::timestamp) = date_trunc('month', ${monthStart}::date)
    ORDER BY release_date, tmdb_id, media_type
  `;
  const calendarRows = await sql`
    -- Titles TMDB has given more than one date, in any month.
    WITH redated AS (
      SELECT tmdb_id, media_type, evidence->>'date_source' AS date_source, evidence->>'region' AS region,
        evidence->>'season_number' AS season,
        jsonb_agg(jsonb_build_object('releaseDate', release_date::text, 'observedAt', evidence->>'observed_at', 'createdAt', created_at)) AS dates
      FROM calendar_entries
      WHERE origin = 'tmdb_upcoming' AND tmdb_id IS NOT NULL AND evidence IS NOT NULL
      GROUP BY 1, 2, 3, 4, 5
      HAVING count(DISTINCT release_date) > 1
    ),
    -- The India cinema dates TMDB confirms near this month, from TMDB's own rows only:
    -- a list row's TMDB link may never have been verified.
    confirmed AS MATERIALIZED (
      SELECT id, tmdb_id, language, release_date, created_at, evidence->>'observed_at' AS observed_at, lower(regexp_replace(title, '[[:space:][:punct:]‘’“”–—·]+', '', 'g')) AS title_key
      FROM calendar_entries
      WHERE origin = 'tmdb_upcoming' AND media_type = 'movie'
        AND evidence->>'date_source' = 'tmdb_regional_theatrical' AND evidence->>'region' = ${region}
        AND evidence->>'tmdb_missing_since' IS NULL AND evidence->>'date_withdrawn_since' IS NULL
        AND release_date BETWEEN ${monthStart}::date - 180 AND ${monthStart}::date + 211
    ),
    listed AS MATERIALIZED (
      SELECT id AS row_id, tmdb_id, language, release_date, lower(regexp_replace(title, '[[:space:][:punct:]‘’“”–—·]+', '', 'g')) AS title_key
      FROM calendar_entries
      WHERE media_type = 'movie' AND date_trunc('month', release_date::timestamp) = date_trunc('month', ${monthStart}::date)
    ),
    -- The one last confirmed for each listed film. Two joins rather than one with OR,
    -- which would compare every listing with every confirmed date.
    last_confirmed AS (
      SELECT DISTINCT ON (row_id) row_id,
        jsonb_build_object('tmdbId', tmdb_id, 'releaseDate', release_date::text, 'observedAt', observed_at, 'createdAt', created_at) AS confirmed
      FROM (
        SELECT listed.row_id, abs(confirmed.release_date - listed.release_date) AS apart, confirmed.*
        FROM listed JOIN confirmed ON confirmed.tmdb_id = listed.tmdb_id
        UNION ALL
        SELECT listed.row_id, abs(confirmed.release_date - listed.release_date), confirmed.*
        FROM listed JOIN confirmed ON confirmed.title_key = listed.title_key AND confirmed.language = listed.language
        WHERE listed.title_key <> ''
      ) pairs
      WHERE id <> row_id AND apart <= 180
      ORDER BY row_id, left(observed_at, 10) DESC, apart
    )
    SELECT id, origin, release_date::text AS release_date, title, language, entry_type, platform_or_distributor,
      tmdb_id, media_type, details, poster_url, origin_region, origin_release_date::text AS origin_release_date,
      evidence->>'region' AS event_region, evidence, source, source_url,
      (to_jsonb(calendar_entries) - 'id' - 'created_at' - 'source_key' - 'is_theatrical')::text AS observation_fingerprint,
      CASE WHEN origin = 'tmdb_upcoming' THEN (
        SELECT redated.dates FROM redated
        WHERE redated.tmdb_id = calendar_entries.tmdb_id AND redated.media_type = calendar_entries.media_type
          AND redated.date_source = calendar_entries.evidence->>'date_source'
          AND redated.region IS NOT DISTINCT FROM calendar_entries.evidence->>'region'
          AND redated.season IS NOT DISTINCT FROM calendar_entries.evidence->>'season_number'
      ) END AS recorded_dates,
      last_confirmed.confirmed
    FROM calendar_entries LEFT JOIN last_confirmed ON last_confirmed.row_id = calendar_entries.id
    WHERE date_trunc('month', release_date::timestamp) = date_trunc('month', ${monthStart}::date)
      AND (evidence->>'region' IS NULL OR evidence->>'region' = ${region} OR
           (origin IN ('wikipedia','csv_seed','district_in') AND evidence->>'date_source' IN ('tmdb_regional_theatrical','tmdb_global_first_air')))
      AND (origin <> 'tmdb_upcoming' OR
           (origin = 'tmdb_upcoming' AND evidence IS NULL) OR
           (media_type = 'movie' AND tmdb_id IS NOT NULL AND evidence->>'source_url' = 'https://www.themoviedb.org/movie/' || tmdb_id::text
             AND evidence->>'region' = ${region} AND evidence->>'date_source' = 'tmdb_regional_theatrical') OR
           (media_type = 'tv' AND tmdb_id IS NOT NULL AND evidence->>'source_url' = 'https://www.themoviedb.org/tv/' || tmdb_id::text
             AND evidence->>'date_source' IN ('tmdb_global_first_air','tmdb_global_season_air') AND evidence->>'region' IS NULL))
    ORDER BY release_date, id
  `;

  const entries: CalendarEntryDTO[] = [];
  // The best known titles come first within a day.
  const popularity = new Map<string, number>();
  const titleKey = (mediaType: unknown, tmdbId: unknown) => `${mediaType}:${tmdbId}`;
  const byEvent = new Map<string, CalendarEntryDTO>();
  const add = (entry: CalendarEntryDTO) => {
    const key = eventKey(entry);
    const existing = key ? byEvent.get(key) : undefined;
    if (!existing) {
      entries.push(entry);
      if (key) byEvent.set(key, entry);
      return;
    }
    // Preserve distinct review annotations instead of silently dropping one.
    if ((existing.dateConflict && entry.dateConflict && JSON.stringify(existing.dateConflict) !== JSON.stringify(entry.dateConflict)) ||
        (existing.seasonPremiere && entry.seasonPremiere && existing.seasonPremiere.season !== entry.seasonPremiere.season)) {
      entries.push(entry);
      return;
    }
    const extraSource = { source: entry.source ?? null, sourceUrl: entry.sourceUrl ?? null, observedAt: entry.observedAt ?? null };
    const prior = { source: existing.source ?? null, sourceUrl: existing.sourceUrl ?? null, observedAt: existing.observedAt ?? null };
    if ((extraSource.source || extraSource.sourceUrl) &&
        (extraSource.source !== prior.source || extraSource.sourceUrl !== prior.sourceUrl) &&
        !(existing.additionalSources ?? []).some(source => source.source === extraSource.source && source.sourceUrl === extraSource.sourceUrl)) {
      existing.additionalSources = [...(existing.additionalSources ?? []), extraSource];
    }
    for (const corroboration of [entry.dateCorroboration, ...(entry.additionalCorroborations ?? [])]) {
      if (!corroboration) continue;
      if (!existing.dateCorroboration) existing.dateCorroboration = corroboration;
      else if (JSON.stringify(existing.dateCorroboration) !== JSON.stringify(corroboration) &&
          !(existing.additionalCorroborations ?? []).some(item => JSON.stringify(item) === JSON.stringify(corroboration)))
        existing.additionalCorroborations = [...(existing.additionalCorroborations ?? []), corroboration];
    }
    existing.dateConflict ??= entry.dateConflict;
    existing.seasonPremiere ??= entry.seasonPremiere;
    if (entry.prominence === 'main' || existing.prominence == null) existing.prominence = entry.prominence ?? existing.prominence;
    if (!existing.cast?.length) existing.cast = entry.cast;
    if (!existing.networks?.length) existing.networks = entry.networks;
    if (!existing.listedIn?.length) existing.listedIn = entry.listedIn;
    if (entry.reviewFreshness === 'stale' || (entry.reviewFreshness === 'unknown' && existing.reviewFreshness !== 'stale') || !existing.reviewFreshness)
      existing.reviewFreshness = entry.reviewFreshness ?? existing.reviewFreshness;
    // The same event may occur in multiple digest sections. Preserve all
    // observed providers, while keeping each event and region distinct.
    existing.platforms = [...new Set([...existing.platforms, ...entry.platforms])];
    existing.platform = existing.platforms[0] ?? null;
    existing.posterUrl ??= entry.posterUrl;
    existing.overview ??= entry.overview;
    existing.rating ??= entry.rating;
    const times = [existing.observedAt, entry.observedAt].map(value => value ? Date.parse(value) : NaN);
    existing.observedAt = times.every(Number.isFinite) ? new Date(Math.min(...times)).toISOString() : null;
    const types = existing.availabilityTypes ?? {};
    for (const [name, values] of Object.entries(entry.availabilityTypes ?? {}))
      types[name] = [...new Set([...(types[name] ?? []), ...values])];
    existing.availabilityTypes = types;
  };

  for (const row of releaseRows) {
    const platforms = normalizePlatforms(row.providers);
    // A real service carrying it settles what a title alone cannot.
    if (isWithheld(row.title, row.media_type, Number(row.tmdb_id), platforms.length > 0)) continue;
    add({ releaseDate: String(row.release_date), title: row.title, language: row.language,
      mediaType: row.media_type, kind: "streaming", isTheatrical: false,
      platform: platforms[0] ?? null, platforms, region, tmdbId: Number(row.tmdb_id),
      posterUrl: row.poster_url, rating: Number(row.rating) || null,
      // A digital date with nowhere to watch it and nobody who has rated it.
      prominence: platforms.length || Number(row.rating) ? "main" : "minor",
      overview: row.overview, origin: "tmdb", originRegion: null, originReleaseDate: null,
      source: platforms.length ? "TMDB / JustWatch" : "TMDB", sourceUrl: row.evidence?.source_url ?? null, observedAt: row.evidence?.observed_at ?? null,
      availabilityTypes: row.evidence?.provider_types ?? null, evidenceStatus: "regional" });
  }
  const seenEditorialObservations = new Set<string>();
  const moved: MovedListing[] = [];
  const judged = new Set(calendarRows.filter((row) => readSignals(row.evidence)).map((row) => row.media_type));
  for (const row of calendarRows) {
    const signals = readSignals(row.evidence);
    if (signals && row.tmdb_id != null) popularity.set(titleKey(row.media_type, row.tmdb_id), signals.popularity);
    if (isWithheld(row.title, row.media_type, row.tmdb_id == null ? null : Number(row.tmdb_id), Boolean(signals?.imdb && signals.company))) continue;
    // Copies from the same Wikipedia observation are not separate releases.
    // Ignore only storage metadata and the unsupported legacy theatrical flag;
    // never merge based only on a title/date or unknown region.
    if (row.origin === 'wikipedia' && typeof row.observation_fingerprint === 'string') {
      if (seenEditorialObservations.has(row.observation_fingerprint)) continue;
      seenEditorialObservations.add(row.observation_fingerprint);
    }
    const reviewRow = { origin: row.origin, tmdb_id: row.tmdb_id, media_type: row.media_type,
      title: row.title, release_date: String(row.release_date), source_url: row.source_url,
      event_region: row.event_region, evidence: row.evidence, platform_or_distributor: row.platform_or_distributor, entry_type: row.entry_type, language: row.language };
    const review = reviewedCalendarEntry(reviewRow) ?? reviewedTmdbReviewAfterEvidence(reviewRow);
    if (review && 'suppressEvent' in review && review.suppressEvent) continue;
    // The SQL includes unverified TMDB candidates so exact manual reviews can
    // be applied. Never expose the rest merely because they were fetched.
    if (row.origin === 'tmdb_upcoming' && row.evidence == null && !review) continue;
    // TMDB deleted the listing, which was this row's only source.
    if (row.origin === 'tmdb_upcoming' && row.evidence?.tmdb_missing_since && !review) continue;
    // TMDB keeps the title but no longer gives it a date here.
    if (row.origin === 'tmdb_upcoming' && row.evidence?.date_withdrawn_since && !review) continue;
    // A reviewed date stays for its reviewer to settle.
    if (!review && dateHasMoved(String(row.release_date), row.evidence?.observed_at, row.recorded_dates)) {
      moved.push({ title: row.title, language: row.language, releaseDate: String(row.release_date) });
      continue;
    }
    if (review?.type === 'regional' && review.region !== region) continue;
    const reviewInput = { origin: row.origin, tmdb_id: row.tmdb_id, media_type: row.media_type,
      title: row.title, language: row.language, release_date: String(row.release_date), source_url: row.source_url,
      entry_type: row.entry_type, evidence: row.evidence, platform_or_distributor: row.platform_or_distributor };
    const identityReview = reviewedEditorialTmdbIdentity(reviewInput);
    const identityDateConflict = reviewedEditorialDateConflict(reviewInput);
    const identityUnverified = hasUnverifiedEditorialTmdbIdentity(row.origin, row.evidence) && !identityReview;
    if (identityReview && !('identityOnly' in identityReview && identityReview.identityOnly) && row.event_region !== region) continue;
    const suppressTitleLink = identityUnverified || (review != null && 'suppressTitleLink' in review && review.suppressTitleLink);
    const matchingTmdbEvidence = !identityUnverified && !(identityReview && 'identityOnly' in identityReview && identityReview.identityOnly) && row.tmdb_id != null && (row.media_type === 'movie' || row.media_type === 'tv') &&
      row.evidence?.source_url === `https://www.themoviedb.org/${row.media_type}/${row.tmdb_id}`;
    const globalPremiere = matchingTmdbEvidence && isGlobalAirDate(row.evidence?.date_source) && !row.event_region && row.media_type === 'tv';
    const airedSeason = globalPremiere && row.evidence.date_source === 'tmdb_global_season_air' && Number.isInteger(row.evidence.season_number)
      ? { season: row.evidence.season_number, coverage: 'First airs anywhere', source: 'TMDB', sourceUrl: row.source_url,
          checkedAt: String(row.evidence.observed_at ?? '').slice(0, 10) } : null;
    const regionalEvidence = matchingTmdbEvidence && row.media_type === 'movie' && row.event_region &&
      row.evidence?.date_source === 'tmdb_regional_theatrical';
    // Unverified editorial and legacy ticketing rows may not establish the
    // event type; a Movie label alone is insufficient. A disputed date cannot
    // inherit a type from an old distributor field unless independent evidence
    // identifies the event. Explicit global and regional evidence take priority.
    const kind = globalPremiere || review?.type === 'season' ? 'global_premiere' : review?.type === 'event' ? review.kind :
      !regionalEvidence && review?.type !== 'regional' &&
        (row.origin === 'wikipedia' || row.origin === 'district_in' || review?.type === 'conflict' || identityDateConflict) ? 'unknown' : classifyPlatform(row.entry_type, row.platform_or_distributor);
    // Lists of foreign films carry the foreign date. Once the India date is known,
    // that row would only show the same film twice, once on a day it does not open.
    const bare = !review && !identityReview && !identityDateConflict && kind === 'unknown';
    const confirmed: (RecordedDate & { tmdbId: number | null }) | null = row.confirmed ?? null;
    // The row's own TMDB id, or the one a reviewer matched it to.
    const filmId = review && 'reviewedTmdbId' in review && review.reviewedTmdbId != null ? review.reviewedTmdbId : row.tmdb_id;
    const sameFilm = confirmed != null && filmId != null && Number(confirmed.tmdbId) === Number(filmId);
    // A shared name alone counts only when the dates are close.
    const close = confirmed != null && (sameFilm || daysApart(confirmed.releaseDate, String(row.release_date)) <= 60);
    // A film's arrival on a streaming service is another event, not another cinema date.
    if (confirmed && close && kind !== 'streaming' && row.origin !== 'tmdb_upcoming' && !regionalEvidence && review?.type !== 'regional' &&
        !(bare && confirmed.releaseDate === String(row.release_date))) continue;
    // A date someone checked by hand gives way once TMDB has carried another one
    // for the same film well after that check: the film was postponed.
    if (confirmed && sameFilm && kind !== 'streaming' && (review || row.origin !== 'tmdb_upcoming') &&
        dateHasMoved(String(row.release_date), lastChecked(row.evidence?.observed_at, review?.checkedAt), [confirmed], REVIEW_HOLDS_MS)) continue;
    const parts = splitPlatformField(row.platform_or_distributor);
    const platforms = globalPremiere || review?.type === 'season' || review?.type === 'event' ? [] : kind === "streaming" ? normalizePlatforms(parts.filter(isKnownStreamer)) : parts;
    add({ releaseDate: String(row.release_date), title: row.title, language: review && 'correctedLanguage' in review ? review.correctedLanguage : row.language,
      mediaType: row.media_type ?? mediaTypeFromEntryType(row.entry_type), kind,
      isTheatrical: kind === "theatrical", platform: platforms[0] ?? null, platforms,
      region: review?.type === 'regional' ? review.region : regionalEvidence ? row.event_region : null,
      tmdbId: !suppressTitleLink ? (review && 'reviewedTmdbId' in review && review.reviewedTmdbId != null ? review.reviewedTmdbId : row.tmdb_id !== null ? Number(row.tmdb_id) : null) : null,
      // A restored or corrected identity does not verify the old row's poster.
      posterUrl: suppressTitleLink || (review && 'reviewedTmdbId' in review && review.reviewedTmdbId != null && Number(row.tmdb_id) !== review.reviewedTmdbId) ? null : row.poster_url ?? null, rating: null, overview: row.details,
      origin: "csv_seed", originRegion: row.origin_region ?? null, originReleaseDate: row.origin_release_date ?? null,
      source: review?.type === 'regional' ? [row.source, review.source].filter(Boolean).join(' / ') : (regionalEvidence || globalPremiere) && row.source && row.source.toLowerCase() !== 'tmdb' ? `${row.source} / TMDB` : row.source ?? null, sourceUrl: row.source_url ?? null,
      observedAt: regionalEvidence || globalPremiere ? row.evidence?.observed_at ?? null : review?.type === 'regional' ? review.checkedAt : null, availabilityTypes: null,
      evidenceStatus: globalPremiere ? "global" : regionalEvidence || review?.type === 'regional' ? "regional" : "unverified",
      reviewFreshness: review ? reviewFreshness(review.checkedAt) : identityReview ? reviewFreshness(identityReview.checkedAt) : identityDateConflict ? reviewFreshness(identityDateConflict.checkedAt) : null,
      seasonPremiere: review?.type === 'season' ? review : airedSeason,
      prominence: prominenceOf(row, signals, Boolean(review || identityReview || identityDateConflict), judged.has(row.media_type)),
      cast: signals?.cast, networks: signals?.networks, listedIn: signals?.listed_in_india,
      dateCorroboration: review?.type === 'corroboration' || review?.type === 'event' || review?.type === 'regional' ? review :
        review && 'additionalCorroboration' in review ? review.additionalCorroboration : identityReview,
      dateConflict: review?.type === 'conflict' ? review : identityDateConflict });
  }
  const known = (entry: CalendarEntryDTO) => popularity.get(titleKey(entry.mediaType, entry.tmdbId)) ?? 0;
  entries.sort((a, b) => a.releaseDate.localeCompare(b.releaseDate) || known(b) - known(a) || a.title.localeCompare(b.title));
  return hideRepeatedListings(entries, moved);
}
