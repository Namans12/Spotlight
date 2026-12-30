import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useSignInState } from '@/hooks/useSignInState';
import Login from '@/routes/Login';
import { RequireAuth } from './RequireAuth';

const auth = {
  isAuthenticated: false, isLoading: false, isError: false, retry: vi.fn(),
  login: { mutateAsync: vi.fn() }, loginGuest: { mutateAsync: vi.fn(), isPending: false },
};
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));

const appAt = (path: string) => (
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/wrapped" element={<RequireAuth><p>your year</p></RequireAuth>} />
      <Route path="/list" element={<p>your list</p>} />
      <Route path="/login" element={<Login />} />
    </Routes>
  </MemoryRouter>
);
const renderAt = (path: string) => render(appAt(path));

beforeEach(() => {
  Object.assign(auth, { isAuthenticated: false, isLoading: false, isError: false });
  auth.retry.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('RequireAuth', () => {
  it('offers a retry when the session check failed, instead of a sign-in page', async () => {
    auth.isError = true;
    renderAt('/wrapped');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not check whether you are signed in');
    expect(screen.queryByText('Sign in to Spotlight')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(auth.retry).toHaveBeenCalledTimes(1);
  });

  it('sends someone who is signed out to sign in, and back again afterwards', () => {
    const view = renderAt('/wrapped');
    expect(screen.getByText('Sign in to Spotlight')).toBeInTheDocument();
    auth.isAuthenticated = true;
    view.rerender(appAt('/wrapped'));
    expect(screen.getByText('your year')).toBeInTheDocument();
  });
});

describe('Login', () => {
  it('goes back to the page the sign-in link was on, filters included', () => {
    const Page = () => <Link to="/login" state={useSignInState()}>Sign in</Link>;
    const Shown = () => { const { pathname, search } = useLocation(); return <><p>{pathname + search}</p><Page /></>; };
    const app = () => <MemoryRouter initialEntries={['/title/tv/1399?from=x']}><Routes>
      <Route path="/title/:type/:id" element={<Shown />} />
      <Route path="/login" element={<><Page /><Login /></>} />
    </Routes></MemoryRouter>;
    const view = render(app());
    fireEvent.click(screen.getByRole('link', { name: 'Sign in' }));
    // The same link on the sign-in page itself must not replace where to return to.
    fireEvent.click(screen.getByRole('link', { name: 'Sign in' }));
    auth.isAuthenticated = true;
    view.rerender(app());
    expect(screen.getByText('/title/tv/1399?from=x')).toBeInTheDocument();
  });

  it('has nothing to ask someone who is already signed in', () => {
    auth.isAuthenticated = true;
    renderAt('/login');
    expect(screen.getByText('your list')).toBeInTheDocument();
  });
});
