import { useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { STATIC_ROUTE_META, absoluteUrl, staticRouteMeta, type PageMeta } from '../../shared/seo';
import { applyPageMeta, siteUrl } from './useDocumentMeta';

const APP_TITLES: Record<string, string> = {
  '/login': 'Sign in | Spotlight',
  '/credits': 'Credits | Spotlight',
  '/list': 'My List | Spotlight',
  '/list/watchlist': 'Watchlist | Spotlight',
  '/list/later': 'Watch Later | Spotlight',
  '/list/watched': 'Watched | Spotlight',
  '/list/lists': 'My lists | Spotlight',
};

/** Routes that name themselves once their data arrives. */
const DYNAMIC = /^\/(title|person)\//;

function routeMeta(pathname: string): PageMeta {
  const path = pathname.replace(/\/+$/, '') || '/';
  return staticRouteMeta(path, siteUrl()) ?? {
    title: APP_TITLES[path] ?? (DYNAMIC.test(path) ? 'Spotlight' : 'Page not found | Spotlight'),
    description: STATIC_ROUTE_META['/'].description,
    canonical: absoluteUrl(siteUrl(), path),
    ogType: 'website',
    image: null,
    jsonLd: null,
  };
}

/**
 * The tab title and link metadata for pages that do not set their own.
 *
 * Without this, leaving a title page for the calendar kept the film's name in
 * the tab, in history and in bookmarks, and its address in the canonical link.
 * A layout effect on purpose: it runs before useDocumentMeta's effect, so a
 * page with richer metadata still wins.
 */
export function useRouteMeta(): void {
  const { pathname } = useLocation();
  const firstRender = useRef(true);
  useLayoutEffect(() => {
    // A prerendered title page already carries the right tags on first load.
    if (!firstRender.current || !DYNAMIC.test(pathname)) applyPageMeta(routeMeta(pathname));
    firstRender.current = false;
  }, [pathname]);
}
