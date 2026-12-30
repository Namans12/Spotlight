import { useState, useEffect, useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Search as SearchIcon, Loader2, Globe } from 'lucide-react';
import { searchMovies } from '@/lib/tmdb';
import { PosterCard } from '@/components/release/PosterCard';
import { FilterSelect } from '@/components/ui/filter-select';
import { fromMovie } from '@/types/digest';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { useMediaScope } from '@/hooks/useMediaScope';
import { useSeasons } from '@/hooks/useSeasons';
import { useProviders } from '@/hooks/useProviders';
import { languageName, compareByLanguageName } from '@/lib/languages';

export default function Search() {
  const wl = useWatchlistContext();
  const [params, setParams] = useSearchParams();
  const [mediaType] = useMediaScope();
  // The address says what is being searched for; the box only holds what is
  // being typed. So Back, a link and a reload all search like the button does,
  // and an answer that arrives late belongs to its own query, not to this one.
  const q = (params.get('q') ?? '').trim();
  const [query, setQuery] = useState(q);
  useEffect(() => setQuery(q), [q]);

  const search = useQuery({
    queryKey: ['tmdb', 'search', q],
    queryFn: () => searchMovies(q),
    enabled: q !== '',
    // Keeps the last results up while the next ones load, but not if they fail.
    placeholderData: keepPreviousData,
  });
  const loading = search.isFetching;
  const results = useMemo(() => (q ? search.data ?? [] : []), [q, search.data]);
  const error = !q
    ? ''
    : search.isError
      ? 'Search failed. Please try again.'
      : search.data?.length === 0 && !search.isPlaceholderData
        ? 'No results found. Try a different search term.'
        : '';

  // The topbar's Movies/Shows scope narrows what TMDB gave back, rather than
  // issuing a second, differently-scoped request.
  const scoped = mediaType === 'all' ? results : results.filter((m) => m.mediaType === mediaType);

  // Comma-joined in the URL so a deep link can carry more than one language
  // (e.g. ?language=hi,ta) the same way the Calendar language filter does.
  const languages = useMemo(() => {
    const raw = params.get('language');
    return raw ? raw.split(',').filter(Boolean) : [];
  }, [params]);
  // Options come from the media-scoped results (not yet language-filtered) so
  // picking a language never makes other options disappear from the menu.
  const languageOptions = useMemo(() => {
    const byName = new Map<string, string>();
    for (const m of scoped) {
      if (!m.originalLanguage) continue;
      const name = languageName(m.originalLanguage);
      if (!byName.has(name)) byName.set(name, m.originalLanguage);
    }
    return [...byName.values()].sort(compareByLanguageName);
  }, [scoped]);

  // Matched by display name, not raw code, so a data quirk like 'cn'/'zh' both
  // meaning Chinese doesn't split into two silently-different filter options.
  const selectedLanguageNames = useMemo(() => new Set(languages.map(languageName)), [languages]);
  const visible =
    selectedLanguageNames.size > 0
      ? scoped.filter((m) => m.originalLanguage && selectedLanguageNames.has(languageName(m.originalLanguage)))
      : scoped;
  const selectedLanguageLabel = [...selectedLanguageNames].join(', ');
  const seasonsFor = useSeasons(visible);
  const providersFor = useProviders(visible);

  function updateLanguages(next: string[]) {
    const updated = new URLSearchParams(params);
    if (next.length === 0) updated.delete('language');
    else updated.set('language', next.join(','));
    setParams(updated, { replace: true });
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = query.trim();
    if (!next) return;
    if (next === q) {
      void search.refetch();
      return;
    }
    // Merge rather than replace: a bare { q } would drop the topbar's ?type.
    const updated = new URLSearchParams(params);
    updated.set('q', next);
    setParams(updated, { replace: true });
  };

  return (
    <div className="space-y-4">
      <h1 className="sr-only">Search films and series</h1>
      <form role="search" onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="relative flex-1">
          <span className="absolute inset-y-0 left-3.5 inline-flex items-center">
            <SearchIcon size={16} className="text-muted-foreground shrink-0" />
          </span>
          <input
            type="text"
            aria-label="Search films and series"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search movies, TV shows, anime..."
            className="h-control-lg w-full rounded-xl border border-border bg-card pl-10 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent/40 focus:outline-none focus:ring-2 focus:ring-accent/40"
          />
        </div>
        <button
          type="submit"
          aria-label="Search"
          className="inline-flex h-control-lg shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-5 text-sm font-semibold leading-none text-accent-foreground transition-all hover:brightness-110 disabled:opacity-50"
        >
          {loading ? <Loader2 size={16} className="animate-spin shrink-0" /> : <SearchIcon size={16} className="shrink-0" />}
          <span className="hidden sm:inline">{loading ? 'Searching...' : 'Search'}</span>
        </button>
      </form>

      {error && (
        <div role="alert" className="p-3 bg-danger/10 border border-danger/20 rounded-xl">
          <p className="text-xs text-danger font-medium">{error}</p>
        </div>
      )}

      {languageOptions.length > 0 && (
        <FilterSelect
          multiple
          label="Language"
          allLabel="All languages"
          icon={<Globe size={16} />}
          value={languages}
          onChange={updateLanguages}
          options={languageOptions}
          getLabel={languageName}
        />
      )}

      {visible.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {visible.length} {visible.length === 1 ? 'result' : 'results'}
          {mediaType !== 'all' && ` in ${mediaType === 'movie' ? 'movies' : 'shows'}`}
          {selectedLanguageLabel && ` · ${selectedLanguageLabel}`}
        </p>
      )}

      {results.length > 0 && scoped.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">
          {results.length} {results.length === 1 ? 'result' : 'results'}, but none are{' '}
          {mediaType === 'movie' ? 'movies' : 'shows'} - switch to All in the topbar to see them.
        </p>
      )}

      {scoped.length > 0 && visible.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">
          {scoped.length} {scoped.length === 1 ? 'result' : 'results'}, but none in {selectedLanguageLabel} -{' '}
          <button type="button" onClick={() => updateLanguages([])} className="text-accent hover:underline">
            clear the language filter
          </button>
          .
        </p>
      )}

      <div className="poster-flow">
        {visible.map((movie) => (
          <PosterCard
            key={`${movie.mediaType}-${movie.id}`}
            item={fromMovie(movie)}
            linkTo={`/title/${movie.mediaType}/${movie.id}`}
            seasons={seasonsFor(movie.mediaType, movie.id)}
            providers={providersFor(movie.mediaType, movie.id)}
            onAddToWatchlist={() => wl.addToWatchlist(movie)}
            onAddToWatchLater={() => wl.addToWatchLater(movie)}
            onToggleWatched={() => wl.toggleWatched(movie)}
            watched={wl.isWatched(movie.mediaType, movie.id)}
          />
        ))}
      </div>

      {!q && (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
          <SearchIcon size={40} strokeWidth={1.5} className="mb-3 opacity-30 shrink-0" />
          <p className="text-sm font-medium">Search for movies & TV shows</p>
          <p className="text-xs mt-1">Hindi, English, Korean, and 100+ languages</p>
        </div>
      )}
    </div>
  );
}
