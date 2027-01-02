// Preloaded into the real backend (`bun --preload`). The app hardcodes port 3001 and the vendor
// hosts, so redirect those here and refuse every other non-local request.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { createRequire } from "node:module";

const stub = process.env.VERIFY_STUB_URL!;
const port = Number(process.env.VERIFY_BACKEND_PORT!);

function redirect(input: string): string {
  const u = new URL(input);
  if (u.hostname === "openrouter.ai" || u.hostname === "api.tavily.com") return stub + u.pathname + u.search;
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return input;
  throw new Error(`verify-purplexity blocked a request to ${u.hostname}`);
}

const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) =>
  input instanceof Request
    ? realFetch(new Request(redirect(input.url), input), init)
    : realFetch(redirect(String(input)), init)) as typeof fetch;

// Hard stop below every HTTP client: if a redirect is ever missed, fail here instead of reaching the internet.
const local = (h: unknown) => h === "127.0.0.1" || h === "localhost";
for (const mod of [http, https] as any[]) for (const fn of ["request", "get"]) {
  const real = mod[fn];
  mod[fn] = function (...args: any[]) {
    const o = args[0];
    const host = typeof o === "string" ? new URL(o).hostname : (o.hostname ?? o.host ?? "localhost").replace(/:\d+$/, "");
    if (!local(host)) throw new Error(`verify-purplexity blocked a request to ${host}`);
    return real.apply(this, args);
  };
}

// Tavily uses axios, not fetch. The ESM and CJS builds are separate instances, so redirect both.
const tavily = Bun.resolveSync("@tavily/core", process.cwd());
const esm = (await import(Bun.resolveSync("axios", path.dirname(tavily)))).default;
const cjs = createRequire(tavily)("axios");
for (const axios of new Set<any>([esm, cjs.default ?? cjs])) axios.interceptors.request.use((c: any) => {
  c.url = redirect(c.baseURL ? new URL(c.url, c.baseURL).href : c.url);
  return c;
});

// `verify clock` writes an offset in ms to this file. Only Date.now() moves: `new Date()` and timers stay real.
const realNow = Date.now;
Date.now = () => {
  const file = process.env.VERIFY_CLOCK_FILE;
  return realNow() + (file && fs.existsSync(file) ? Number(fs.readFileSync(file, "utf8")) : 0);
};

const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function (this: http.Server, p: any, ...rest: any[]) {
  return p === 3001 ? (listen as any).call(this, port, "127.0.0.1", ...rest) : (listen as any).call(this, p, ...rest);
} as any;

// `verify sleep` writes a time to this file. Until then, refuse every request the way the real host does
// for a sleeping backend: a 429 that never reaches the app, so it has no CORS headers.
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (this: http.Server, event: any, ...args: any[]) {
  const file = process.env.VERIFY_SLEEP_FILE;
  if (event === "request" && file && fs.existsSync(file) && realNow() < Number(fs.readFileSync(file, "utf8"))) {
    const [req, res] = args;
    console.log(`asleep, refused ${req.method} ${req.url}`);
    res.writeHead(429, { "x-render-routing": "hibernate-rate-limited" }).end();
    return true;
  }
  const failFile = process.env.VERIFY_FAIL_CONVERSATION_FILE;
  if (event === "request" && failFile && args[0].method === "GET" && /^\/conversation\/[^/]+$/.test(args[0].url) && fs.existsSync(failFile)) {
    fs.unlinkSync(failFile);
    const [req, res] = args;
    console.log(`failed ${req.method} ${req.url} on request`);
    res.writeHead(500, { "access-control-allow-origin": "*" }).end();
    return true;
  }
  return (emit as any).call(this, event, ...args);
} as any;
