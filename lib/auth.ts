import { createHmac, timingSafeEqual } from "crypto";
import type { IncomingMessage, ServerResponse } from "http";
import { OAuth2Client } from "google-auth-library";
import { getDb } from "./db.js";
import { findGuestUserId, guestSessionsEnabled } from "./usersDb.js";

export const SESSION_COOKIE = "spotlight_session";
const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60; // 90 days

function requireSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return secret;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(payload: string): string {
  return createHmac("sha256", requireSecret()).update(payload).digest("base64url");
}

/** Session payload is deliberately just `{ userId, guest, iat }` — the row it names
 *  (email, display name, avatar) can change or be re-fetched; the cookie only
 *  needs to prove "this browser is user N until this date," the same shape
 *  the old passphrase session proved "this browser is the owner until this
 *  date." No sessions table: the HMAC signature is what makes this
 *  tamper-evident without one, same as before. `guest` marks the shared demo
 *  account, so its sessions end when the deployment stops offering it. */
export function createSessionCookie(userId: number, guest = false): string {
  const payload = JSON.stringify({ userId, guest, iat: Date.now() });
  const payloadB64 = base64url(payload);
  const signature = sign(payloadB64);
  const value = `${payloadB64}.${signature}`;
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}; Path=/`;
}

/** Set-Cookie header value that clears the session cookie immediately. */
export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Path=/`;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    cookies[key] = value;
  }
  return cookies;
}

interface Session {
  userId: number;
  /** Undefined on cookies issued before the flag existed. */
  guest: boolean | undefined;
}

/** Verifies the cookie's signature and expiry, returning the session it names
 *  or null if the cookie is missing, tampered with, expired, or malformed. */
function verifiedSession(req: IncomingMessage): Session | null {
  const cookies = parseCookies(req.headers.cookie);
  const value = cookies[SESSION_COOKIE];
  if (!value) return null;

  const [payloadB64, signature] = value.split(".");
  if (!payloadB64 || !signature) return null;

  const expected = sign(payloadB64);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  if (!timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString());
    const ageSeconds = (Date.now() - payload.iat) / 1000;
    if (!(ageSeconds >= 0 && ageSeconds <= SESSION_MAX_AGE_SECONDS)) return null;
    const userId = Number(payload.userId);
    if (!Number.isSafeInteger(userId) || userId <= 0) return null;
    return { userId, guest: typeof payload.guest === "boolean" ? payload.guest : undefined };
  } catch {
    return null;
  }
}

// Looked up at most once per instance, and only for a cookie too old to say
// whether it is the guest's.
let guestUserId: Promise<number | null> | null = null;

async function isGuestSession(session: Session): Promise<boolean> {
  if (session.guest !== undefined) return session.guest;
  guestUserId ??= findGuestUserId(getDb()).catch((err) => {
    guestUserId = null;
    throw err;
  });
  return (await guestUserId) === session.userId;
}

/** Test-only: forgets the cached guest account id. */
export function __resetGuestLookupForTests(): void {
  guestUserId = null;
}

/** True if the request carries a session cookie at all, valid or not. */
export function hasSessionCookie(req: IncomingMessage): boolean {
  return Boolean(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
}

/** The signed-in user's id, or null if the request is anonymous. Never writes
 *  a response — for read paths (like relations GET) where being logged out
 *  is a normal, valid state, not an error. */
export async function getSessionUserId(req: IncomingMessage): Promise<number | null> {
  const session = verifiedSession(req);
  if (!session) return null;
  if (!guestSessionsEnabled() && (await isGuestSession(session))) return null;
  return session.userId;
}

/** Writes a 401 and returns null if the request isn't authenticated, else
 *  returns the signed-in user's id. Route handlers should
 *  `const userId = await requireUserId(req, res); if (userId === null) return;`
 *  before doing anything that touches a specific user's data. */
export async function requireUserId(req: IncomingMessage, res: ServerResponse): Promise<number | null> {
  let status = 401;
  let error = "unauthorized";
  try {
    const userId = await getSessionUserId(req);
    if (userId !== null) return userId;
  } catch (err) {
    console.error("[auth] session check failed", err);
    status = 500;
    error = "could not check your session";
  }
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  res.end(JSON.stringify({ error }));
  return null;
}

let googleClient: OAuth2Client | null = null;

function requireGoogleClient(): OAuth2Client {
  if (!googleClient) {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) throw new Error("GOOGLE_CLIENT_ID is not set");
    googleClient = new OAuth2Client(clientId);
  }
  return googleClient;
}

export interface VerifiedGoogleUser {
  googleId: string;
  email: string;
  name: string;
  picture: string | null;
}

/** Verifies a Google Identity Services ID token *server-side*, against
 *  Google's own public keys (fetched and cached by the library) — this is
 *  what makes the token trustworthy, not merely well-formed. No client
 *  secret is involved: unlike the server-side authorization-code flow, this
 *  is a signature check against a public key, not an exchange that
 *  authenticates us to Google.
 *
 *  Throws on anything not good enough to sign someone in: bad signature,
 *  wrong audience, expired token, or an unverified email address (Google
 *  allows creating an account without confirming the address; trusting an
 *  unverified one would let someone claim an inbox they don't control). */
export async function verifyGoogleIdToken(idToken: string): Promise<VerifiedGoogleUser> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new Error("GOOGLE_CLIENT_ID is not set");

  const ticket = await requireGoogleClient().verifyIdToken({ idToken, audience: clientId });
  const payload = ticket.getPayload();
  if (!payload) throw new Error("empty token payload");
  if (!payload.email_verified) throw new Error("email not verified with Google");
  if (!payload.sub || !payload.email) throw new Error("token missing sub/email");

  return {
    googleId: payload.sub,
    email: payload.email,
    name: payload.name || payload.email,
    picture: payload.picture ?? null,
  };
}
