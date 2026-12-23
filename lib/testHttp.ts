import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";

// Request/response stand-ins for the vitest suites that drive api/** handlers.

export interface CallOptions {
  method?: string;
  /** A plain value is sent as JSON; an array of Buffers is sent chunk by chunk. */
  body?: unknown;
  headers?: Record<string, string>;
}

type Handler = (req: IncomingMessage, res: ServerResponse) => unknown;

let nextIp = 0;

export async function callHandler(handler: Handler, url: string, options: CallOptions = {}) {
  const { method = "GET", body, headers = {} } = options;
  const chunks =
    Array.isArray(body) && body.length > 0 && body.every((c) => Buffer.isBuffer(c))
      ? (body as Buffer[])
      : body === undefined
        ? []
        : [Buffer.from(typeof body === "string" ? body : JSON.stringify(body))];
  const req = Object.assign(Readable.from(chunks), {
    method,
    url,
    // A fresh address per call, so the per-IP limiter never couples two tests.
    headers: { "content-type": "application/json", "x-forwarded-for": `198.51.100.${nextIp++}`, ...headers },
    socket: {},
  }) as unknown as IncomingMessage;

  const sent: Record<string, string> = {};
  let text = "";
  const res = {
    statusCode: 200,
    setHeader: (name: string, value: unknown) => void (sent[name.toLowerCase()] = String(value)),
    end: (value?: string) => void (text = value ?? ""),
  };
  await handler(req, res as unknown as ServerResponse);
  return { status: res.statusCode, headers: sent, text, json: text ? JSON.parse(text) : undefined };
}
