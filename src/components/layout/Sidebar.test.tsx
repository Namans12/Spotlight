import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';

vi.mock('@/lib/pulseApi', () => ({ pulseConfigured: vi.fn(() => true) }));
vi.mock('@/lib/api', () => ({ fetchDigest: vi.fn(async () => ({ generated_at: null })) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock('@/contexts/WatchlistContext', () => ({
  useWatchlistContext: () => ({ watchlist: [], watchLater: [], watched: [], customLists: [] }),
}));
import { pulseConfigured } from '@/lib/pulseApi';
import { Sidebar } from './Sidebar';
import { SidebarProvider } from './SidebarContext';

function renderSidebar() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TooltipProvider>
          <SidebarProvider>
            <Sidebar />
          </SidebarProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Sidebar', () => {
  it('links to Pulse when the deployment has a Pulse service', () => {
    renderSidebar();
    expect(screen.getByRole('link', { name: 'Pulse' })).toHaveAttribute('href', '/pulse');
  });

  it('leaves the Pulse link out when it does not, and keeps the rest', () => {
    vi.mocked(pulseConfigured).mockReturnValue(false);
    renderSidebar();
    expect(screen.queryByRole('link', { name: 'Pulse' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Calendar' })).toBeInTheDocument();
  });
});
