import type { ReleaseItem } from "@/types/digest";
import type { RatingLookup } from "@/hooks/useRatings";
import { ReleaseGrid } from "./ReleaseGrid";

interface ProviderGroupProps {
  provider: string;
  items: ReleaseItem[];
  linkBase?: string;
  ratingFor: RatingLookup;
}

export function ProviderGroup({ provider, items, linkBase, ratingFor }: ProviderGroupProps) {
  return (
    <div className="min-w-0 max-w-full space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{provider}</h3>
      <ReleaseGrid items={items} linkBase={linkBase} ratingFor={ratingFor} packed />
    </div>
  );
}
