// Drives the real app in a browser. The verify-purplexity harness runs it with a throwaway Postgres and a local
// stand-in for Supabase Auth.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { $ } from "bun";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "../../.claude/skills/verify-purplexity/node_modules/playwright-core";

const skill = join(import.meta.dir, "../../.claude/skills/verify-purplexity");
const verify = join(skill, "scripts/verify.mjs");
const run = `sign-out-test-${process.pid}`;
const env = { ...process.env, VERIFY_RUN: run, STUB_CHUNK_MS: "200" };

const SEEDED = "seeded@verify.test";
const NEWCOMER = "newcomer@verify.test";
const CHAT = "/conversation/bbbbbbbb-0000-4000-8000-000000000002";
const CHAT_TEXT = "BRAVO-ANSWER";

let browser: Browser;
let app: string;
let stub: string;

beforeAll(async () => {
    await $`${verify} up`.env(env).quiet();
    const state = await Bun.file(join(realpathSync(tmpdir()), "verify-purplexity", run, "state.json")).json();
    ({ app, stub } = state);
    const { chromium } = createRequire(join(skill, "/"))("playwright-core");
    // Its own browser, because Playwright cannot attach to the harness's one from Bun. It cannot reach other hosts either.
    const args = ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost"];
    browser = await chromium.launch({ args }).catch(() => chromium.launch({ args, channel: "chrome" }));
}, 90_000);

afterAll(async () => {
    await browser?.close();
    await $`${verify} down`.env(env).quiet();
}, 30_000);

const shows = (page: Page, text: string) => page.getByText(text).first().waitFor({ timeout: 10_000 });
const showsSignIn = (page: Page) => page.locator("#btn-google-signin").waitFor({ timeout: 10_000 });

// Each context is its own browser profile, like another device.
async function device() {
    const context = await browser.newContext();
    return Object.assign(context, { [Symbol.asyncDispose]: () => context.close() });
}

async function signIn(context: BrowserContext, provider: "google" | "github" = "google") {
    const page = await context.newPage();
    await page.goto(`${app}/auth`);
    await page.click(`#btn-${provider}-signin`);
    await shows(page, provider === "google" ? SEEDED : NEWCOMER);
    return page;
}

async function openChat(context: BrowserContext) {
    const page = await context.newPage();
    await page.goto(app + CHAT);
    await shows(page, CHAT_TEXT);
    await shows(page, SEEDED);
    return page;
}

const failNext = (kind: string) => fetch(`${stub}/fail-next`, { method: "POST", body: JSON.stringify({ kind }) });

test.each([["succeeds", null], ["fails", "logout"], ["is never answered", "silent-logout"]])(
    "signing out clears every tab when the request to Supabase %s",
    async (_, failure) => {
        await using context = await device();
        const home = await signIn(context);
        const chat = await openChat(context);
        if (failure) await failNext(failure);

        await home.click("#btn-logout");
        await Promise.all([showsSignIn(home), showsSignIn(chat)]);

        for (const page of [home, chat]) {
            await page.goto(app);
            await page.reload();
            await shows(page, "Guest");
            expect(await page.getByText(SEEDED).count()).toBe(0);
        }
    },
    60_000,
);

test("signing out keeps other devices signed in", async () => {
    await using here = await device();
    await using elsewhere = await device();
    const page = await signIn(here);
    const other = await signIn(elsewhere);

    await page.click("#btn-logout");
    await showsSignIn(page);

    await other.goto(app + CHAT);
    await shows(other, CHAT_TEXT);
    await shows(other, SEEDED);
}, 60_000);

test("going back after signing out does not bring the conversation back", async () => {
    await using context = await device();
    const page = await signIn(context);
    await page.getByRole("button", { name: "How do tides work" }).click();
    await shows(page, CHAT_TEXT);

    await page.click("#btn-logout");
    await showsSignIn(page);
    await page.goBack();

    await shows(page, "Guest");
    expect(await page.getByText(CHAT_TEXT).count()).toBe(0);
}, 60_000);

test("when another user signs in, no tab still shows the previous one", async () => {
    await using context = await device();
    await signIn(context);
    const chat = await openChat(context);

    await signIn(context, "github"); // without signing out first

    await chat.getByText(CHAT_TEXT).waitFor({ state: "detached", timeout: 10_000 });
    await shows(chat, NEWCOMER);
    expect(await chat.getByText(SEEDED).count()).toBe(0);
}, 60_000);

test("an answer that is running when the user signs out is still saved", async () => {
    await using context = await device();
    const page = await signIn(context);
    await page.fill("#search-input", "why do cats purr");
    await page.press("#search-input", "Enter");
    await page.locator("main").getByText("STUB-ANSWER").waitFor();

    await page.click("#btn-logout");
    await showsSignIn(page);

    const saved = async () => (await $`${verify} sql ${`select status from "Message" where role = 'Assistant' and content like '%why do cats purr%end of answer%'`}`.env(env).text());
    expect(await saved()).toContain("(0 rows)");
    for (let i = 0; i < 40 && !(await saved()).includes("Completed"); i++) await Bun.sleep(250);
    expect(await saved()).toContain("Completed");
}, 60_000);
