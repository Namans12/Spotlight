// Who has used how much of the day's LLM budget. Caps exist because Groq's
// free tier is a real ceiling and the endpoints are public.

import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIPv6 } from "node:net";
import { addressRow, lockDay, readCounts, takeSlot, type UsageKind, type UsageSql } from "./db/usage.js";
import { clientAddress } from "./http/rateLimit.js";

export type { UsageKind, UsageSql, UsageTx } from "./db/usage.js";

export interface Caps { session: number; address: number; global: number }
export type CapDecision = { allowed: true } | { allowed: false; reason: "session_cap" | "address_cap" | "global_cap" };

/** Who a slot is charged to: both values are hashes (see callerKeys). */
export interface UsageCaller { session: string; address: string }

/** The UTC calendar day, which is also when every cap resets. */
export const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

/** The session id is whatever the SPA keeps in localStorage and sends as
 *  X-Pulse-Session. It is client-chosen, so it is bounded before hashing. */
const MAX_SESSION_ID = 200;

/** An IPv6 customer usually holds a whole /64 and can use any address in it, so
 *  the network is what gets counted. IPv4 addresses are returned as they are. */
function network(address: string): string {
  if (!isIPv6(address)) return address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  // URL parsing normalises case, leading zeros and the "::" position.
  const [head, tail] = new URL(`http://[${address.split("%")[0]}]`).hostname.slice(1, -1).split("::");
  const left = head ? head.split(":") : [];
  const zeros = tail === undefined ? 0 : 8 - left.length - (tail ? tail.split(":").length : 0);
  return `${[...left, ...Array<string>(zeros).fill("0"), ...(tail ? tail.split(":") : [])].slice(0, 4).join(":")}::/64`;
}

/** The stored identities of a caller for one day. `session` is sha256 of the
 *  X-Pulse-Session header plus the UTC day, so yesterday's rows cannot be linked
 *  to today's and the table holds nothing that could be replayed as a
 *  credential; with no header it hashes the client address instead (the same
 *  rule as the rate limiter). `address` always hashes the client address: the
 *  session id is the caller's own choice, so it cannot be the only limit. No
 *  raw value leaves this function, so none can reach a log or a database row. */
export function callerKeys(req: IncomingMessage, now: Date): UsageCaller {
  const raw = req.headers["x-pulse-session"];
  const header = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  const address = clientAddress(req);
  const hash = (identity: string) => createHash("sha256").update(`${identity}:${utcDay(now)}`).digest("hex");
  return { session: hash(header ? header.slice(0, MAX_SESSION_ID) : address), address: hash(network(address)) };
}

/** Session cap first, then the address, then global, so a caller who is over
 *  their own limit is told that, whatever the day's total. */
export function capDecision(counts: Caps, caps: Caps): CapDecision {
  if (counts.session >= caps.session) return { allowed: false, reason: "session_cap" };
  if (counts.address >= caps.address) return { allowed: false, reason: "address_cap" };
  if (counts.global >= caps.global) return { allowed: false, reason: "global_cap" };
  return { allowed: true };
}

/** Takes one slot of the day's budget, atomically: an allowed call consumes
 *  one, a denied call consumes nothing (so refusals do not inflate the global
 *  total), and two concurrent calls cannot both take the last slot. The
 *  per-day advisory lock serialises the read and the increment; the
 *  conditional upsert's own WHERE is the second line of defence. */
export async function takeUsage(sql: UsageSql, caller: UsageCaller, kind: UsageKind, caps: Caps, now: Date = new Date()): Promise<CapDecision> {
  const day = utcDay(now);
  return sql.begin(async (tx) => {
    await lockDay(tx, day);
    const decision = capDecision(await readCounts(tx, caller, kind, day), caps);
    if (!decision.allowed) return decision;
    if (!(await takeSlot(tx, caller.session, kind, day, caps.session))) return { allowed: false, reason: "session_cap" };
    await takeSlot(tx, addressRow(caller.address), kind, day, caps.address);
    return decision;
  });
}
