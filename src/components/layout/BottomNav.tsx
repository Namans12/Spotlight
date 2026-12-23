import { NavLink, useLocation } from 'react-router-dom';
import { CalendarDays, Compass, Home, List, Search } from 'lucide-react';
import { cn } from '@/lib/utils';

const ITEMS = [
  { to: '/', label: 'Home', icon: Home, match: (path: string) => path === '/' },
  { to: '/browse', label: 'Browse', icon: Compass, match: (path: string) => path === '/browse' },
  { to: '/search', label: 'Search', icon: Search, match: (path: string) => path === '/search' },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays, match: (path: string) => path === '/calendar' },
  { to: '/list/watchlist', label: 'My List', icon: List, match: (path: string) => path.startsWith('/list') },
];

/** Phones only. The sidebar is a closed drawer there, which left every page a
 *  dead end unless you guessed that the logo opened it. The five places people
 *  go most sit here; the drawer still carries the rest. */
export function BottomNav() {
  const { pathname } = useLocation();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <ul className="grid h-bottom-nav grid-cols-5">
        {ITEMS.map(({ to, label, icon: Icon, match }) => {
          const active = match(pathname);
          return (
            <li key={to}>
              <NavLink
                to={to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium leading-none transition-colors',
                  active ? 'text-accent' : 'text-muted-foreground',
                )}
              >
                <span className={cn('grid h-7 w-12 place-items-center rounded-full transition-colors', active && 'bg-accent/15')}>
                  <Icon size={19} aria-hidden />
                </span>
                {label}
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
