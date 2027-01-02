#!/usr/bin/env node
// Usage: verify.mjs <command>. Run with no command for help.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedSql, USERS } from "./fixtures.mjs";

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.dirname(SCRIPTS);
const REPO = path.resolve(SKILL, "../../..");
const BACKEND = path.join(REPO, "backend"), FRONTEND = path.join(REPO, "frontend");
const RUN = process.env.VERIFY_RUN ?? "default";
if (!/^[\w-]+$/.test(RUN)) fail("VERIFY_RUN may only contain letters, digits, _ and -");
const DIR = path.join(fs.realpathSync(os.tmpdir()), "verify-purplexity", RUN);
const STATE = path.join(DIR, "state.json");
const EVIDENCE = path.join(SKILL, "evidence", RUN);
const WEBHOOK_SECRET = "stub-webhook-secret";
const HELP = `verify.mjs <command>            (VERIFY_RUN=<name> selects an isolated instance)
  up [--api]             launch postgres, stubs, backend, frontend and a headless browser
                         (--api: backend only, for API tests)
  doctor                 read-only health check
  down                   stop what 'up' started and delete scratch state (evidence is kept)
  goto <path>            open an app path, e.g. goto /auth
  click|hover <sel>      sel is any Playwright selector, e.g. 'role=button[name="New Thread"]'
  fill <sel> <text>      type into a field
  press <key>            e.g. press Enter
  expect <sel> [ms]      wait until visible (default 10000)
  gone <sel> [ms]        wait until absent or hidden
  opens <sel>            click a link and print the address it opens in a new tab
  text <sel>             print visible text
  url                    print the current URL
  tab <n>                use tab n from now on, opening it if needed. The first tab is 1
  proof <name>           save evidence/<run>/<name>.png and <name>.aria.txt
  fail <kind>            make the next matching call misbehave: search (search returns an error),
                         silent-search (search never answers), model (error before any text),
                         silent (model never answers), midway (error after some text),
                         stall (some text, then silence), logout (sign-out returns an error),
                         silent-logout (sign-out never answers),
                         conversation (loading a conversation returns an error)
  sleep <ms>             refuse every backend request for this long, like a sleeping host
  clock <time>           move the backend's clock, e.g. clock 2027-02-01T23:59:00Z. It keeps running from there
  sql <query>            query this run's throwaway database
  logs <stubs|backend|frontend|postgres|browser> [lines]`;

function fail(m) { console.error(`FAIL ${m}`); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const startedAt = pid => { try { return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }).trim(); } catch { return ""; } };
const ours = p => alive(p.pid) && startedAt(p.pid) === p.started; // guards against pid reuse
const readState = () => fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : null;
const need = () => readState() ?? fail(`no instance "${RUN}". Run: verify.mjs up`);
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });
const psql = (st, q) => execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-P", "pager=off", st.db, "-c", q], { encoding: "utf8" });
async function until(what, fn, ms = 30000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { if (await fn()) return; } catch (e) { last = e; } await sleep(200); }
  throw new Error(`${what} not ready after ${ms}ms${last ? `: ${last.message}` : ""} (see: verify.mjs logs)`);
}
const get = (u, o = {}) => fetch(u, { signal: AbortSignal.timeout(10000), ...o });

async function up(apiOnly) {
  const old = readState();
  if (old) fail(`instance "${RUN}" already exists. Use it, run 'down', or pick another VERIFY_RUN.`);
  for (const b of ["bun", "initdb", "postgres", "psql"]) { try { execFileSync("which", [b]); } catch { fail(`${b} is not on PATH`); } }
  for (const d of apiOnly ? [BACKEND] : [BACKEND, FRONTEND]) if (!fs.existsSync(path.join(d, "node_modules"))) fail(`run 'bun install' in ${d}`);
  const { chromium } = apiOnly ? {} : await import("playwright-core").catch(() => fail(`run: bun install --cwd ${SKILL}`));
  fs.mkdirSync(DIR, { recursive: true });
  const ports = {}; for (const k of ["postgres", "stubs", "backend", "frontend", "browser"]) ports[k] = await freePort();
  const st = {
    run: RUN, ports, procs: {}, at: Date.now(),
    app: `http://localhost:${ports.frontend}`, api: `http://127.0.0.1:${ports.backend}`, stub: `http://127.0.0.1:${ports.stubs}`,
    db: `postgresql://verify@127.0.0.1:${ports.postgres}/postgres`,
  };
  const save = () => fs.writeFileSync(STATE, JSON.stringify(st, null, 2));
  save();
  const start = (name, cmd, args, cwd, env = {}) => {
    const fd = fs.openSync(path.join(DIR, `${name}.log`), "a");
    const c = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", fd, fd] });
    c.on("error", e => console.error(`${name}: ${e.message}`)); c.unref();
    st.procs[name] = { pid: c.pid, started: startedAt(c.pid) }; save();
  };
  try {
    const data = path.join(DIR, "pgdata");
    execFileSync("initdb", ["-D", data, "-U", "verify", "-A", "trust", "-E", "UTF8", "--locale=C"], { stdio: "pipe" });
    start("postgres", "postgres", ["-D", data, "-p", String(ports.postgres), "-c", "listen_addresses=127.0.0.1", "-c", "unix_socket_directories="], DIR, { LC_ALL: "C" });
    await until("postgres", () => execFileSync("psql", ["-X", st.db, "-c", "select 1"], { stdio: "pipe" }));

    // Every variable in backend/.env is overridden and dotenv is pointed at nothing: real credentials never load.
    const env = {
      DOTENV_CONFIG_PATH: "/dev/null", DATABASE_URL: st.db, DIRECT_URL: st.db,
      SUPABASE_URL: st.stub, SUPABASE_URL_SECRET: "stub", TAVILY_API_KEY: "tvly-stub", OPENROUTER_API_KEY: "stub",
      GITHUB_OAUTH_CLIENT_ID: "stub", GITHUB_OAUTH_CLIENT_SECRET: "stub",
      SUPABASE_WEBHOOK_SECRET: WEBHOOK_SECRET, VERIFY_STUB_URL: st.stub, VERIFY_BACKEND_PORT: String(ports.backend),
      VERIFY_SLEEP_FILE: path.join(DIR, "asleep-until"), VERIFY_CLOCK_FILE: path.join(DIR, "clock-offset"),
      VERIFY_FAIL_CONVERSATION_FILE: path.join(DIR, "fail-conversation"),
    };
    const prisma = (...a) => execFileSync("bun", ["--bun", "run", "prisma", ...a], { cwd: BACKEND, env: { ...process.env, ...env }, stdio: "pipe" });
    const schema = path.join(BACKEND, "prisma/schema.prisma"), client = path.join(BACKEND, "generated/prisma/client.ts");
    if (!fs.existsSync(client) || fs.statSync(schema).mtimeMs > fs.statSync(client).mtimeMs) prisma("generate");
    prisma("migrate", "deploy");
    psql(st, seedSql());

    start("stubs", process.execPath, [path.join(SCRIPTS, "stubs.mjs")], DIR, { STUB_PORT: String(ports.stubs), BACKEND_PORT: String(ports.backend), WEBHOOK_SECRET });
    await until("stubs", async () => (await get(`${st.stub}/health`)).ok);
    start("backend", "bun", ["--env-file=/dev/null", "--preload", path.join(SCRIPTS, "backend-preload.ts"), "index.ts"], BACKEND, env);
    await until("backend", async () => (await get(`${st.api}/conversations`)).status === 403);
    if (apiOnly) return console.log(`READY ${st.api}  (run "${RUN}", API only)`);

    const bunfig = path.join(DIR, "bunfig.toml");
    fs.writeFileSync(bunfig, `[serve.static]\nplugins = ["bun-plugin-tailwind", ${JSON.stringify(path.join(SCRIPTS, "frontend-plugin.ts"))}]\nenv = "BUN_PUBLIC_*"\n`);
    start("frontend", "bun", [`--config=${bunfig}`, "--hot", "src/index.tsx"], FRONTEND, {
      PORT: String(ports.frontend), BUN_PUBLIC_SUPABASE_URL: st.stub, BUN_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "stub", VERIFY_BACKEND_URL: st.api,
    });
    await until("frontend bundle", async () => (await bundle(st)).includes(st.api), 60000);

    const exe = [chromium.executablePath(), "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => fs.existsSync(p));
    if (!exe) throw new Error("no Chromium or Chrome found. Run: npx playwright@1.58.2 install chromium");
    start("browser", exe, [
      "--headless=new", `--remote-debugging-port=${ports.browser}`, `--user-data-dir=${path.join(DIR, "profile")}`,
      "--no-first-run", "--no-default-browser-check", "--window-size=1280,800",
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost", "about:blank",
    ], DIR);
    await until("browser", async () => (await get(`http://127.0.0.1:${ports.browser}/json/version`)).ok);
  } catch (e) {
    console.error(String(e.stderr ?? "") + e.message);
    console.error(`Startup failed. Logs: ${DIR}. Run 'verify.mjs down' before retrying.`);
    process.exit(1);
  }
  console.log(`READY ${st.app}  (run "${RUN}")`);
}

// The JS the browser would load, so we can tell which backend it talks to.
async function bundle(st) {
  const html = await (await get(st.app)).text();
  const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);
  return (await Promise.all(srcs.map(async s => (await get(new URL(s, st.app))).text()))).join("\n");
}

async function doctor() {
  const st = need(); let bad = 0;
  if (!st.procs.frontend) fail(`instance "${RUN}" is API only`);
  const check = async (name, fn) => {
    try { const r = await fn(); if (r === false) throw new Error("check failed"); console.log(`ok    ${name}`); }
    catch (e) { bad++; console.log(`FAIL  ${name}: ${e.message.split("\n")[0]}`); }
  };
  for (const n of ["postgres", "stubs", "backend", "frontend", "browser"]) await check(`${n} is running and owns port ${st.ports[n]}`, () => {
    if (!st.procs[n] || !ours(st.procs[n])) throw new Error("process is gone");
    const pids = execFileSync("lsof", ["-nP", "-t", `-iTCP:${st.ports[n]}`, "-sTCP:LISTEN"], { encoding: "utf8" }).trim().split("\n");
    if (!pids.includes(String(st.procs[n].pid))) throw new Error(`port is owned by pid ${pids}`);
  });
  await check("database has the seeded user", () => psql(st, `select email from "User"`).includes(USERS.google.email));
  await check("backend rejects a request with no token", async () => (await get(`${st.api}/conversations`)).status === 403);
  await check("frontend bundle uses the local backend, not production", async () => { const b = await bundle(st); return b.includes(st.api) && !b.includes("onrender.com\""); });
  await check("backend source is unchanged since launch (it does not hot reload)", () => {
    const newer = fs.readdirSync(BACKEND).filter(f => f.endsWith(".ts") && fs.statSync(path.join(BACKEND, f)).mtimeMs > st.at);
    if (newer.length) throw new Error(`${newer.join(", ")} changed: run down, then up`);
  });
  console.log(bad ? `NOT HEALTHY (${bad} failed)` : `HEALTHY ${st.app}`);
  process.exit(bad ? 1 : 0);
}

async function down() {
  const st = readState();
  if (!st) return console.log(`nothing to stop for "${RUN}"`);
  for (const n of ["browser", "frontend", "backend", "stubs", "postgres"]) {
    const p = st.procs[n]; if (!p || !ours(p)) continue;
    const sig = s => { try { process.kill(n === "postgres" ? p.pid : -p.pid, s); } catch {} };
    sig(n === "postgres" ? "SIGINT" : "SIGTERM");
    for (let i = 0; i < 50 && alive(p.pid); i++) await sleep(100);
    if (alive(p.pid)) { sig("SIGKILL"); await sleep(200); }
    if (alive(p.pid)) fail(`${n} (pid ${p.pid}) did not stop; scratch kept at ${DIR}`);
  }
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(`stopped "${RUN}". Evidence kept in ${EVIDENCE}`);
}

async function drive(cmd, a) {
  const st = need();
  const { chromium } = await import("playwright-core");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${st.ports.browser}`);
  const context = browser.contexts()[0];
  // Tabs are remembered by the browser's own id for them, because the order of pages() can change.
  const idOf = async p => (await (await context.newCDPSession(p)).send("Target.getTargetInfo")).targetInfo.targetId;
  const tabs = st.tabs ?? { ids: [await idOf(context.pages()[0])], current: 0 };
  if (cmd === "tab") {
    tabs.current = Number(a[0]) - 1;
    if (!(tabs.current >= 0 && tabs.current <= tabs.ids.length)) fail(`tab needs a number from 1 to ${tabs.ids.length + 1}`);
    if (tabs.current === tabs.ids.length) tabs.ids.push(await idOf(await context.newPage()));
    fs.writeFileSync(STATE, JSON.stringify({ ...st, tabs }, null, 2));
  }
  let page;
  for (const p of context.pages()) if (await idOf(p) === tabs.ids[tabs.current]) page = p;
  if (!page) fail(`tab ${tabs.current + 1} is closed`);
  page.setDefaultTimeout(10000);
  const loc = () => page.locator(a[0] ?? fail(`${cmd} needs a selector`)).first();
  try {
    switch (cmd) {
      case "goto": await page.goto(new URL(a[0] ?? "/", st.app).href); break;
      case "click": await loc().click(); break;
      case "hover": await loc().hover(); break;
      case "fill": await loc().fill(a[1] ?? ""); break;
      case "press": await page.keyboard.press(a[0]); break;
      case "expect": await loc().waitFor({ state: "visible", timeout: Number(a[1] ?? 10000) }); break;
      case "gone": await page.locator(a[0]).first().waitFor({ state: "hidden", timeout: Number(a[1] ?? 10000) }); break;
      case "text": console.log(await loc().innerText()); return;
      case "opens": {
        // The browser cannot reach other hosts, so report the address requested, not the error page shown.
        const [popup, request] = await Promise.all([
          page.waitForEvent("popup"), page.context().waitForEvent("request", r => r.isNavigationRequest()), loc().click(),
        ]);
        console.log(request.url()); await popup.close(); return;
      }
      case "url": console.log(page.url()); return;
      case "tab": await page.bringToFront(); break;
      case "proof": {
        if (!/^[\w-]+$/.test(a[0] ?? "")) fail("proof needs a simple name");
        fs.mkdirSync(EVIDENCE, { recursive: true });
        const f = path.join(EVIDENCE, a[0]);
        fs.writeFileSync(`${f}.aria.txt`, `url: ${page.url()}\nat: ${new Date().toISOString()}\n\n${await page.locator("body").ariaSnapshot()}\n`);
        await page.screenshot({ path: `${f}.png` });
        console.log(`${f}.png\n${f}.aria.txt`); return;
      }
    }
    console.log(`ok ${cmd} ${a.join(" ")} -> ${page.url()}`);
  } catch (e) { console.error(`FAIL ${cmd} ${a.join(" ")}: ${e.message.split("\n")[0]} (at ${page.url()})`); process.exitCode = 1; }
  finally { await browser.close(); } // CDP: disconnects only, the browser stays up
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "up") await up(args[0] === "--api");
else if (cmd === "doctor") await doctor();
else if (cmd === "down") await down();
else if (cmd === "sql") { const st = need(); try { console.log(psql(st, args.join(" "))); } catch { process.exit(1); } }
else if (cmd === "fail") {
  const st = need();
  if (args[0] === "conversation") fs.writeFileSync(path.join(DIR, "fail-conversation"), "");
  else {
    const r = await get(`${st.stub}/fail-next`, { method: "POST", body: JSON.stringify({ kind: args[0] }) });
    if (!r.ok) fail((await r.json()).error);
  }
  console.log(`ok the next matching call fails: ${args[0]}`);
}
else if (cmd === "sleep") {
  need(); if (!(Number(args[0]) > 0)) fail("sleep needs a time in ms");
  fs.writeFileSync(path.join(DIR, "asleep-until"), String(Date.now() + Number(args[0])));
  console.log(`ok the backend refuses requests for ${args[0]} ms`);
}
else if (cmd === "clock") {
  need(); const offset = Date.parse(args[0]) - Date.now();
  if (Number.isNaN(offset)) fail("clock needs a time, e.g. 2027-02-01T23:59:00Z");
  fs.writeFileSync(path.join(DIR, "clock-offset"), String(offset));
  console.log(`ok the backend's clock now reads ${args[0]}`);
}
else if (cmd === "logs") {
  need(); if (!["stubs", "backend", "frontend", "postgres", "browser"].includes(args[0])) fail("logs needs a service name");
  console.log(fs.readFileSync(path.join(DIR, `${args[0]}.log`), "utf8").split("\n").slice(-Number(args[1] ?? 40)).join("\n"));
}
else if (["goto", "click", "hover", "fill", "press", "expect", "gone", "opens", "text", "url", "tab", "proof"].includes(cmd)) await drive(cmd, args);
else { console.log(HELP); process.exit(cmd ? 1 : 0); }
