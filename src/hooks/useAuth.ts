import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorFromResponse, fetchJson, fetchWithTimeout } from '@/lib/http';
import { SESSION_KEY, dropOtherAccountData, setSessionUser, type SessionResponse, type SessionUser } from '@/lib/session';

export type { SessionUser };

/** A write to the session endpoint, failing with the server's own words. */
async function sendAuth<T>(method: string, body: unknown, fallback: string): Promise<T> {
  const res = await fetchWithTimeout('/api/auth', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw await errorFromResponse(res, fallback);
  return res.json();
}

export function useAuth() {
  const queryClient = useQueryClient();

  const sessionQuery = useQuery({
    queryKey: SESSION_KEY,
    // Throws when the check itself fails. Answering "signed out" instead sent
    // people to the login page over a momentary server error.
    queryFn: async ({ signal }) => {
      const session = await fetchJson<SessionResponse>('/api/auth');
      // The cookie is shared between tabs, so the account can change under us.
      // Not when cancelled: a sign-in has overtaken this answer.
      if (!signal.aborted) await dropOtherAccountData(queryClient, session.user);
      return session;
    },
    staleTime: 60_000,
  });

  /** Turns watchlist-drop email on or off for the signed-in account.
   * Optimistic: a switch that waits for a round trip before moving reads as
   * broken, and the only failure mode is that it flips back with a message. */
  const setNotifyWatchlistDrops = useMutation({
    mutationFn: (enabled: boolean) =>
      sendAuth<{ user: SessionUser }>('PATCH', { notifyWatchlistDrops: enabled }, 'Please try again.'),
    onMutate: async (enabled) => {
      await queryClient.cancelQueries({ queryKey: SESSION_KEY });
      const previous = queryClient.getQueryData<SessionResponse>(SESSION_KEY);
      if (previous?.user) {
        queryClient.setQueryData<SessionResponse>(SESSION_KEY, {
          ...previous,
          user: { ...previous.user, notifyWatchlistDrops: enabled },
        });
      }
      return { previous };
    },
    onError: (err, _enabled, context) => {
      if (context?.previous) queryClient.setQueryData(SESSION_KEY, context.previous);
      toast.error('Could not save that setting', { description: err.message });
    },
    onSuccess: (data) => {
      queryClient.setQueryData<SessionResponse>(SESSION_KEY, {
        authenticated: true,
        user: data.user,
      });
    },
  });

  /** Takes the ID token Google Identity Services hands back after sign-in —
   * a JWT the backend verifies against Google's public keys, not a password. */
  const login = useMutation({
    mutationFn: (idToken: string) => sendAuth<{ user: SessionUser }>('POST', { idToken }, 'Sign-in failed'),
    // Set directly rather than invalidate+refetch — the login page must see
    // the new auth state immediately, not after a second network round-trip.
    onSuccess: (data) => setSessionUser(queryClient, data.user),
  });

  /** Same session mechanism as Google sign-in, minus a real identity — lands
   * on one fixed shared demo account (see upsertGuestUser). Lets someone
   * (or a WebMCP tool call, see src/webmcp/registerTools.ts) skip Google
   * entirely to try the watchlist features. */
  const loginGuest = useMutation({
    mutationFn: () => sendAuth<{ user: SessionUser }>('POST', { guest: true }, 'Could not start a guest session'),
    onSuccess: (data) => setSessionUser(queryClient, data.user),
  });

  const logout = useMutation({
    mutationFn: () => sendAuth('DELETE', undefined, 'Please try again.'),
    onSuccess: () => setSessionUser(queryClient, null),
    // Only the server can clear the cookie. Showing "signed out" when it did
    // not would leave the account open to the next person at this browser.
    onError: (err) => toast.error('Could not sign you out', { description: err.message }),
  });

  return {
    isAuthenticated: sessionQuery.data?.authenticated ?? false,
    isLoading: sessionQuery.isLoading,
    /** The check failed and there is no earlier answer to go on. */
    isError: sessionQuery.isError && !sessionQuery.data,
    retry: sessionQuery.refetch,
    user: sessionQuery.data?.user ?? null,
    login,
    loginGuest,
    logout,
    setNotifyWatchlistDrops,
  };
}
