import { Fragment } from 'react';
import { cn } from '@/lib/utils';

/** Small facts about a title, always written the same way: "Show · 2026 · 2 seasons". */
export function MetaLine({ parts, className }: { parts: (string | false | null | undefined)[]; className?: string }) {
  return (
    <p className={cn('text-[11px] leading-4 text-muted-foreground', className)}>
      {parts.filter((part): part is string => Boolean(part)).map((part, index) => (
        <Fragment key={part}>{index > 0 && ' · '}<span>{part}</span></Fragment>
      ))}
    </p>
  );
}
