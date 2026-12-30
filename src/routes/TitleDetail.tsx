import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchTitleDetail, titleDetailToMovie } from '@/lib/tmdbDetail';
import { useAuth } from '@/hooks/useAuth';
import { useGenres } from '@/hooks/useProviders';
import { useSignInState } from '@/hooks/useSignInState';
import { LoadError } from '@/components/system/LoadError';
import { genreNames } from '@/lib/genres';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { ActionButton } from '@/components/watchlist/ActionButton';
import { WatchedToggle } from '@/components/watchlist/WatchedToggle';
import { TasteThumbs } from '@/components/watchlist/TasteThumbs';
import { PosterRow } from '@/components/release/PosterRow';
import { useRelations } from '@/hooks/useRelations';
import { hasAnyRelations, hasChain } from '@/lib/relations';
import { titleDetailMeta } from '../../shared/seo';
import { useDocumentMeta, siteUrl } from '@/hooks/useDocumentMeta';
import { getYouMayAlsoLike, getCredits, type MediaType } from '@/lib/tmdb';
import { listOffers } from '@/lib/pickScore';
import { withoutWatched } from '@/lib/watched';
import { buildTaste, rerankByTaste } from '@/lib/taste';
import { RatingBadges } from '@/components/release/RatingBadges';
import { useRating } from '@/hooks/useRatings';
import { hasAnyScore } from '@/lib/ratings';
import { tmdbBackdrop, tmdbPoster, tmdbLogo } from '@/lib/tmdbImage';
import { formatRuntime, formatRuntimeLong, mediaLabel } from '@/lib/format';
import { FallbackImage } from '@/components/ui/fallback-image';
import { CastRow } from '@/components/title/CastRow';
import { FactsPanel } from '@/components/title/FactsPanel';
import { SeasonProgress } from '@/components/title/SeasonProgress';
import { TrailerCard } from '@/components/title/TrailerCard';
import {
  ArrowLeft,
  ImageOff,
  Star,
  Clock,
  ExternalLink,
  Plus,
  Loader2,
  Sparkles,
  ListOrdered,
  Popcorn,
  ChevronRight,
  ChevronDown,
  Layers,
} from 'lucide-react';

/** Rated titles whose genres are looked up; each is a TMDB call on the server. */
const TASTE_TITLES = 40;

export default function TitleDetail() {
  const { type, id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  // 'default' means this entry has no history behind it in this tab — a
  // fresh load, a deep link, or a reload — so there is nothing to go back to.
  // Every other value means the user actually navigated here from within the
  // app (Calendar, Search, Home, ...), and should land back on exactly that,
  // not always on Home regardless of where they came from.
  const goBack = () => (location.key === 'default' ? navigate('/') : navigate(-1));
  const mediaType = type === 'tv' ? 'tv' : 'movie';
  const tmdbId = Number(id);
  const { isAuthenticated } = useAuth();
  const signInState = useSignInState();
  const wl = useWatchlistContext();
  // Visible by default — every other surface (Home, Browse, Search) shows its
  // recommendation rows without an extra click, so hiding this one behind a
  // toggle read as broken rather than collapsed. The toggle still exists for
  // anyone who'd rather close it.
  const [showRecommendations, setShowRecommendations] = useState(true);

  // Depth 1 is all this page needs: it only asks "is there anything to go and
  // look at". The connections view does the real walk at MAX_DEPTH.
  const relationsQuery = useRelations(mediaType, tmdbId, 1);
  const relations = relationsQuery.data;
  const showConnections = hasAnyRelations(relations);
  const isChain = hasChain(relations);

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['tmdb', 'detail', mediaType, tmdbId],
    queryFn: () => fetchTitleDetail(mediaType, tmdbId),
    enabled: Number.isFinite(tmdbId),
    staleTime: 60 * 60_000,
  });

  const recommendationsQuery = useQuery({
    queryKey: ['tmdb', 'you-may-also-like', mediaType, tmdbId],
    queryFn: () => getYouMayAlsoLike(mediaType as MediaType, tmdbId),
    enabled: Number.isFinite(tmdbId),
    staleTime: 60 * 60_000,
  });
  // A suggestion the reader has already taken is not a weaker suggestion, it
  // is not a suggestion — so seen titles are dropped here rather than ranked
  // down. Filtered in the browser rather than server-side on purpose: the
  // /you-may-also-like response is shared by every reader through the edge
  // cache, and personalising it would make that cache per-user.
  // Reranked in the browser rather than on the server: /you-may-also-like is
  // shared by every reader through the edge cache, and personalising it there
  // would make that cache per-user. Taste only nudges — the server ranked
  // these on real evidence about these specific titles (shared director, cast,
  // franchise), and a broad preference must not be able to overrule that.
  // Saved titles carry no genres and suggestions only genre ids, so both are
  // named first. Without that, taste came down to language and decade.
  const rated = wl.watched
    .filter((item) => wl.opinionFor(item.mediaType, item.id) !== null)
    .slice(0, TASTE_TITLES);
  const genresFor = useGenres(rated);
  const taste = buildTaste(rated.map((item) => ({ ...item, genres: genresFor(item.mediaType, item.id) })), wl.opinions);
  const recommendations = rerankByTaste(
    withoutWatched(recommendationsQuery.data ?? [], wl.watchedKeys)
      .map((item) => ({ ...item, genres: genreNames(item.mediaType, item.genreIds) })),
    taste,
  );
  const ratingQuery = useRating(mediaType, tmdbId);

  // Its own request rather than folded into /detail: credits are a separate
  // TMDB call either way, and keeping them separate means the page paints its
  // hero from the detail response without waiting on a cast list nobody has
  // scrolled to yet. Cached for a day — a released film's billing does not
  // change.
  const creditsQuery = useQuery({
    queryKey: ['tmdb', 'credits', mediaType, tmdbId],
    queryFn: () => getCredits(mediaType as MediaType, tmdbId),
    enabled: Number.isFinite(tmdbId),
    staleTime: 24 * 60 * 60_000,
  });
  const credits = creditsQuery.data;

  // Above the loading guard: hooks cannot be conditional. Null while the
  // detail loads, which leaves any prerendered tags untouched.
  useDocumentMeta(
    data
      ? titleDetailMeta(
          {
            title: data.title,
            mediaType,
            tmdbId,
            releaseDate: data.releaseDate || null,
            overview: data.overview,
            posterUrl: data.posterUrl,
          },
          siteUrl(),
        )
      : null,
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="animate-spin text-accent" size={20} />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={goBack}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={16} className="shrink-0" /> Back
        </button>
        <LoadError message="Could not load this title." onRetry={refetch} retrying={isFetching} />
      </div>
    );
  }

  const year = data.releaseDate?.slice(0, 4);
  const movie = titleDetailToMovie(data);
  // Full-bleed but content-column width, not viewport width — 700 lands the
  // 1x bucket on w780 rather than the previous flat w1280.
  const backdrop = tmdbBackdrop(data.backdropUrl, 700);
  const poster = tmdbPoster(data.posterUrl, 112); // sm:w-28 = 112px
  // Present for a minority of titles — mostly wide studio releases — so this
  // is deliberately additive rather than a redesign of the hero: when it's
  // null the page looks exactly as it did before.
  const logo = tmdbLogo(data.logoPath, 220);
  // "1 hr 33 min", not "93m". A runtime is a claim on someone's evening, and
  // minutes-only makes them do the division themselves. One helper, so the
  // hero line and the facts panel can never disagree.
  const runtimeLabel = formatRuntime(data.runtime);

  return (
    <div className="space-y-5 -mt-6">
      <div className="relative -mx-4 sm:-mx-6 rounded-b-2xl overflow-hidden">
        <FallbackImage
          image={backdrop}
          className="w-full h-52 sm:h-72 lg:h-96 object-cover object-top"
          fallback={<div className="w-full h-40 bg-secondary" />}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/60 to-transparent" />
        <button
          type="button"
          onClick={goBack}
          aria-label="Back"
          className="absolute top-4 left-4 inline-flex items-center justify-center w-9 h-9 rounded-lg bg-background/70 text-foreground backdrop-blur-sm hover:bg-background/90 transition-all"
        >
          <ArrowLeft size={16} />
        </button>
        {/* The title's own logo art, where TMDB has one, in place of a
            plain-text heading over the backdrop — the single change that
            makes this look like the studio's own poster rather than a
            listing page. drop-shadow rather than a background plate: the
            gradient behind it already darkens the backdrop enough to read
            most marks, and a plate would fight logos that already carry
            their own background treatment.

            bottom-20/sm:bottom-24 rather than a small offset from the edge:
            the poster+title row right below this backdrop is pulled UP over
            it by -mt-16/-mt-20 (see that row's own className) so it can
            overlap the backdrop's bottom edge — that's deliberate there, but
            it means the last 64px (mobile) / 80px (sm) of this backdrop is
            actually covered by the poster once it paints. A logo positioned
            close to the bottom edge, as this originally was, rendered mostly
            hidden behind the poster with only a sliver peeking out above
            it — caught by checking the element's actual rendered rect against
            the poster row's computed position, not by eye; at a glance it
            looked like rendering garbage rather than an overlap. */}
        {logo && (
          <img
            src={logo.src}
            srcSet={logo.srcSet}
            alt=""
            decoding="async"
            className="absolute bottom-20 sm:bottom-24 left-4 max-w-[65%] max-h-14 sm:max-h-20 object-contain object-left-bottom drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]"
          />
        )}
      </div>

      <div className="px-1 -mt-16 sm:-mt-20 relative flex gap-4 items-end">
        <div className="w-24 h-36 sm:w-28 sm:h-40 rounded-xl overflow-hidden bg-secondary border-2 border-background shrink-0 shadow-lg">
          <FallbackImage
            image={poster}
            className="w-full h-full object-cover"
            fallback={
              <div className="no-poster-stripes grid h-full place-items-center text-muted-foreground">
                <ImageOff size={40} strokeWidth={1.5} aria-hidden />
              </div>
            }
          />
        </div>
        <div className="min-w-0 pb-1">
          {/* Visually replaced by the logo art over the backdrop when one
              exists — sr-only rather than removed, so the real title text
              stays in the DOM for screen readers and for a crawler reading
              this page (this component isn't what a search engine indexes;
              scripts/prerender.ts's static HTML is — but keeping the two
              paths saying the same thing is the whole point of that file). */}
          <h1
            className={
              logo
                ? 'sr-only'
                : 'font-display text-xl sm:text-2xl font-bold text-foreground leading-tight'
            }
          >
            {data.title}
          </h1>
          <div className="flex items-center gap-2.5 mt-1.5 text-xs text-muted-foreground flex-wrap">
            <span className="font-semibold text-accent">{mediaLabel(data.mediaType)}</span>
            {year && <span>{year}</span>}
            {data.certification && (
              <span
                className="rounded border border-border px-1.5 py-px text-[10px] font-semibold uppercase"
                title={`Rated ${data.certification.value} (${data.certification.region})`}
              >
                {data.certification.value}
              </span>
            )}
            {data.mediaType === 'tv' && data.numberOfSeasons && (
              <span className="inline-flex items-center gap-1">
                <Layers size={14} /> {data.numberOfSeasons} {data.numberOfSeasons === 1 ? 'season' : 'seasons'}
              </span>
            )}
            {runtimeLabel && (
              <span className="inline-flex items-center gap-1" title={formatRuntimeLong(data.runtime) ?? undefined}>
                <Clock size={14} /> {runtimeLabel}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Its own row rather than crammed into the meta line above: these are
          the numbers people came to check, and at 11px between a year and a
          runtime they read as trivia. The TMDB score is the fallback so the
          row is never empty while the ratings cache is still filling. */}
      <div className="px-1">
        {hasAnyScore(ratingQuery.data) ? (
          <RatingBadges rating={ratingQuery.data} size="lg" />
        ) : (
          data.rating != null && data.rating > 0 && (
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-gold" title="TMDB user score">
              <Star size={16} fill="currentColor" /> {data.rating.toFixed(1)}
              <span className="text-[11px] font-normal text-muted-foreground">TMDB</span>
            </span>
          )
        )}
      </div>

      {data.genres.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-1">
          {data.genres.map((g) => (
            <span key={g} className="text-[11px] px-2 py-1 rounded-full bg-secondary text-secondary-foreground font-medium">
              {g}
            </span>
          ))}
        </div>
      )}

      <div className="px-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Where to watch in India</p>
        <p className="text-sm text-accent font-medium">{data.availability === undefined
          ? data.providers.length ? data.providers.join(' · ') : 'Availability unknown'
          : data.availability.length ? listOffers(data.availability) : 'Availability unknown'}</p>
        <p className="mt-1 text-xs text-muted-foreground">Watch options by JustWatch.{data.watchUrl && <> <a href={data.watchUrl} target="_blank" rel="noopener noreferrer" className="underline">Check watch options</a></>}</p>
      </div>

      {data.tagline && (
        <p className="px-1 text-sm italic text-muted-foreground">&ldquo;{data.tagline}&rdquo;</p>
      )}

      {data.overview && <p className="px-1 text-sm text-foreground/90 leading-relaxed">{data.overview}</p>}

      <div className="px-1 flex flex-wrap items-center gap-2">
        {isAuthenticated ? (
          <>
            <ActionButton
              onClick={() => wl.addToWatchlist(movie)}
              icon={<Plus size={16} />}
              label="Watchlist"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-foreground text-xs font-semibold hover:brightness-110 active:scale-95 transition-all"
              successClassName="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-watched/20 text-watched text-xs font-semibold"
            />
            <ActionButton
              onClick={() => wl.addToWatchLater(movie)}
              icon={<Clock size={16} />}
              label="Watch Later"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-secondary text-secondary-foreground text-xs font-medium hover:bg-card-hover active:scale-95 transition-all"
              successClassName="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-watched/20 text-watched text-xs font-medium"
            />
            <WatchedToggle
              variant="detail"
              watched={wl.isWatched(mediaType, tmdbId)}
              onToggle={() => wl.toggleWatched(movie)}
            />
            {/* Only once it is marked seen. A thumb on something unwatched
                would be answering a different question, and one control
                meaning both is the conflation this exists to undo. */}
            {wl.isWatched(mediaType, tmdbId) && (
              <TasteThumbs
                opinion={wl.opinionFor(mediaType, tmdbId)}
                onSet={(liked) => wl.setOpinion(mediaType, tmdbId, liked)}
              />
            )}
          </>
        ) : (
          <Link to="/login" state={signInState} className="text-xs text-muted-foreground hover:text-foreground underline">
            Sign in to add this to your watchlist
          </Link>
        )}
        <a
          href={data.tmdbUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground ml-auto"
        >
          View on TMDB <ExternalLink size={14} />
        </a>
      </div>

      {/* Two doors, deliberately unequal. "What does this assume I've seen" is
          a sharper question than "what else might I like", so relations get a
          screen of their own while recommendations stay folded away here. Both
          self-hide when there's nothing behind them. */}
      {(showConnections || recommendations.length > 0) && (
        <div className="px-1 pt-1 flex flex-wrap gap-2">
          {showConnections && (
            <Link
              to={`/title/${mediaType}/${tmdbId}/connections`}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-secondary text-secondary-foreground text-xs font-semibold hover:bg-card-hover active:scale-95 transition-all"
            >
              <span className="text-accent">{isChain ? <ListOrdered size={16} /> : <Popcorn size={16} />}</span>
              {isChain ? 'Watch order' : 'Can Watch'}
              <ChevronRight size={14} className="text-muted-foreground" />
            </Link>
          )}
          {recommendations.length > 0 && (
            <button
              type="button"
              onClick={() => setShowRecommendations((open) => !open)}
              aria-expanded={showRecommendations}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-secondary text-secondary-foreground text-xs font-medium hover:bg-card-hover active:scale-95 transition-all"
            >
              <span className="text-accent">
                <Sparkles size={16} />
              </span>
              You may also like
              <ChevronDown
                size={14}
                className={`text-muted-foreground transition-transform duration-200 ${showRecommendations ? 'rotate-180' : ''}`}
              />
            </button>
          )}
        </div>
      )}

      {/* Series only, and only for someone signed in: progress is a personal
          fact with nowhere to live otherwise. Not before their list has
          loaded either: "Start" shown to someone on season 4 is one tap away
          from saving episode 1 over their place. */}
      {data.mediaType === 'tv' && isAuthenticated && !wl.isLoading && !wl.isError && (
        <SeasonProgress
          seasons={data.seasons}
          progress={wl.progressFor(tmdbId)}
          onSet={(season, episode) => wl.setProgress(tmdbId, season, episode)}
          onAdvance={() => wl.advanceProgress(tmdbId, data.seasons)}
        />
      )}

      <FactsPanel detail={data} />

      {data.trailer && <TrailerCard trailer={data.trailer} />}

      {credits && <CastRow cast={credits.cast} director={credits.directors[0] ?? null} />}

      {showRecommendations && recommendations.length > 0 && (
        <div className="px-1">
          <PosterRow
            title="You may also like"
            icon={<Sparkles size={20} />}
            items={recommendations}
            // The strongest reason only. A card carrying "Also stars Ranbir
            // Kapoor" is a suggestion; three stacked reasons is a debug dump.
            // Blank for the purely behavioural picks, which have nothing
            // specific to say beyond "people who watched this watched that".
            reasonFor={(movie) =>
              recommendations.find((r) => r.id === movie.id && r.mediaType === movie.mediaType)?.reasons[0] ?? null
            }
          />
        </div>
      )}
    </div>
  );
}
