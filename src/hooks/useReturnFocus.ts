import { useRef } from 'react';

/**
 * Gives keyboard focus back to whatever opened a dialog.
 *
 * Radix returns it to a DialogTrigger. Ours are opened from state instead, so
 * without this, closing one dropped keyboard focus altogether.
 */
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement as HTMLElement | null;
    },
    onCloseAutoFocus: (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      opener.current?.focus();
    },
  };
}
