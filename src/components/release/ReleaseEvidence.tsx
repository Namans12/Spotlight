import type { ReleaseEvidenceDTO } from '../../../shared/types/release';

import { DetailsPopover } from './DetailsPopover';
import { evidenceDate, providerDetails } from './evidence-format';

interface ReleaseEvidenceProps {
  title: string;
  evidence: ReleaseEvidenceDTO;
  providers: string[];
  className?: string;
}

export function ReleaseEvidence({ title, evidence, providers, className }: ReleaseEvidenceProps) {
  return (
    <DetailsPopover label={`Release details for ${title}`} className={className}>
      <p>{providerDetails(providers, evidence.provider_types)}</p>
      <p>Source: {evidence.date_source === 'tmdb_regional_digital' ? 'TMDB' : 'unknown'}{providers.length && evidence.provider_source === 'tmdb_regional_availability' ? ' / JustWatch' : ''} · Region: {evidence.region || 'unknown'} · {evidenceDate(evidence.observed_at)}</p>
      <p>{evidence.date_source === 'tmdb_regional_digital' ? 'Date reported by TMDB; availability may change.' : 'Release date unverified; availability may change.'}</p>
    </DetailsPopover>
  );
}
