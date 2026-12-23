import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { SidebarProvider } from './SidebarContext';
import { useSidebar } from './sidebar-context';
import { Topbar } from './Topbar';
import { ToolbarOutlet, ToolbarProvider } from './Toolbar';
import { BottomNav } from './BottomNav';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useScrollToTop } from '@/hooks/useScrollToTop';
import { RouteErrorBoundary } from '@/components/system/RouteErrorBoundary';
import { RouteFallback } from '@/components/system/RouteFallback';
import { Footer } from './Footer';

function ShellFrame() {
  const { expanded } = useSidebar();
  useRouteMeta();
  useScrollToTop();

  return (
    <div className="min-h-screen bg-background">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-accent-foreground"
      >
        Skip to content
      </a>
      <Sidebar />

      {/* The sidebar is fixed, so the content column is offset by its width and
          animates on the same curve — one moving edge instead of two. The offset
          itself is applied in CSS (.shell-content) because it only applies from
          the md breakpoint up, which an inline style can't express. */}
      <div
        className="shell-content flex min-h-screen flex-col pb-[calc(var(--bottom-nav-h)+env(safe-area-inset-bottom))] md:pb-0"
        style={{
          ['--shell-offset' as string]: expanded ? 'var(--sidebar-w)' : 'var(--sidebar-w-mini)',
          ['--shell-dur' as string]: expanded ? 'var(--dur-enter)' : 'var(--dur-exit)',
        }}
      >
        {/* Topbar and filter strip stick as one block rather than each pinning
            itself, so the strip can't slide under the topbar on mobile (where
            the topbar grows a second row for the media-type control). */}
        <div className="sticky top-0 z-30">
          <Topbar />
          {/* Self-erasing: no border and no height on pages that portal
              nothing into it. */}
          <ToolbarOutlet className="glass border-b border-border empty:hidden" />
        </div>

        <main id="main" tabIndex={-1} className="outline-none mx-auto w-full max-w-[80rem] flex-1 px-4 py-6 sm:px-gutter">
          {/* Inside the shell, so a page that is loading or broken leaves the
              navigation on screen. The boundary sits above Suspense so it
              catches a *rejected* lazy import (a stale chunk after a deploy),
              which Suspense rethrows rather than handles. */}
          <RouteErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <Outlet />
            </Suspense>
          </RouteErrorBoundary>
        </main>

        <Footer />
      </div>
      <BottomNav />
    </div>
  );
}

export function AppShell() {
  return (
    <SidebarProvider>
      <ToolbarProvider>
        <ShellFrame />
      </ToolbarProvider>
    </SidebarProvider>
  );
}
