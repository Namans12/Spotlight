import { MonitorPlay } from "lucide-react";
import { SectionHeading } from "@/components/ui/section-heading";
import type { ReleaseItem } from "@/types/digest";
import type { SectionKey } from "../../../shared/types/release";
import { SECTION_LABELS, groupByProvider, matchesFilters, type DigestFilters } from "@/lib/digest";
import type { RatingLookup } from "@/hooks/useRatings";
import { ProviderGroup } from "./ProviderGroup";

interface SectionBlockProps {
  section: SectionKey;
  items: ReleaseItem[];
  filters: DigestFilters;
  linkBase?: string;
  ratingFor: RatingLookup;
}

export function SectionBlock({ section, items, filters, linkBase, ratingFor }: SectionBlockProps) {
  const filtered = items.filter((item) => matchesFilters(item, filters));
  if (filtered.length === 0) return null;

  return (
    <div>
      <SectionHeading title={SECTION_LABELS[section]} count={filtered.length} icon={<MonitorPlay size={20} />} />
      <div className="flex flex-wrap items-start gap-x-3 gap-y-6 sm:gap-x-8">
        {groupByProvider(filtered).map(([provider, providerItems]) => (
          <ProviderGroup key={provider} provider={provider} items={providerItems} linkBase={linkBase} ratingFor={ratingFor} />
        ))}
      </div>
    </div>
  );
}
