import { useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { STATIC_ROUTE_META } from '../../shared/seo';

const APP_TITLES: Record<string, string> = {
  '/login': 'Sign in | Spotlight',
  '/list': 'My List | Spotlight',
  '/list/watchlist': 'Watchlist | Spotlight',
  '/list/later': 'Watch Later | Spotlight',
  '/list/watched': 'Watched | Spotlight',
  '/list/lists': 'My lists | Spotlight',
};

/** Routes that name themselves once their data arrives. */
const DYNAMIC = /^\/(title|person)\//;

export function routeTitle(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  return APP_TITLES[path] ?? STATIC_ROUTE_META[path]?.title ?? (DYNAMIC.test(path) ? null : 'Page not found | Spotlight');
}

/**
 * The tab title for pages that do not set their own.
 *
 * Without this, leaving a title page for the calendar kept the film's name in
 * the tab, in history and in bookmarks. A layout effect on purpose: it runs
 * before useDocumentMeta's effect, so a page with richer metadata still wins.
 */
export function useRouteTitle(): void {
  const { pathname } = useLocation();
  const firstRender = useRef(true);
  useLayoutEffect(() => {
    const title = routeTitle(pathname);
    // A prerendered title page already carries the right title on first load.
    if (title) document.title = title;
    else if (!firstRender.current) document.title = 'Spotlight';
    firstRender.current = false;
  }, [pathname]);
}
