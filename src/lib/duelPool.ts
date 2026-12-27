import type { DuelCandidate } from '@/lib/duel';
import { isWatched } from '@/lib/watched';

export interface EligibleOptions {
  /** Titles the reader has already seen, from the watched bucket. */
  watchedKeys: Set<string>;
  today?: string;
}

export function todayInIndia(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function isRealDate(date: string | undefined): date is string {
  return Boolean(date) && /^\d{4}-\d{2}-\d{2}$/.test(date!) && Number.isFinite(Date.parse(date!)) &&
    new Date(date!).toISOString().slice(0, 10) === date;
}

/**
 * What may be put in front of someone who does not know what to watch: each
 * title once, released, not already seen, and with a poster, since the poster
 * is most of what they choose by. Order is kept.
 */
export function eligibleTitles<T extends DuelCandidate>(items: T[], options: EligibleOptions): T[] {
  const today = options.today ?? todayInIndia();
  const taken = new Set<string>();
  return items.filter((item) => {
    const key = `${item.mediaType}:${item.id}`;
    if (taken.has(key) || !item.posterPath || isWatched(options.watchedKeys, item.mediaType, item.id)) return false;
    if (!isRealDate(item.releaseDate) || item.releaseDate > today) return false;
    taken.add(key);
    return true;
  });
}
