const LINK = 'text-foreground underline underline-offset-2 hover:text-accent';

/** Where the data comes from. TMDB's terms ask for its logo and this notice
 *  inside the app itself, so a mention in the repository is not enough. */
export default function Credits() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-display text-2xl font-bold">Credits</h1>
      <section aria-labelledby="credits-tmdb" className="space-y-3 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
        <h2 id="credits-tmdb" className="font-display text-base font-semibold text-foreground">Titles, posters and dates</h2>
        <a href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer" className="inline-block">
          <img src="/tmdb-logo.svg" alt="TMDB" width="72" height="52" />
        </a>
        <p>This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</p>
        <p className="text-xs">
          TMDB logo by Travis Bell, unmodified ·{' '}
          <a href="https://commons.wikimedia.org/wiki/File:Tmdb.new.logo.svg" target="_blank" rel="noopener noreferrer" className={LINK}>source</a> ·{' '}
          <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer" className={LINK}>CC BY-SA 4.0</a>
        </p>
      </section>
      <section aria-labelledby="credits-justwatch" className="space-y-3 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
        <h2 id="credits-justwatch" className="font-display text-base font-semibold text-foreground">Where to watch</h2>
        <p>Streaming availability is supplied by <a href="https://www.justwatch.com" target="_blank" rel="noopener noreferrer" className={LINK}>JustWatch</a> via TMDB.</p>
      </section>
    </div>
  );
}
