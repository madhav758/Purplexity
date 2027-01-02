import { afterAll, beforeAll, expect, test } from "bun:test";
import { $ } from "bun";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "../../.claude/skills/verify-purplexity/node_modules/playwright-core";

const skill = join(import.meta.dir, "../../.claude/skills/verify-purplexity");
const verify = join(skill, "scripts/verify.mjs");
const run = `open-conversation-test-${process.pid}`;
const env = { ...process.env, VERIFY_RUN: run };

const SEEDED = "seeded@verify.test";
const NEWCOMER = "newcomer@verify.test";
const SKY = "/conversation/aaaaaaaa-0000-4000-8000-000000000001";
const TIDES = "/conversation/bbbbbbbb-0000-4000-8000-000000000002";
const TIDES_TEXT = "BRAVO-ANSWER";
const MADE_UP = "/conversation/dddddddd-0000-4000-8000-000000000004";

const SENDS_PER_CALL = 2;

const LOADING = "Loading conversation";
const FAILED = "Something went wrong. Please try again.";
const NOT_REACHED = "We could not reach the server.";
const NOT_FOUND = "We could not find this conversation.";
const SIGNED_OUT = "We could not confirm that you are signed in.";

let browser: Browser;
let app: string;
let api: string;

beforeAll(async () => {
    await $`${verify} up`.env(env).quiet();
    const state = await Bun.file(join(realpathSync(tmpdir()), "verify-purplexity", run, "state.json")).json();
    ({ app, api } = state);
    const { chromium } = createRequire(join(skill, "/"))("playwright-core");
    // Its own browser, because Playwright cannot attach to the harness's one from Bun.
    const args = ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost"];
    browser = await chromium.launch({ args }).catch(() => chromium.launch({ args, channel: "chrome" }));
}, 90_000);

afterAll(async () => {
    await browser?.close();
    await $`${verify} down`.env(env).quiet();
}, 30_000);

const shows = (page: Page, text: string) => page.locator("main").getByText(text).first().waitFor({ timeout: 10_000 });
const count = (page: Page, text: string) => page.locator("main").getByText(text).count();
const retry = (page: Page) => page.getByRole("button", { name: "Retry" });
const boxIsDisabled = (page: Page) => page.locator("#followup-input").isDisabled();

async function device() {
    const context = await browser.newContext();
    return Object.assign(context, { [Symbol.asyncDispose]: () => context.close() });
}

async function signIn(context: BrowserContext, provider: "google" | "github" = "google") {
    const page = await context.newPage();
    await page.goto(`${app}/auth`);
    await page.click(`#btn-${provider}-signin`);
    await page.getByText(provider === "google" ? SEEDED : NEWCOMER).waitFor({ timeout: 10_000 });
    return page;
}

async function showsLoaded(page: Page) {
    await shows(page, TIDES_TEXT);
    for (const text of [LOADING, FAILED, NOT_REACHED, NOT_FOUND, SIGNED_OUT]) expect(await count(page, text)).toBe(0);
    expect(await retry(page).count()).toBe(0);
    expect(await boxIsDisabled(page)).toBe(false);
}

test("a conversation shows that it is loading, until it appears", async () => {
    await using context = await device();
    const page = await signIn(context);
    const held = Promise.withResolvers<void>();
    await page.route(api + TIDES, async (route) => {
        await held.promise;
        await route.continue();
    });

    await page.goto(app + TIDES);
    await shows(page, LOADING);
    expect(await boxIsDisabled(page)).toBe(true);

    held.resolve();
    await showsLoaded(page);
}, 60_000);

test.each([
    ["the backend answers with an error", FAILED, () => $`${verify} fail conversation`.env(env).quiet()],
    ["the connection fails", NOT_REACHED, (page: Page) => page.route(api + TIDES, (route) => route.abort(), { times: SENDS_PER_CALL })],
] as const)("when %s, a message and Retry load the conversation", async (_, message, breakLoading) => {
    await using context = await device();
    const page = await signIn(context);
    await breakLoading(page);

    await page.goto(app + TIDES);
    await shows(page, message);
    expect(await count(page, LOADING)).toBe(0);
    expect(await boxIsDisabled(page)).toBe(true);

    await retry(page).click();
    await showsLoaded(page);
}, 60_000);

test("a made-up conversation and another user's look the same, and lead to a new one", async () => {
    await using context = await device();
    const page = await signIn(context, "github");

    const seen = [];
    for (const path of [MADE_UP, TIDES]) {
        await page.goto(app + path);
        await shows(page, NOT_FOUND);
        await shows(page, "questions left today");
        expect(await boxIsDisabled(page)).toBe(true);
        seen.push(await page.locator("body").ariaSnapshot());
    }
    expect(seen[0]).toBe(seen[1]!);

    await page.getByRole("button", { name: "Start a new conversation" }).click();
    await page.locator("#search-input").waitFor({ timeout: 10_000 });
    expect(new URL(page.url()).pathname).toBe("/");
}, 60_000);

test.each([["nobody is signed in", false], ["the backend does not accept the session", true]])(
    "when %s, a message and a link lead to the sign-in page",
    async (_, hasSession) => {
        await using context = await device();
        const page = hasSession ? await signIn(context) : await context.newPage();
        if (hasSession) {
            await page.route(api + TIDES, (route) => route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" } }));
        }

        await page.goto(app + TIDES);
        await shows(page, SIGNED_OUT);
        expect(await boxIsDisabled(page)).toBe(true);

        await page.locator("main").getByRole("link", { name: "Sign in" }).click();
        await page.locator("#btn-google-signin").waitFor({ timeout: 10_000 });
        expect(new URL(page.url()).pathname).toBe("/auth");
    },
    60_000,
);

test("switching away from a conversation that failed leaves no error behind", async () => {
    await using context = await device();
    const page = await signIn(context);
    await $`${verify} fail conversation`.env(env).quiet();
    await page.goto(app + SKY);
    await shows(page, FAILED);

    await page.getByRole("button", { name: "How do tides work" }).click();
    await showsLoaded(page);
}, 60_000);

test("a new question never shows that a conversation is loading", async () => {
    await using context = await device();
    const page = await signIn(context);
    await page.evaluate((text) => {
        new MutationObserver(() => {
            if (document.body.innerText.includes(text)) document.body.dataset.sawLoading = "yes";
        }).observe(document.body, { childList: true, subtree: true });
    }, LOADING);

    await page.fill("#search-input", "why do cats purr");
    await page.press("#search-input", "Enter");
    await shows(page, "why do cats purr");
    await page.locator("#followup-0-0").waitFor({ timeout: 20_000 });

    expect(await page.evaluate(() => document.body.dataset.sawLoading)).toBeUndefined();
    expect(await boxIsDisabled(page)).toBe(false);
}, 60_000);
