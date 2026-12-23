import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * Opens a new page at its top, which a full page load does by itself and a
 * client-side one does not.
 *
 * Only when the path changes, so picking a filter (which lives in the query
 * string) leaves the reader where they are. Back and forward are left to the
 * browser, which restores the position each page was left at.
 */
export function useScrollToTop(): void {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const previous = useRef(pathname);
  useLayoutEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    if (navigationType !== 'POP') window.scrollTo(0, 0);
  }, [pathname, navigationType]);
}
