import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Eye, Plus, ThumbsDown, TvMinimal } from 'lucide-react';
import { providerKey } from '@/lib/providers';
import { MOODS, tonightPicks, type Mood, type TonightFilters } from '@/lib/tonight';
import { feedbackWeights, recordTonightFeedback, type TonightFeedbackKind, type TonightFeedbackMap } from '@/lib/tonightFeedback';
import { availabilityTier, describeOffers } from '@/lib/pickScore';
import type { DuelCandidate } from '@/lib/duel';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { useAuth } from '@/hooks/useAuth';
import { useSignInState } from '@/hooks/useSignInState';
import { usePickPool } from '@/hooks/usePickPool';
import { useDocumentMeta, siteUrl } from '@/hooks/useDocumentMeta';
import { staticRouteMeta } from '../../shared/seo';
import { languageName } from '@/lib/languages';
import { tmdbPoster } from '@/lib/tmdbImage';
import { cn } from '@/lib/utils';
import { mediaLabel } from '@/lib/format';
import { MetaLine } from '@/components/ui/meta-line';
import { SectionHeading } from '@/components/ui/section-heading';
import { PickTabs } from '@/components/layout/PickTabs';
import { useStoredState } from '@/hooks/useStoredState';
import { Segmented } from '@/components/ui/segmented';

const DEFAULTS: TonightFilters = { mood: '', maxMinutes: null, language: '', services: [], includeRentBuy: false, mediaType: '' };
const COMMON_SERVICES = ['Netflix', 'Amazon Prime', 'JioHotstar', 'ZEE5', 'SonyLIV'];
const LANGUAGES = ['en', 'hi', 'ta', 'te', 'ml', 'kn', 'bn', 'mr', 'pa', 'gu'];
const CONTROL = 'mt-1.5 h-10 w-full rounded-lg border border-border bg-secondary px-3 py-2 text-sm text-foreground';
const CHIP = 'inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-xs transition-colors hover:border-accent/40';
const CHIP_ON = 'border-accent bg-accent/15 text-foreground';
const SHOWN = 3;

// Segmented needs a non-empty id for "both".
const FORMATS = [{ id: 'both', label: 'Both' }, { id: 'movie', label: 'Movies' }, { id: 'tv', label: 'Shows' }] as const;
const MOOD_CHOICES: { id: Mood | ''; label: string }[] =
  [{ id: '', label: 'Any mood' }, ...(Object.keys(MOODS) as Mood[]).map((id) => ({ id, label: MOODS[id].label }))];

type Usual = Partial<Pick<TonightFilters, 'language' | 'services' | 'includeRentBuy'>>;
const isUsual = (value: unknown): value is Usual => {
  if (typeof value !== 'object' || value === null) return false;
  const { language, services, includeRentBuy } = value as Record<string, unknown>;
  return typeof language === 'string' && Array.isArray(services) && services.every((name) => typeof name === 'string') && typeof includeRentBuy === 'boolean';
};

const FEEDBACK: { kind: TonightFeedbackKind; label: string; icon: React.ReactNode }[] = [
  { kind: 'not_interested', label: 'Not for me', icon: <ThumbsDown size={16} /> },
  { kind: 'already_watched', label: 'Already watched', icon: <Eye size={16} /> },
  { kind: 'not_available', label: 'Not available', icon: <TvMinimal size={16} /> },
];
const PICK_BUTTON = 'inline-flex h-control items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors disabled:opacity-60';

export default function Tonight() {
  useDocumentMeta(staticRouteMeta('/tonight', siteUrl()));
  const wl = useWatchlistContext();
  const { isAuthenticated } = useAuth();
  const signInState = useSignInState();
  // Mood changes nightly. What you pay for and the language you watch in do not.
  const [usual, setUsual] = useStoredState<Usual>('spotlight:tonight-usual', {}, isUsual);
  const [filters, setFilters] = useState<TonightFilters>(() => ({ ...DEFAULTS, ...usual }));
  const [feedback, setFeedback] = useState<TonightFeedbackMap>({});
  const [offset, setOffset] = useState(0);
  const [allServices, setAllServices] = useState(false);
  const pendingSaves = useRef(new Set<string>());
  const [saving, setSaving] = useState<Set<string>>(() => new Set());
  const [saveErrors, setSaveErrors] = useState<Set<string>>(() => new Set());

  const pool = usePickPool({
    mediaType: filters.mediaType,
    genres: filters.mood ? MOODS[filters.mood].genres : undefined,
    language: filters.language,
    maxMinutes: filters.maxMinutes,
    includeRentBuy: filters.includeRentBuy,
  });
  const { candidates, taste, offersFor } = pool;
  const choices = useMemo(
    () => tonightPicks(candidates.filter((item) => !feedback[providerKey(item.mediaType, item.id)]), filters, taste, offersFor, feedbackWeights(feedback)),
    [candidates, feedback, filters, taste, offersFor],
  );
  const visible = choices.slice(offset, offset + SHOWN);
  const atEnd = offset + SHOWN >= choices.length;

  const listed = Object.values(pool.availability ?? {}).flat().map((offer) => offer.provider);
  const otherServices = [...new Set([...listed, ...filters.services])].filter((service) => !COMMON_SERVICES.includes(service)).sort();
  // A chosen service stays visible, or its filter would be on with nothing to show it.
  const services = [...COMMON_SERVICES, ...otherServices.filter((service) => allServices || filters.services.includes(service))];
  const hiddenFilters = [filters.maxMinutes, filters.language, filters.services.length, filters.includeRentBuy].filter(Boolean).length;
  const saved = new Set([...wl.watchlist, ...wl.watchLater, ...Object.values(wl.customListItems).flat()].map((item) => providerKey(item.mediaType, item.id)));

  const update = (change: Partial<TonightFilters>) => {
    const next = { ...filters, ...change };
    setFilters(next);
    setUsual({ language: next.language, services: next.services, includeRentBuy: next.includeRentBuy });
    setOffset(0);
  };
  const giveFeedback = (candidate: DuelCandidate, kind: TonightFeedbackKind) => {
    setFeedback((current) => ({ ...current, [providerKey(candidate.mediaType, candidate.id)]: recordTonightFeedback(candidate, kind) }));
    setOffset(0);
  };
  const save = async (candidate: DuelCandidate) => {
    const key = providerKey(candidate.mediaType, candidate.id);
    if (pendingSaves.current.has(key)) return;
    pendingSaves.current.add(key);
    setSaving(new Set(pendingSaves.current));
    setSaveErrors((current) => { const next = new Set(current); next.delete(key); return next; });
    try {
      if (!await wl.addToWatchlistAsync(candidate)) throw new Error('Not signed in');
    } catch {
      setSaveErrors((current) => new Set(current).add(key));
    } finally {
      pendingSaves.current.delete(key);
      setSaving(new Set(pendingSaves.current));
    }
  };

  return (
    <div className="max-w-4xl space-y-6 pb-10">
      <PickTabs />
      <header className="space-y-2">
        <h1 className="font-display text-3xl sm:text-4xl font-bold">What are we watching tonight?</h1>
        <p className="text-sm text-muted-foreground">
          {isAuthenticated && !wl.isError ? 'Picked from your list, what you liked, and what streams in India.' : 'Well-rated titles you can stream in India.'}
        </p>
      </header>

      <div className="space-y-4">
        <Segmented
          options={[...FORMATS]}
          value={filters.mediaType || 'both'}
          onChange={(id) => update({ mediaType: id === 'both' ? '' : id })}
          aria-label="Movies or shows"
          className="w-fit"
        />
        <div role="group" aria-label="Mood" className="flex flex-wrap gap-2">
          {MOOD_CHOICES.map((mood) => (
            <button key={mood.label} type="button" aria-pressed={filters.mood === mood.id} onClick={() => update({ mood: mood.id })}
              className={cn(CHIP, filters.mood === mood.id && CHIP_ON)}>
              {mood.label}
            </button>
          ))}
        </div>
        <details className="rounded-xl border border-border bg-card">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">
            More filters{hiddenFilters > 0 && <span className="font-normal text-muted-foreground"> · {hiddenFilters} on</span>}
          </summary>
          <div className="space-y-5 border-t border-border p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-xs font-semibold">Time available
                <select className={CONTROL} value={filters.maxMinutes ?? ''} onChange={(e) => update({ maxMinutes: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Any length</option><option value="45">Up to 45 minutes</option><option value="90">Up to 90 minutes</option>
                  <option value="120">Up to 2 hours</option><option value="180">Up to 3 hours</option>
                </select>
                <span className="mt-1.5 block font-normal text-muted-foreground">For shows, this is one episode. Titles with no known length are left out.</span>
              </label>
              <label className="block text-xs font-semibold">Original language
                <select className={CONTROL} value={filters.language} onChange={(e) => update({ language: e.target.value })}>
                  <option value="">Any language</option>
                  {LANGUAGES.map((code) => <option key={code} value={code}>{languageName(code)}</option>)}
                </select>
              </label>
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-xs font-semibold">Only on these services</legend>
              <div className="flex flex-wrap gap-2">
                {services.map((service) => (
                  <label key={service} className={cn(CHIP, 'has-checked:border-accent has-checked:bg-accent/15 has-checked:text-foreground')}>
                    <input type="checkbox" checked={filters.services.includes(service)}
                      onChange={() => update({ services: filters.services.includes(service) ? filters.services.filter((s) => s !== service) : [...filters.services, service] })} />
                    {service}
                  </label>
                ))}
                {otherServices.length > 0 && (
                  <button type="button" aria-expanded={allServices} onClick={() => setAllServices((open) => !open)} className="min-h-9 px-2 text-xs underline">
                    {allServices ? 'Fewer services' : 'More services'}
                  </button>
                )}
              </div>
              <label className="flex min-h-9 items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={filters.includeRentBuy} onChange={(e) => update({ includeRentBuy: e.target.checked })} /> Include titles to rent or buy
              </label>
            </fieldset>
          </div>
        </details>
      </div>

      {wl.isError && (
        <div role="status" className="text-sm text-muted-foreground">
          Your list could not be loaded, so you may have seen some of these. <button type="button" className="underline" onClick={() => void wl.refetch()}>Load it again</button>
        </div>
      )}
      {pool.sourcesFailed && (
        <div role="status" className="text-sm text-muted-foreground">
          Some titles could not be loaded, so there is less to choose from. <button type="button" className="underline" onClick={pool.retrySources}>Load them again</button>
        </div>
      )}
      {pool.detailsFailed && (
        <div role="status" className="text-sm text-muted-foreground">
          Availability and runtime could not be checked. Remove those filters or <button type="button" className="underline" onClick={pool.retryDetails}>try again</button>.
        </div>
      )}
      {!pool.detailsFailed && pool.detailsPartial && (
        <div role="status" className="text-sm text-muted-foreground">
          Some availability and runtime checks failed, so filters may hide options. <button type="button" className="underline" onClick={pool.retryDetails}>Try those checks again</button>
        </div>
      )}

      <section aria-labelledby="tonight-results" className="space-y-3">
        <SectionHeading id="tonight-results" title="Your options" />
        {Object.keys(feedback).length > 0 && (
          <p className="text-xs text-muted-foreground" role="status">
            Your feedback counts until you leave this page. <button type="button" className="underline" onClick={() => { setFeedback({}); setOffset(0); }}>Clear feedback</button>
          </p>
        )}
        {!pool.ready ? (
          <p role="status" className="rounded-xl bg-card p-4 text-sm text-muted-foreground">Finding options…</p>
        ) : visible.length === 0 ? (
          <p className="rounded-xl bg-card p-4 text-sm text-muted-foreground">
            Nothing matches all of that. Try fewer filters, include rentals, or <Link className="underline" to="/duel">choose between pairs instead</Link>.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            {visible.map(({ candidate, reasons, offers }) => {
              const key = providerKey(candidate.mediaType, candidate.id);
              const poster = tmdbPoster(candidate.posterPath ? `https://image.tmdb.org/t/p/w342${candidate.posterPath}` : null, 96);
              return (
                <article key={key} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
                  <div className="flex gap-3">
                    {poster && <img src={poster.src} alt="" className="aspect-[2/3] w-20 shrink-0 self-start rounded-lg bg-secondary object-cover" />}
                    <div className="min-w-0">
                      <h3 className="font-semibold leading-snug">{candidate.title}</h3>
                      <MetaLine className="mt-1" parts={[mediaLabel(candidate.mediaType), candidate.releaseDate.slice(0, 4), languageName(candidate.originalLanguage)]} />
                    </div>
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">{reasons.map((reason) => <li key={reason}>• {reason}</li>)}</ul>
                  <p className={cn('text-xs', availabilityTier(offers, filters.includeRentBuy) === 0 ? 'text-foreground' : 'text-muted-foreground')}>
                    {offers?.length ? describeOffers(offers) : offers ? 'No India streaming listing found' : 'Availability unknown in India'}
                  </p>
                  <div className="mt-auto space-y-2 pt-1">
                    <div className="grid grid-cols-2 gap-2">
                      <Link className={cn(PICK_BUTTON, 'bg-accent text-accent-foreground hover:brightness-110')} to={`/title/${candidate.mediaType}/${candidate.id}`}>Details</Link>
                      {isAuthenticated
                        ? <button type="button" disabled={saved.has(key) || saving.has(key)} onClick={() => void save(candidate)} className={cn(PICK_BUTTON, 'bg-secondary text-secondary-foreground hover:bg-card-hover')}>
                            {saved.has(key) ? <Check size={16} /> : <Plus size={16} />}{saved.has(key) ? 'Saved' : saving.has(key) ? 'Saving…' : 'Save'}
                          </button>
                        : <Link to="/login" state={signInState} className={cn(PICK_BUTTON, 'bg-secondary text-secondary-foreground hover:bg-card-hover')}>Sign in to save</Link>}
                    </div>
                    <div role="group" className="grid grid-cols-3 gap-2" aria-label={`Feedback for ${candidate.title}`}>
                      {FEEDBACK.map(({ kind, label, icon }) => (
                        <button key={kind} type="button" aria-label={label} title={label} onClick={() => giveFeedback(candidate, kind)}
                          className={cn(PICK_BUTTON, 'px-0 text-muted-foreground hover:bg-secondary hover:text-foreground')}>
                          {icon}
                        </button>
                      ))}
                    </div>
                  </div>
                  {saveErrors.has(key) && <p role="alert" className="text-xs text-muted-foreground">Could not save this title. Please try again.</p>}
                </article>
              );
            })}
          </div>
        )}
        {pool.ready && choices.length > SHOWN && (
          <button type="button" onClick={() => setOffset(atEnd ? 0 : offset + SHOWN)}
            className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground hover:brightness-110 max-sm:w-full max-sm:py-3">
            {atEnd ? 'Back to the first picks' : 'Show 3 more'}
          </button>
        )}
        <p className="text-xs text-muted-foreground">Availability from JustWatch via TMDB; it can change.</p>
      </section>
    </div>
  );
}
