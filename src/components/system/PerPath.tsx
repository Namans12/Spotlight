import { Fragment } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Starts a page afresh for each address.
 *
 * One title page linking to another is the same route, so React keeps the
 * component and everything it remembers: a filter or an opened biography from
 * the last person would still be there on the next.
 */
export function PerPath({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  return <Fragment key={pathname}>{children}</Fragment>;
}
