import type { QueryClient } from '@tanstack/react-query';

export interface SessionUser {
  id: number;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  /** Opt-in for "a title on your watchlist just landed" email. Off unless the
   * account turned it on — nobody is enrolled by default, because this sends
   * mail to a real address. */
  notifyWatchlistDrops: boolean;
}

export interface SessionResponse {
  authenticated: boolean;
  user: SessionUser | null;
}

export const SESSION_KEY = ['auth', 'session'];

/** Everything cached that depends on who is asking: the list itself, relations
 *  (each account hides its own wrong links) and the rows built from the list. */
const ACCOUNT_KEYS = [['watchlist'], ['relations'], ['suggestions']];

/**
 * Forgets one account's cached data when `next` is somebody else.
 *
 * The keys carry no account id, so without this the next person to sign in on
 * the same tab is shown the previous person's list until their own arrives,
 * and for good if it fails to. Run it before the session changes, so nothing
 * re-reads the old entries in between.
 */
export async function dropOtherAccountData(queryClient: QueryClient, next: SessionUser | null): Promise<void> {
  const previous = queryClient.getQueryData<SessionResponse>(SESSION_KEY);
  if (!previous || (previous.user?.id ?? null) === (next?.id ?? null)) return;
  // Cancelled first: a read already in flight would write the old list back.
  await Promise.all(ACCOUNT_KEYS.map((queryKey) => queryClient.cancelQueries({ queryKey })));
  for (const queryKey of ACCOUNT_KEYS) queryClient.removeQueries({ queryKey });
}

export async function setSessionUser(queryClient: QueryClient, user: SessionUser | null): Promise<void> {
  // A session check still in flight would answer for whoever was here before.
  await queryClient.cancelQueries({ queryKey: SESSION_KEY });
  await dropOtherAccountData(queryClient, user);
  queryClient.setQueryData<SessionResponse>(SESSION_KEY, { authenticated: user !== null, user });
}
