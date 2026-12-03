// Refuses requests that a web page other than the viewer's own made the browser send. A multipart or
// plain POST is a "simple" request that browsers send cross-site without a preflight, so without this
// any page the user visits could make the server export its bytes or fill the data folder.
//
// The viewer's page is served either by this server or by the Vite dev server (`npm run dev`), which
// proxies `/api` and `/data` here. Vite's proxy rewrites `Host` to this server's address but passes
// the page's `Origin` on unchanged, so `Origin` may name either port while `Host` must always name
// this server. Requests with no browser signal at all (curl, `npm run open`, `inject` in tests) are
// not from a page and pass.

import type { FastifyReply, FastifyRequest } from 'fastify';

export const GUARD_MESSAGES = {
  foreignOrigin: 'Refused: the request came from a page other than the part viewer. Open the viewer itself and try again there.',
  foreignHost: 'Refused: the request was addressed to an unexpected host name. Open the viewer at http://127.0.0.1 or http://localhost on its own port.',
} as const;

const STATE_CHANGING = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

export interface GuardPorts {
  /** The port this server listens on. */
  server: number;
  /** The Vite dev server's port, whose page reaches the API through Vite's proxy. */
  vite: number;
}

const hostsFor = (port: number) => [`127.0.0.1:${port}`, `localhost:${port}`];

/** `Host` values accepted from a page: this server's own address only. */
export function allowedHosts(ports: GuardPorts): Set<string> {
  return new Set(hostsFor(ports.server));
}

/** `Origin` values accepted on state-changing requests: the viewer's page on either port. */
export function allowedOrigins(ports: GuardPorts): Set<string> {
  return new Set([...hostsFor(ports.server), ...hostsFor(ports.vite)].map((h) => `http://${h}`));
}

export type GuardVerdict = { ok: true } | { ok: false; message: string };

export interface GuardRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
}

const header = (req: GuardRequest, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

/** The decision, separate from Fastify so it can be tested as a table. */
export function checkRequest(req: GuardRequest, ports: GuardPorts): GuardVerdict {
  const path = req.url.split('?')[0];
  const isApi = path.startsWith('/api/');
  if (!isApi && !path.startsWith('/data/')) return { ok: true };
  const origin = header(req, 'origin');
  const fetchSite = header(req, 'sec-fetch-site')?.toLowerCase();
  const fromPage = origin !== undefined || fetchSite !== undefined;
  if (!fromPage) return { ok: true };

  // DNS rebinding: a foreign page whose name resolves to 127.0.0.1 is "same origin" to the browser,
  // but its requests still carry that foreign name in Host.
  const host = header(req, 'host')?.toLowerCase();
  if (!host || !allowedHosts(ports).has(host)) return { ok: false, message: GUARD_MESSAGES.foreignHost };

  if (!isApi || !STATE_CHANGING.has(req.method.toUpperCase())) return { ok: true };
  if (origin !== undefined && !allowedOrigins(ports).has(origin.toLowerCase())) return { ok: false, message: GUARD_MESSAGES.foreignOrigin };
  if (fetchSite === 'cross-site') return { ok: false, message: GUARD_MESSAGES.foreignOrigin };
  return { ok: true };
}

/** An `onRequest` hook: runs before the body is read, so a refused request writes and starts nothing. */
export function requestGuard(ports: GuardPorts) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const verdict = checkRequest({ method: req.method, url: req.url, headers: req.headers }, ports);
    if (!verdict.ok) return reply.code(403).header('Cache-Control', 'no-store').send({ error: verdict.message });
  };
}
