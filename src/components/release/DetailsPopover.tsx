import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/** An info button that opens supporting detail. It can sit on a card that is
 *  itself a link: React bubbles portal events to the React parent, so clicks in
 *  here are stopped before they reach it. */
export function DetailsPopover({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger
        type="button"
        aria-label={label}
        onClick={(event) => event.stopPropagation()}
        className={cn(
          'relative z-10 grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:text-foreground',
          className,
        )}
      >
        <Info size={16} aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={16}
        aria-label={label}
        onClick={(event) => event.stopPropagation()}
        className="max-h-80 w-80 max-w-[calc(100vw-2rem)] space-y-2 overflow-y-auto p-3 text-xs leading-snug text-muted-foreground"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
