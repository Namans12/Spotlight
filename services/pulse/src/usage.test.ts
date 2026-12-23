import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { callerKeys, capDecision, takeUsage, utcDay, type UsageSql, type UsageTx } from "./usage.js";

const req = (headers: Record<string, string | string[]> = {}, remoteAddress = "10.0.0.9") =>
  ({ headers, socket: { remoteAddress } }) as unknown as IncomingMessage;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const NOW = new Date("2026-10-21T23:59:30Z");

describe("capDecision (session first, then address, then global)", () => {
  const caps = { session: 30, address: 90, global: 800 };
  it("denies on the session cap before looking at the global one", () => {
    expect(capDecision({ session: 30, address: 0, global: 1 }, caps)).toEqual({ allowed: false, reason: "session_cap" });
    expect(capDecision({ session: 30, address: 0, global: 800 }, caps)).toEqual({ allowed: false, reason: "session_cap" });
  });
  it("denies on the global cap when the session is under its own", () => {
    expect(capDecision({ session: 1, address: 0, global: 800 }, caps)).toEqual({ allowed: false, reason: "global_cap" });
  });
  it("denies on the address cap whatever the session's own count", () => {
    expect(capDecision({ session: 0, address: 90, global: 1 }, caps)).toEqual({ allowed: false, reason: "address_cap" });
    expect(capDecision({ session: 0, address: 90, global: 800 }, caps)).toEqual({ allowed: false, reason: "address_cap" });
  });
  it("allows below all of them, and treats a cap of 0 as closed", () => {
    expect(capDecision({ session: 29, address: 0, global: 799 }, caps)).toEqual({ allowed: true });
    expect(capDecision({ session: 0, address: 0, global: 0 }, { session: 0, address: 5, global: 5 })).toEqual({ allowed: false, reason: "session_cap" });
    expect(capDecision({ session: 0, address: 0, global: 0 }, { session: 5, address: 5, global: 0 })).toEqual({ allowed: false, reason: "global_cap" });
  });
});

describe("utcDay", () => {
  it("is the UTC calendar day, not the local one", () => {
    expect(utcDay(NOW)).toBe("2026-10-21");
    expect(utcDay(new Date("2026-10-22T00:00:01Z"))).toBe("2026-10-22");
  });
});

describe("callerKeys: session", () => {
  it("hashes the X-Pulse-Session header with the UTC day", () => {
    expect(callerKeys(req({ "x-pulse-session": "abc-123" }), NOW).session).toBe(sha("abc-123:2026-10-21"));
  });
  it("changes at the UTC day boundary", () => {
    const next = new Date("2026-10-22T00:00:00Z");
    expect(callerKeys(req({ "x-pulse-session": "abc-123" }), next).session).not.toBe(callerKeys(req({ "x-pulse-session": "abc-123" }), NOW).session);
  });
  it("falls back to the rightmost X-Forwarded-For entry, as the rate limiter does", () => {
    const k = callerKeys(req({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" }), NOW).session;
    expect(k).toBe(sha("203.0.113.7:2026-10-21"));
  });
  it("falls back to the socket address with no header at all", () => {
    expect(callerKeys(req({}, "192.0.2.4"), NOW).session).toBe(sha("192.0.2.4:2026-10-21"));
  });
  it("treats an empty or whitespace header as absent", () => {
    expect(callerKeys(req({ "x-pulse-session": "   " }, "192.0.2.4"), NOW).session).toBe(sha("192.0.2.4:2026-10-21"));
  });
  it("never returns the raw header or address", () => {
    const k = callerKeys(req({ "x-pulse-session": "raw-session-id" }, "192.0.2.4"), NOW).session;
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(k).not.toContain("raw-session-id");
    expect(callerKeys(req({}, "192.0.2.4"), NOW).session).not.toContain("192.0.2.4");
  });
  it("bounds an oversized header instead of hashing megabytes", () => {
    const huge = "x".repeat(100_000);
    expect(callerKeys(req({ "x-pulse-session": huge }), NOW).session).toBe(sha(`${"x".repeat(200)}:2026-10-21`));
  });
});

describe("callerKeys: address", () => {
  const address = (xff: string) => callerKeys(req({ "x-pulse-session": "s", "x-forwarded-for": xff }), NOW).address;
  it("is the hashed client address and day, whatever the session header says", () => {
    expect(address("203.0.113.7")).toBe(sha("203.0.113.7:2026-10-21"));
    expect(callerKeys(req({ "x-pulse-session": "a" }), NOW).address).toBe(callerKeys(req({ "x-pulse-session": "b" }), NOW).address);
  });
  it("counts an IPv6 network (/64) as one address, since one customer holds all of it", () => {
    expect(address("2001:db8:1:2::1")).toBe(address("2001:db8:1:2:aaaa:bbbb:cccc:dddd"));
    expect(address("2001:db8:1:2::1")).not.toBe(address("2001:db8:1:3::1"));
    expect(address("2001:db8::1")).toBe(address("2001:0db8:0:0:5::"));
  });
  it("treats an IPv4-mapped address as the IPv4 address it carries", () => {
    expect(address("::ffff:203.0.113.7")).toBe(address("203.0.113.7"));
    expect(address("::ffff:203.0.113.7")).not.toBe(address("::ffff:203.0.113.8"));
  });
});

/** An in-memory stand-in for the statements takeUsage issues, run one
 *  transaction at a time like the advisory lock does. */
function fakeUsageSql() {
  const rows = new Map<string, number>(); // `${hash}|${day}|${kind}`
  const log: { text: string; values: unknown[] }[] = [];
  const sql: UsageSql = {
    async begin(fn) {
      const tx: UsageTx = async (strings, ...values) => {
        const text = strings.join("?").replace(/\s+/g, " ").trim();
        log.push({ text, values });
        if (text.startsWith("SELECT pg_advisory_xact_lock(hashtext('pulse_usage:' || ?::text))")) return [];
        if (text.includes("FROM pulse_usage WHERE day = ?::date")) {
          const [hash, kind, addr, , day] = values as string[];
          expect(text).toContain("NOT LIKE 'addr:%'");
          let global = 0, session = 0, address = 0;
          for (const [k, c] of rows) {
            const [h, d, kd] = k.split("|");
            if (d !== day) continue;
            if (!h.startsWith("addr:")) global += c;
            if (h === hash && kd === kind) session += c;
            if (h === addr && kd === kind) address += c;
          }
          return [{ global, session, address }];
        }
        if (text.startsWith("INSERT INTO pulse_usage (session_hash, day, kind, count) VALUES (?, ?::date, ?, 1) ON CONFLICT (session_hash, day, kind) DO UPDATE SET count = pulse_usage.count + 1 WHERE pulse_usage.count < ? RETURNING count")) {
          const [hash, day, kind, cap] = values as [string, string, string, number];
          const key = `${hash}|${day}|${kind}`;
          const cur = rows.get(key);
          if (cur === undefined) { rows.set(key, 1); return [{ count: 1 }]; }
          if (cur < cap) { rows.set(key, cur + 1); return [{ count: cur + 1 }]; }
          return [];
        }
        throw new Error(`unexpected statement: ${text}`);
      };
      return fn(tx);
    },
  };
  return { sql, rows, log };
}

describe("takeUsage", () => {
  /** Each session at its own address, unless the test says otherwise. */
  const by = (session: string, address = `ip-of-${session}`) => ({ session, address });
  const caps = { session: 2, address: 99, global: 3 };
  it("allows up to the session cap, then denies without consuming anything", async () => {
    const { sql, rows, log } = fakeUsageSql();
    expect(await takeUsage(sql, by("s1"), "campaign", caps, NOW)).toEqual({ allowed: true });
    expect(await takeUsage(sql, by("s1"), "campaign", caps, NOW)).toEqual({ allowed: true });
    const before = log.length;
    expect(await takeUsage(sql, by("s1"), "campaign", caps, NOW)).toEqual({ allowed: false, reason: "session_cap" });
    expect(rows.get("s1|2026-10-21|campaign")).toBe(2);
    expect(log.slice(before).some((c) => c.text.startsWith("INSERT"))).toBe(false);
  });

  it("sums chat and campaign across sessions for the global cap, and a denial does not inflate it", async () => {
    const { sql, rows } = fakeUsageSql();
    expect(await takeUsage(sql, by("s1"), "campaign", caps, NOW)).toEqual({ allowed: true });
    expect(await takeUsage(sql, by("s2"), "chat", caps, NOW)).toEqual({ allowed: true });
    expect(await takeUsage(sql, by("s3"), "campaign", caps, NOW)).toEqual({ allowed: true });
    expect(await takeUsage(sql, by("s4"), "chat", caps, NOW)).toEqual({ allowed: false, reason: "global_cap" });
    expect(await takeUsage(sql, by("s4"), "chat", caps, NOW)).toEqual({ allowed: false, reason: "global_cap" });
    expect([...rows].filter(([k]) => !k.startsWith("addr:")).reduce((a, [, c]) => a + c, 0)).toBe(3);
  });

  it("keeps the kinds' session counts apart and the days apart", async () => {
    const { sql } = fakeUsageSql();
    expect(await takeUsage(sql, by("s1"), "campaign", { session: 1, address: 99, global: 99 }, NOW)).toEqual({ allowed: true });
    expect(await takeUsage(sql, by("s1"), "chat", { session: 1, address: 99, global: 99 }, NOW)).toEqual({ allowed: true });
    expect(await takeUsage(sql, by("s1"), "campaign", { session: 1, address: 99, global: 99 }, NOW)).toEqual({ allowed: false, reason: "session_cap" });
    expect(await takeUsage(sql, by("s1"), "campaign", { session: 1, address: 99, global: 99 }, new Date("2026-10-22T00:00:01Z"))).toEqual({ allowed: true });
  });

  it("limits one address across the sessions it presents, without counting those drafts twice in the day's total", async () => {
    const { sql, rows } = fakeUsageSql();
    const c = { session: 1, address: 3, global: 4 };
    for (const s of ["s1", "s2", "s3"]) expect(await takeUsage(sql, by(s, "ip-1"), "campaign", c, NOW)).toEqual({ allowed: true });
    const before = new Map(rows);
    expect(await takeUsage(sql, by("s4", "ip-1"), "campaign", c, NOW)).toEqual({ allowed: false, reason: "address_cap" });
    expect(rows).toEqual(before); // a refusal consumes nothing
    expect(await takeUsage(sql, by("s4", "ip-2"), "campaign", c, NOW)).toEqual({ allowed: true });
    expect(await takeUsage(sql, by("s5", "ip-3"), "campaign", c, NOW)).toEqual({ allowed: false, reason: "global_cap" });
  });

  it("keeps an address's chat and campaign counts apart", async () => {
    const { sql } = fakeUsageSql();
    const c = { session: 9, address: 1, global: 9 };
    expect(await takeUsage(sql, by("s1", "ip-1"), "campaign", c, NOW)).toEqual({ allowed: true });
    expect(await takeUsage(sql, by("s2", "ip-1"), "chat", c, NOW)).toEqual({ allowed: true });
    expect(await takeUsage(sql, by("s3", "ip-1"), "chat", c, NOW)).toEqual({ allowed: false, reason: "address_cap" });
  });

  it("takes the per-day advisory lock first and passes every value as a parameter", async () => {
    const { sql, log } = fakeUsageSql();
    await takeUsage(sql, by("hash-1"), "campaign", caps, NOW);
    expect(log[0].text).toContain("pg_advisory_xact_lock(hashtext('pulse_usage:' || ?::text))");
    expect(log[0].values).toEqual(["2026-10-21"]);
    for (const c of log) expect(c.text).not.toContain("hash-1");
    expect(log.at(-2)!.values).toEqual(["hash-1", "2026-10-21", "campaign", 2]);
    expect(log.at(-1)!.values).toEqual(["addr:ip-of-hash-1", "2026-10-21", "campaign", 99]);
  });

  it("denies as session_cap if the conditional upsert itself refuses (defence in depth)", async () => {
    const { sql } = fakeUsageSql();
    const wrapped: UsageSql = {
      begin: (fn) => sql.begin(async (tx) => fn(async (s, ...v) => {
        const text = s.join("?");
        // Make the count read stale so only the upsert's own WHERE can refuse.
        if (text.includes("FROM pulse_usage WHERE day")) return [{ global: 0, session: 0, address: 0 }];
        return tx(s, ...v);
      })),
    };
    await takeUsage(wrapped, by("s1"), "campaign", { session: 1, address: 99, global: 9 }, NOW);
    expect(await takeUsage(wrapped, by("s1"), "campaign", { session: 1, address: 99, global: 9 }, NOW)).toEqual({ allowed: false, reason: "session_cap" });
  });
});
