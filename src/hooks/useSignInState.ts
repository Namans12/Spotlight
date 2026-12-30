import { useLocation } from 'react-router-dom';

/** Router state for a link to the sign-in page, so signing in returns to the
 *  page the link was on instead of always landing on My List. */
export function useSignInState(): unknown {
  const location = useLocation();
  return location.pathname === '/login' ? location.state : { from: location };
}
