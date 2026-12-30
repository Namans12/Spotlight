import { formatDayMonthYear } from '@/lib/utils';

export function evidenceDate(value?: string | null): string {
  const day = formatDayMonthYear(value);
  return day ? `Checked ${day}` : 'Last checked: unknown';
}

export function providerDetails(providers: string[], types?: Record<string, string[]> | null): string {
  if (!providers.length) return 'Availability unknown';
  return providers.map(name => `${name} (${types?.[name]?.length ? types[name].join(', ') : 'type unknown'})`).join(' · ');
}

