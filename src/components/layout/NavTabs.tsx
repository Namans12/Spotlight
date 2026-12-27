import { NavLink } from 'react-router-dom';
import { ScrollStrip } from '@/components/ui/scroll-strip';
import { Toolbar } from '@/components/layout/Toolbar';
import { cn } from '@/lib/utils';

export interface NavTab {
  to: string;
  label: string;
  icon: React.ReactNode;
  count?: number;
}

/** Pages that belong together, as tabs under the topbar. Links rather than the
 *  button-based Segmented control, and matched to it: one track, same height. */
export function NavTabs({ tabs, 'aria-label': label }: { tabs: NavTab[]; 'aria-label': string }) {
  return (
    <Toolbar>
      <ScrollStrip className="flex h-toolbar items-center px-4 sm:px-gutter">
        <nav aria-label={label} className="flex h-control shrink-0 items-center gap-0.5 rounded-lg bg-secondary p-0.5">
          {tabs.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) =>
                cn(
                  'inline-flex h-full items-center gap-1.5 whitespace-nowrap rounded-[calc(var(--radius)-6px)] px-3 text-xs font-semibold leading-none transition-colors duration-200',
                  isActive ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground',
                )
              }
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.count != null && <span className="tabular-nums opacity-60">{tab.count}</span>}
            </NavLink>
          ))}
        </nav>
      </ScrollStrip>
    </Toolbar>
  );
}
