import { lazy } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { queryClient } from '@/lib/queryClient';
import { WatchlistProvider } from '@/contexts/WatchlistContext';
import { WebMcpBridge } from '@/webmcp/WebMcpBridge';
import { AppShell } from '@/components/layout/AppShell';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { IntroGate } from '@/components/intro/IntroGate';
import { PerPath } from '@/components/system/PerPath';
import { RouteErrorBoundary } from '@/components/system/RouteErrorBoundary';

const NotFound = lazy(() => import('./routes/NotFound'));
const Home = lazy(() => import('./routes/Home'));
const Calendar = lazy(() => import('./routes/Calendar'));
const Search = lazy(() => import('./routes/Search'));
const Browse = lazy(() => import('./routes/Browse'));
const TitleDetail = lazy(() => import('./routes/TitleDetail'));
const TitleConnections = lazy(() => import('./routes/TitleConnections'));
const PersonDetail = lazy(() => import('./routes/PersonDetail'));
const Login = lazy(() => import('./routes/Login'));
const Wrapped = lazy(() => import('./routes/Wrapped'));
const Duel = lazy(() => import('./routes/Duel'));
const Tonight = lazy(() => import('./routes/Tonight'));
const Credits = lazy(() => import('./routes/Credits'));
const ListLayout = lazy(() => import('./routes/list/ListLayout'));
const Watchlist = lazy(() => import('./routes/list/Watchlist'));
const WatchLater = lazy(() => import('./routes/list/WatchLater'));
const Watched = lazy(() => import('./routes/list/Watched'));
const CustomLists = lazy(() => import('./routes/list/CustomLists'));

const App = () => (
  <QueryClientProvider client={queryClient}>
    <WebMcpBridge />
    <WatchlistProvider>
      <TooltipProvider>
        <IntroGate>
          <Toaster />
          <BrowserRouter>
            {/* For the shell itself. Pages have their own boundary and loading
                state inside AppShell. */}
            <RouteErrorBoundary>
              <Routes>
                <Route element={<AppShell />}>
                  <Route path="/" element={<Home />} />
                  <Route path="/calendar" element={<Calendar />} />
                  <Route path="/search" element={<Search />} />
                  <Route path="/browse" element={<Browse />} />
                  <Route path="/duel" element={<Duel />} />
                  <Route path="/tonight" element={<Tonight />} />
                  <Route path="/title/:type/:id" element={<PerPath><TitleDetail /></PerPath>} />
                  <Route path="/title/:type/:id/connections" element={<PerPath><TitleConnections /></PerPath>} />
                  <Route path="/person/:id" element={<PerPath><PersonDetail /></PerPath>} />
                  <Route path="/credits" element={<Credits />} />
                  <Route path="/login" element={<Login />} />
                  <Route
                    path="/wrapped"
                    element={
                      <RequireAuth>
                        <Wrapped />
                      </RequireAuth>
                    }
                  />
                  <Route
                    path="/list"
                    element={
                      <RequireAuth>
                        <ListLayout />
                      </RequireAuth>
                    }
                  >
                    <Route index element={<Navigate to="watchlist" replace />} />
                    <Route path="watchlist" element={<Watchlist />} />
                    <Route path="later" element={<WatchLater />} />
                    <Route path="watched" element={<Watched />} />
                    <Route path="lists" element={<CustomLists />} />
                  </Route>
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Routes>
            </RouteErrorBoundary>
          </BrowserRouter>
        </IntroGate>
      </TooltipProvider>
    </WatchlistProvider>
  </QueryClientProvider>
);

export default App;
