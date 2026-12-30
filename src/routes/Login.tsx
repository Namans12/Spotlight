import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { DEMO_GUEST_ENABLED } from '@/webmcp/demoGuest';
import { Sparkles, Loader2 } from 'lucide-react';

interface LocationState {
  from?: { pathname: string; search?: string };
}

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;

export default function Login() {
  const { isAuthenticated, login, loginGuest } = useAuth();
  const location = useLocation();
  const buttonRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [scriptReady, setScriptReady] = useState(false);

  const continueAsGuest = async () => {
    setError('');
    try {
      await loginGuest.mutateAsync();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start a guest session');
    }
  };

  useEffect(() => {
    if (!CLIENT_ID) {
      console.error('[login] VITE_GOOGLE_CLIENT_ID is not set for this build');
      setError('Sign-in is unavailable right now. You can still browse releases and search without an account.');
      return;
    }

    // The GIS script tag in index.html loads with async/defer, so it may not
    // be ready the instant this route mounts — poll rather than assume.
    let attempts = 0;
    const poll = setInterval(() => {
      attempts += 1;
      if (window.google?.accounts?.id) {
        clearInterval(poll);
        setScriptReady(true);
      } else if (attempts > 50) {
        clearInterval(poll);
        setError('Could not reach Google Sign-In - check your connection and reload.');
      }
    }, 100);
    return () => clearInterval(poll);
  }, []);

  useEffect(() => {
    if (!scriptReady || !buttonRef.current || !CLIENT_ID) return;

    window.google!.accounts.id.initialize({
      client_id: CLIENT_ID,
      callback: async (response) => {
        setError('');
        try {
          await login.mutateAsync(response.credential);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Sign-in failed');
        }
      },
    });

    window.google!.accounts.id.renderButton(buttonRef.current, {
      theme: 'filled_black',
      size: 'large',
      shape: 'pill',
      text: 'continue_with',
      logo_alignment: 'left',
    });
    // `login` changes identity on every render; the button only needs to be
    // (re-)rendered once the script is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scriptReady]);

  // Covers signing in here and arriving already signed in, by any route.
  if (isAuthenticated) {
    const from = (location.state as LocationState)?.from;
    return <Navigate to={from ? { pathname: from.pathname, search: from.search } : '/list'} replace />;
  }

  return (
    <div className="flex flex-col items-center justify-center py-20 max-w-sm mx-auto text-center">
      <Sparkles size={40} strokeWidth={1.5} className="mb-3 text-accent opacity-80" />
      <h1 className="font-display text-xl font-bold text-foreground">Sign in to Spotlight</h1>
      <p className="text-xs text-muted-foreground mt-1 mb-6">Your watchlist is private to your account and follows you to any device.</p>

      {!scriptReady && !error && <Loader2 size={20} className="animate-spin text-accent mb-4" />}
      {/* Google's button is a light-scheme frame. Inside a dark-scheme page the
          browser paints a white box behind it, so this one element opts out. One row high, because Google briefly stacks two copies of
          the button while it swaps its placeholder for the real one. */}
      <div ref={buttonRef} className="scheme-light h-10 overflow-x-visible overflow-y-clip" />

      {/* Hidden unless this build is the demo deployment — the server refuses
          guest sign-in without DEMO_GUEST=1, so showing the button elsewhere
          would just offer an action that always fails. */}
      {DEMO_GUEST_ENABLED && (
        <button
          type="button"
          onClick={continueAsGuest}
          disabled={loginGuest.isPending}
          className="mt-4 inline-flex items-center gap-2 text-xs font-medium text-muted-foreground underline decoration-dotted underline-offset-4 transition-colors hover:text-foreground disabled:opacity-60"
        >
          {loginGuest.isPending && <Loader2 size={16} className="animate-spin" />}
          Continue as guest (shared demo account, no sign-in)
        </button>
      )}

      {error && <p role="alert" className="text-xs text-danger font-medium mt-4">{error}</p>}
    </div>
  );
}
