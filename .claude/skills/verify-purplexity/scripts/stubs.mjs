// Local stand-ins for the three external services: Supabase Auth, Tavily, OpenRouter.
// Env: STUB_PORT, BACKEND_PORT, STUB_CHUNK_MS (delay between streamed chunks).
import http from "node:http";
import { randomUUID } from "node:crypto";
import { USERS } from "./fixtures.mjs";

const { STUB_PORT, BACKEND_PORT, WEBHOOK_SECRET } = process.env;
const CHUNK_MS = Number(process.env.STUB_CHUNK_MS ?? 150);
const codes = new Map(), tokens = new Map(), refresh = new Map();
const signedUp = new Set([USERS.google.id]); // the seeded user already has a row

const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const userJson = u => ({
  id: u.id, aud: "authenticated", role: "authenticated", email: u.email,
  app_metadata: { provider: u.provider, providers: [u.provider] },
  user_metadata: { name: u.name, email: u.email }, identities: [], created_at: "2026-01-01T00:00:00Z",
});
function session(u) {
  const now = Math.floor(Date.now() / 1000);
  const access_token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: u.id, email: u.email, aud: "authenticated", role: "authenticated", iat: now, exp: now + 3600, jti: randomUUID() })}.c3R1Yg`;
  const refresh_token = randomUUID();
  tokens.set(access_token, u); refresh.set(refresh_token, u);
  return { access_token, refresh_token, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, user: userJson(u) };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
const modelRequests = [];
let cancelledModelCalls = 0;

// Set by POST /fail-next. Only the next call that matches misbehaves.
const FAIL_KINDS = ["search", "silent-search", "model", "silent", "midway", "stall", "logout", "silent-logout"];
let failNext = null;
const takeFailure = (...kinds) => {
  if (!kinds.includes(failNext)) return null;
  const kind = failNext; failNext = null;
  return kind;
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${STUB_PORT}`);
  let raw = ""; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : {};
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "*",
    "access-control-allow-methods": "*",
  };
  const json = (code, o) => { res.writeHead(code, { ...cors, "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  if (url.pathname !== "/health") console.log(`${req.method} ${url.pathname}${url.search}`);

  switch (url.pathname) {
    case "/health": return json(200, { ok: true });

    // --- Supabase Auth (PKCE OAuth) ---
    case "/auth/v1/authorize": {
      const u = USERS[url.searchParams.get("provider")];
      if (!u) return json(400, { error: "unknown provider" });
      if (!signedUp.has(u.id)) {
        signedUp.add(u.id);
        // In production a Supabase database webhook does this on auth.users INSERT.
        const r = await fetch(`http://127.0.0.1:${BACKEND_PORT}/webhook/user_created`, {
          method: "POST", headers: { "content-type": "application/json", "x-webhook-secret": WEBHOOK_SECRET },
          body: JSON.stringify({ type: "INSERT", record: { id: u.id, email: u.email, raw_app_meta_data: { provider: u.provider }, raw_user_meta_data: { name: u.name } } }),
        });
        console.log(`webhook user_created -> ${r.status}`);
      }
      const code = randomUUID(); codes.set(code, u);
      const back = new URL(url.searchParams.get("redirect_to")); back.searchParams.set("code", code);
      res.writeHead(302, { location: back.href }); return res.end();
    }
    case "/auth/v1/token": {
      const store = url.searchParams.get("grant_type") === "pkce" ? codes : refresh;
      const key = body.auth_code ?? body.refresh_token;
      const u = store.get(key); store.delete(key);
      return u ? json(200, session(u)) : json(400, { error: "invalid_grant" });
    }
    case "/auth/v1/user": {
      const u = tokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
      return u ? json(200, userJson(u)) : json(403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT" });
    }
    case "/auth/v1/logout": {
      if (takeFailure("silent-logout")) return; // never answers
      if (takeFailure("logout")) return json(500, { code: 500, msg: "stub: sign-out is down" });
      const token = (req.headers.authorization ?? "").replace(/^Bearer /, ""), u = tokens.get(token);
      tokens.delete(token);
      // "global" ends the user's sessions on every device.
      if (url.searchParams.get("scope") === "global") for (const sessions of [tokens, refresh]) for (const [key, owner] of sessions) if (owner === u) sessions.delete(key);
      res.writeHead(204, cors); return res.end();
    }

    // --- Tavily ---
    case "/search":
      if (takeFailure("silent-search")) return; // never answers
      if (takeFailure("search")) return json(500, { detail: { error: "stub: search is down" } });
      return json(200, {
        query: body.query, answer: null, images: [], response_time: 0.01, request_id: randomUUID(),
        // The second address must never reach the page: it is not a web page.
        results: ["https://www.example.com/one", "javascript:alert(1)", "https://docs.example.org/two"].map((u, i) => ({
          title: `Title of ${u}`, url: u, content: `Stub content for ${body.query}`, raw_content: null, score: 0.9 - i / 10,
        })),
      });

    // --- OpenRouter ---
    case "/api/v1/chat/completions": {
      modelRequests.push(body);
      res.on("close", () => { if (!res.writableEnded) { cancelledModelCalls++; console.log("model call cancelled"); } });
      const text = m => typeof m.content === "string" ? m.content : m.content.map(p => p.text ?? "").join("");
      const query = text(body.messages.filter(m => m.role === "user").at(-1)).split("##USER_QUERY").at(-1).trim();
      if (takeFailure("model")) return json(402, { error: { code: 402, message: "stub: insufficient credits" } });
      if (takeFailure("silent")) return; // never answers
      const turns = body.messages.filter(m => m.role !== "system").length;
      const base = { id: `gen-${randomUUID()}`, created: Math.floor(Date.now() / 1000), model: body.model, provider: "Stub" };
      if (!body.stream)
        return json(200, { ...base, object: "chat.completion", usage, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: `rewritten: ${query}` } }] });
      const failure = takeFailure("midway", "stall");
      const answer = failure ? `<ANSWER>\nSTUB-PARTIAL to "${query}", cut off here [1] [2` : `<ANSWER>\nSTUB-ANSWER to "${query}" with **bold text** [1].\n- history turns: ${turns}\n- code like \`list[7]\` is no citation [2, 7]\n- end of answer [7]\n</ANSWER>\n\n<FOLLOW_UPS>\n<question>Tell me more about ${query}</question>\n<question>Who disagrees about ${query}</question>\n</FOLLOW_UPS>`;
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = o => res.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", ...o })}\n\n`);
      for (const content of answer.match(/[\s\S]{1,12}/g)) {
        chunk({ choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] });
        await sleep(CHUNK_MS);
        if (res.destroyed) return;
      }
      if (failure === "stall") return; // the connection stays open and silent
      if (failure === "midway") {
        chunk({ error: { code: 502, message: "stub: provider disconnected" }, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: "error" }] });
        return res.end();
      }
      chunk({ choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: "stop" }] });
      chunk({ choices: [], usage });
      res.write("data: [DONE]\n\n"); return res.end();
    }
    // --- Controls for tests and the verify helper ---
    case "/fail-next":
      if (!FAIL_KINDS.includes(body.kind)) return json(400, { error: `kind must be one of: ${FAIL_KINDS.join(", ")}` });
      failNext = body.kind;
      return json(200, { ok: true });
    // Every request the backend sent to OpenRouter.
    case "/model-requests": return json(200, modelRequests);
    // How many model calls the backend gave up on before they finished.
    case "/cancelled-model-calls": return json(200, cancelledModelCalls);
  }
  console.log(`UNHANDLED ${req.method} ${url.pathname}`);
  json(501, { error: `stub has no handler for ${url.pathname}` });
}).listen(Number(STUB_PORT), "127.0.0.1", () => console.log("stubs ready"));
