import type { IncomingMessage } from "http";

// Request parsing shared by the api/** handlers.

/** Every JSON body this app sends itself is a few KB; the largest real one is
 *  a reorder of a very long list. */
const DEFAULT_MAX_BODY_BYTES = 64_000;

/** A request the caller got wrong. The message is safe to send back. */
export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Reads the whole body as UTF-8. Decoded once at the end: decoding chunk by
 *  chunk corrupts any character that straddles two of them. */
export function readBody(req: IncomingMessage, maxBytes = DEFAULT_MAX_BODY_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        // Keep draining rather than destroying the socket, or the caller sees
        // a connection reset instead of the 413.
        chunks.length = 0;
        reject(new RequestError(413, "request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Reads a body that must be a JSON object. An empty body counts as `{}`. */
export async function readJsonObject(req: IncomingMessage, maxBytes?: number): Promise<Record<string, unknown>> {
  const raw = await readBody(req, maxBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "{}");
  } catch {
    throw new RequestError(400, "body must be JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new RequestError(400, "body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

/** A positive integer id from a query string or JSON body, else null. */
export function parseId(raw: unknown): number | null {
  const value = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}
