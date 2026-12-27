import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { AddToListDialog } from '@/components/watchlist/AddToListDialog';
import { RowListSkeleton } from '@/components/release/PosterGridSkeleton';
import { LoadError } from '@/components/system/LoadError';
import { NavTabs } from '@/components/layout/NavTabs';
import { Movie } from '@/types/movie';
import { List, Clock, Eye, FolderOpen } from 'lucide-react';

/** Same four destinations as the sidebar's Library group, mirrored here as a
 *  tab row so switching lists doesn't mean travelling to the rail and back. */
const SUB_TABS = [
  { to: '/list/watchlist', label: 'Watchlist', icon: <List size={16} />, key: 'watchlist' as const },
  { to: '/list/later', label: 'Later', icon: <Clock size={16} />, key: 'watchLater' as const },
  { to: '/list/watched', label: 'Watched', icon: <Eye size={16} />, key: 'watched' as const },
  { to: '/list/lists', label: 'Lists', icon: <FolderOpen size={16} />, key: 'customLists' as const },
];

export default function ListLayout() {
  const wl = useWatchlistContext();
  const [addToListMovie, setAddToListMovie] = useState<Movie | null>(null);
  // Decided once, here, for all four tabs: until the list has arrived, "empty"
  // would be a claim nobody has checked.
  const ready = !wl.isLoading && !wl.isError;

  return (
    <div className="space-y-5">
      <h1 className="sr-only">My List</h1>
      <NavTabs aria-label="My lists" tabs={SUB_TABS.map(({ key, ...tab }) => ({ ...tab, count: ready ? wl[key].length : undefined }))} />

      {wl.isLoading ? (
        <RowListSkeleton label="Loading your list" />
      ) : wl.isError ? (
        <LoadError message="Could not load your list. Check your connection and try again." onRetry={wl.refetch} />
      ) : (
        <Outlet context={{ setAddToListMovie }} />
      )}

      <AddToListDialog
        movie={addToListMovie}
        lists={wl.customLists}
        onAdd={wl.addToCustomList}
        onClose={() => setAddToListMovie(null)}
      />
    </div>
  );
}
