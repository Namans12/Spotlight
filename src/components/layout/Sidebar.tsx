import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import * as SheetPrimitive from '@radix-ui/react-dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SpotlightLogo } from '@/components/brand/SpotlightLogo';
import { useWatchlistContext } from '@/contexts/watchlist-context';
import { useAuth } from '@/hooks/useAuth';
import { isStringArray, useStoredState } from '@/hooks/useStoredState';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import { useSignInState } from '@/hooks/useSignInState';
import { useSidebar } from './sidebar-context';
import { cn } from '@/lib/utils';
import {
  Home as HomeIcon,
  CalendarDays,
  Compass,
  Search,
  List,
  Clock,
  Eye,
  FolderOpen,
  Sparkles,
  LogIn,
  Info,
  ChevronDown,
} from 'lucide-react';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  /** Exact match only — otherwise "/" would light up on every route. */
  end?: boolean;
  /** Another page this row stands for. */
  also?: string;
  count?: number;
}

/** Two groups so the rail reads as "find something" then "what I saved",
 *  rather than one undifferentiated list of eight links. */
function useNavGroups(): { heading: string; items: NavItem[] }[] {
  const wl = useWatchlistContext();

  return [
    {
      heading: 'Discover',
      items: [
        { to: '/', label: 'Home', icon: <HomeIcon size={20} />, end: true },
        { to: '/calendar', label: 'Calendar', icon: <CalendarDays size={20} /> },
        { to: '/browse', label: 'Browse', icon: <Compass size={20} /> },
        { to: '/search', label: 'Search', icon: <Search size={20} /> },
        { to: '/tonight', label: 'Tonight', icon: <Sparkles size={20} />, also: '/duel' },
      ],
    },
    {
      heading: 'My Library',
      items: [
        { to: '/list/watchlist', label: 'Watchlist', icon: <List size={20} />, count: wl.watchlist.length },
        { to: '/list/later', label: 'Watch Later', icon: <Clock size={20} />, count: wl.watchLater.length },
        { to: '/list/watched', label: 'Watched', icon: <Eye size={20} />, count: wl.watched.length },
        { to: '/list/lists', label: 'Lists', icon: <FolderOpen size={20} />, count: wl.customLists.length },
      ],
    },
  ];
}

/** A single nav row.
 *
 *  The row's own layout (padding, gap, icon position) never changes between
 *  collapsed and expanded — only the AISDE's width does, and that's already a
 *  smooth CSS transition. Label and badge are always in the DOM; when the
 *  rail is narrow they simply sit past its overflow-hidden edge, so they
 *  reveal and hide in lockstep with the same width animation instead of
 *  popping in/out the instant `expanded` flips (which is what made a
 *  collapse/expand look like it snapped rather than animated). */
function SidebarLink({ item, expanded, onNavigate }: { item: NavItem; expanded: boolean; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const onOther = item.also === pathname;
  const link = (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'group relative flex items-center h-rail-item w-full gap-3 pr-3 overflow-hidden rounded-lg text-sm font-medium transition-colors duration-200',
          isActive || onOther
            ? 'bg-accent/12 text-accent'
            : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
        )
      }
    >
      {({ isActive: exact }) => {
        const isActive = exact || onOther;
        return <>
          {/* Active marker sits in the 16px gutter left of the icon box, so it
              reads identically in both widths. */}
          <span
            aria-hidden
            className={cn(
              'absolute left-0 top-1/2 -translate-y-1/2 w-0.5 rounded-r-full bg-accent transition-all duration-200',
              isActive ? 'h-5 opacity-100' : 'h-0 opacity-0',
            )}
          />
          <span className="grid place-items-center size-rail-item shrink-0">{item.icon}</span>
          <span className="flex-1 truncate">{item.label}</span>
          {item.count != null && item.count > 0 && (
            <span
              className={cn(
                'shrink-0 min-w-5 px-1.5 h-5 grid place-items-center rounded-full text-[10px] font-semibold tabular-nums',
                isActive ? 'bg-accent/20 text-accent' : 'bg-secondary text-muted-foreground',
              )}
            >
              {item.count}
            </span>
          )}
        </>;
      }}
    </NavLink>
  );

  if (expanded) return link;

  return (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right" className="flex items-center gap-2">
        {item.label}
        {item.count != null && item.count > 0 && <span className="text-muted-foreground tabular-nums">{item.count}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

/** Hides the sidebar. A plain arrow until pointed at, when its line melts into
 *  light and its head opens out (`.hide-arrow` in index.css). */
function HideButton({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={onClick} aria-label="Hide sidebar" className="hide-arrow grid size-control shrink-0 place-items-center rounded-full text-accent">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
            <defs>
              <radialGradient id="hide-arrow-light" cx="5" cy="12" r="17" gradientUnits="userSpaceOnUse">
                <stop stopColor="currentColor" stopOpacity="0.9" />
                <stop offset="0.35" stopColor="currentColor" stopOpacity="0.5" />
                <stop offset="0.7" stopColor="currentColor" stopOpacity="0.14" />
                <stop offset="1" stopColor="currentColor" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="hide-arrow-line" x1="5" y1="0" x2="19.8" y2="0" gradientUnits="userSpaceOnUse">
                <stop stopColor="currentColor" />
                <stop offset="0.5" stopColor="currentColor" />
                <stop offset="1" stopColor="currentColor" />
              </linearGradient>
            </defs>
            {/* Its first two edges lie along the opened head, so the light fills it. */}
            <path className="hide-arrow-light" d="M5 12 10.5 4.7 22 1v22l-11.5-3.7Z" fill="url(#hide-arrow-light)" stroke="none" />
            <path d="M5 12h14" stroke="url(#hide-arrow-line)" />
            <path className="hide-arrow-top" d="M5 12l5-5" />
            <path className="hide-arrow-bottom" d="M5 12l5 5" />
          </svg>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">Hide sidebar</TooltipContent>
    </Tooltip>
  );
}

/** The drawer body, shared by the desktop column and the mobile sheet. */
function SidebarBody({ expanded, onNavigate }: { expanded: boolean; onNavigate?: () => void }) {
  const groups = useNavGroups();
  const { isAuthenticated } = useAuth();
  const { toggle } = useSidebar();
  const signInState = useSignInState();
  const [closedGroups, setClosedGroups] = useStoredState<string[]>('spotlight:closed-nav-groups', [], isStringArray);
  const toggleGroup = (heading: string) =>
    setClosedGroups(closedGroups.includes(heading) ? closedGroups.filter((name) => name !== heading) : [...closedGroups, heading]);

  return (
    <div className="flex flex-col h-full">
      {/* --topbar-h matches the topbar's own row height exactly (the "All /
          Movies / Shows" row), borders included, so the two lines meet across
          the seam. The logo shows and hides the sidebar at either width; the
          button beside it says so while there is room for one. */}
      <div className="flex h-topbar shrink-0 items-center overflow-hidden border-b border-border px-4">
        <button
          type="button"
          onClick={toggle}
          aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
          className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden rounded-lg"
        >
          <span className="grid place-items-center size-rail-item shrink-0">
            <SpotlightLogo size={28} />
          </span>
          <span className="font-display text-lg font-semibold tracking-tight text-foreground truncate">
            Spotlight
          </span>
        </button>
        {expanded && <HideButton onClick={toggle} />}
      </div>

      <nav aria-label="Pages" className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain hide-scrollbar py-4">
        {groups.map((group, i) => {
          // The narrow rail has no headings to open a group with, so it shows them all.
          const open = !expanded || !closedGroups.includes(group.heading);
          return (
          <div key={group.heading} className={cn('px-4', i > 0 && 'mt-4')}>
            {expanded ? (
              <button
                type="button"
                onClick={() => toggleGroup(group.heading)}
                aria-expanded={open}
                className="mb-1 flex h-8 w-full items-center justify-between rounded-lg px-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground hover:text-foreground"
              >
                {group.heading}
                <ChevronDown size={16} aria-hidden className={cn('transition-transform duration-200', !open && '-rotate-90')} />
              </button>
            ) : (
              i > 0 && <div aria-hidden className="mb-4 h-px bg-border" />
            )}
            {open && (
              <div className="flex flex-col gap-1">
                {group.items.map((item) => (
                  <SidebarLink key={item.to} item={item} expanded={expanded} onNavigate={onNavigate} />
                ))}
              </div>
            )}
          </div>
          );
        })}
      </nav>

      {!isAuthenticated && <div className="shrink-0 px-4 py-4">
          <NavLink
            to="/login"
            state={signInState}
            onClick={onNavigate}
            className="flex h-rail-item w-full items-center gap-3 overflow-hidden rounded-lg bg-accent pr-3 text-sm font-semibold text-accent-foreground transition-all hover:brightness-110"
          >
            <span className="grid place-items-center size-rail-item shrink-0">
              <LogIn size={20} />
            </span>
            <span className="truncate">Sign in</span>
          </NavLink>
      </div>}

      <div className="shrink-0 px-4 pb-4">
        <SidebarLink item={{ to: '/credits', label: 'Credits', icon: <Info size={20} /> }} expanded={expanded} onNavigate={onNavigate} />
      </div>
    </div>
  );
}

export function Sidebar() {
  const { expanded, isMobile, mobileOpen, setMobileOpen } = useSidebar();
  const returnFocus = useReturnFocus();
  const asideRef = useRef<HTMLElement>(null);

  // Scrolling over the sidebar must never move the page. The list contains its
  // own overscroll, but only while it is long enough to scroll at all, and the
  // header and footer never are.
  useEffect(() => {
    const aside = asideRef.current;
    if (!aside) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return; // pinch zoom
      const list = (event.target as Element).closest('nav');
      if (!list || list.scrollHeight <= list.clientHeight) event.preventDefault();
    };
    aside.addEventListener('wheel', onWheel, { passive: false });
    return () => aside.removeEventListener('wheel', onWheel);
  }, [isMobile]);

  if (isMobile) {
    return (
      <SheetPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetPrimitive.Portal>
          <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
          <SheetPrimitive.Content
            {...returnFocus}
            aria-label="Navigation"
            className="fixed inset-y-0 left-0 z-50 w-sidebar bg-card border-r border-border shadow-xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left data-[state=closed]:duration-[195ms] data-[state=open]:duration-[225ms]"
          >
            <SheetPrimitive.Title className="sr-only">Navigation</SheetPrimitive.Title>
            <SidebarBody expanded onNavigate={() => setMobileOpen(false)} />
          </SheetPrimitive.Content>
        </SheetPrimitive.Portal>
      </SheetPrimitive.Root>
    );
  }

  return (
    <aside
      ref={asideRef}
      className="fixed inset-y-0 left-0 z-40 hidden md:block border-r border-border bg-card/40 overflow-hidden"
      style={{
        width: expanded ? 'var(--sidebar-w)' : 'var(--sidebar-w-mini)',
        transition: `width ${expanded ? 'var(--dur-enter)' : 'var(--dur-exit)'} var(--ease-emphasized)`,
      }}
    >
      <SidebarBody expanded={expanded} />
    </aside>
  );
}
