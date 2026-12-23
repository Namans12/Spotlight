import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { fetchRelations } from '@/lib/relations';

/** `depth` is part of the query key, so expanding "Show full chain" is a
 * normal refetch and both depths stay cached — collapsing back is instant.
 *
 * So is being signed in, since the answer then leaves out titles this person
 * hid. The session resolves after first paint, so the shared answer for the
 * same title stays up while the personal one loads. */
export function useRelations(mediaType: 'movie' | 'tv', tmdbId: number, depth = 1) {
  const { isAuthenticated } = useAuth();
  const titleKey = ['relations', mediaType, tmdbId, depth] as const;
  return useQuery({
    queryKey: [...titleKey, isAuthenticated] as const,
    queryFn: () => fetchRelations(mediaType, tmdbId, depth, isAuthenticated),
    enabled: Number.isFinite(tmdbId),
    staleTime: 24 * 60 * 60_000,
    placeholderData: (previous, previousQuery) =>
      titleKey.every((part, i) => previousQuery?.queryKey[i] === part) ? previous : undefined,
  });
}
