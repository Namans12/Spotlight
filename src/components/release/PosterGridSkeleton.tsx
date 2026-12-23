import { Skeleton } from '@/components/ui/skeleton';

/** Holds the shape of a poster grid while it loads, so content arriving does
 *  not shift the page the way it did from behind a centred spinner. */
export function PosterGridSkeleton({ count = 12, label = 'Loading releases' }: { count?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-4">
      <Skeleton className="h-5 w-36" />
      <div className="poster-flow">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="aspect-[2/3] rounded-xl" />
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function RowListSkeleton({ count = 8, label = 'Loading' }: { count?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-2">
      <Skeleton className="mb-4 h-5 w-36" />
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-20 rounded-xl" />
      ))}
    </div>
  );
}
