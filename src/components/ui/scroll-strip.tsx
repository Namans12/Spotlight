import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ScrollStripProps {
  children: React.ReactNode;
  className?: string;
  /** Adds previous/next buttons from the md breakpoint up. For poster rows,
   *  which a mouse without a horizontal wheel otherwise cannot move. */
  arrows?: boolean;
  /** Names the row in the arrow buttons' labels. */
  label?: string;
}

const FADE_PX = 28;

/**
 * A row that scrolls sideways and says so.
 *
 * These rows hide their scrollbar, so content cut off at the edge looked like
 * a layout mistake rather than something to scroll. An edge fades only while
 * there is more in that direction, so a row that fits is left untouched.
 */
export function ScrollStrip({ children, className, arrows = false, label }: ScrollStripProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ start: false, end: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  useEffect(update, [update, children]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [update]);

  const scroll = (direction: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: reduced ? 'auto' : 'smooth' });
  };

  const mask =
    more.start || more.end
      ? `linear-gradient(to right, transparent, black ${more.start ? FADE_PX : 0}px, black calc(100% - ${more.end ? FADE_PX : 0}px), transparent)`
      : undefined;

  const strip = (
    <div
      ref={ref}
      onScroll={update}
      className={cn('overflow-x-auto hide-scrollbar', className)}
      style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
    >
      {children}
    </div>
  );

  if (!arrows) return strip;

  const arrowClass =
    'absolute top-[6.5rem] z-20 hidden size-10 -translate-y-1/2 place-items-center rounded-full border border-border bg-popover text-foreground shadow-lg hover:bg-card-hover active:!-translate-y-1/2 md:grid';

  return (
    <div className="relative">
      {strip}
      {more.start && (
        <button type="button" onClick={() => scroll(-1)} aria-label={`Scroll ${label ?? 'row'} back`} className={cn(arrowClass, '-left-3')}>
          <ChevronLeft size={18} />
        </button>
      )}
      {more.end && (
        <button type="button" onClick={() => scroll(1)} aria-label={`Scroll ${label ?? 'row'} forward`} className={cn(arrowClass, '-right-3')}>
          <ChevronRight size={18} />
        </button>
      )}
    </div>
  );
}
