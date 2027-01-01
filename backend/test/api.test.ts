// Tests the backend through its HTTP API. The verify-purplexity harness runs the real app with a
// throwaway Postgres and local stand-ins for OpenRouter, Tavily and Supabase Auth.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { $ } from "bun";
import { tmpdir } from "node:os";
import { join } from "node:path";

const verify = join(import.meta.dir, "../../.claude/skills/verify-purplexity/scripts/verify.mjs");
const run = `api-test-${process.pid}`;
const env = { ...process.env, VERIFY_RUN: run, STUB_CHUNK_MS: "1" };
let api: string;
let stub: string;

beforeAll(async () => {
    await $`${verify} up --api`.env(env).quiet();
    ({ api, stub } = await Bun.file(join(tmpdir(), "verify-purplexity", run, "state.json")).json());
}, 60_000);

afterAll(async () => {
    await $`${verify} down`.env(env).quiet();
}, 30_000);

async function signIn(provider: "google" | "github"): Promise<string> {
    const redirect = await fetch(`${stub}/auth/v1/authorize?provider=${provider}&redirect_to=http://localhost/`, { redirect: "manual" });
    const code = new URL(redirect.headers.get("location")!).searchParams.get("code");
    const session = await fetch(`${stub}/auth/v1/token?grant_type=pkce`, { method: "POST", body: JSON.stringify({ auth_code: code }) });
    return ((await session.json()) as { access_token: string }).access_token;
}

function post(path: string, token: string, body: object) {
    return fetch(api + path, {
        method: "POST",
        headers: { Authorization: token, "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

test("a signed-in user gets an answer with sources and suggested follow-ups", async () => {
    const token = await signIn("google");

    const response = await post("/purplexity_ask", token, { query: "why do cats purr", conversationId: crypto.randomUUID() });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('STUB-ANSWER to "why do cats purr"');
    expect(body).toContain("<question>Tell me more about why do cats purr</question>");
    expect(body).toContain('[{"url":"https://www.example.com/one"},{"url":"https://docs.example.org/two"}]');
});

const SKY = "aaaaaaaa-0000-4000-8000-000000000001"; // seeded, owned by the Google user

async function messagesIn(conversationId: string, token: string) {
    const response = await fetch(`${api}/conversation/${conversationId}`, { headers: { Authorization: token } });
    const { conversation } = (await response.json()) as { conversation: { messages: { role: string; content: string }[] } };
    return conversation.messages;
}

test("a follow-up is answered using the earlier messages and is saved", async () => {
    const token = await signIn("google");

    const response = await post("/purplexity_ask/follow_up", token, { query: "and at sunset", conversationId: SKY });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('STUB-ANSWER to "and at sunset"');
    expect(body).toContain("history turns: 3"); // two seeded messages plus this question

    // The answer is saved just after the response ends.
    await Bun.sleep(300);
    const messages = await messagesIn(SKY, token);
    expect(messages.map((m) => m.role)).toEqual(["User", "Assistant", "User", "Assistant"]);
    expect(messages[2]!.content).toBe("and at sunset");
});

test("a user cannot add a follow-up to another user's conversation", async () => {
    const owner = await signIn("google");
    const before = await messagesIn(SKY, owner);

    const response = await post("/purplexity_ask/follow_up", await signIn("github"), { query: "intruder", conversationId: SKY });

    expect(response.status).toBe(404);
    await Bun.sleep(300);
    expect(await messagesIn(SKY, owner)).toEqual(before);
});

test("every model request goes to Claude Sonnet 5.6, with a length cap, only on hosts that do not train on or keep prompts", async () => {
    const requests = (await (await fetch(`${stub}/model-requests`)).json()) as { model: string; provider: object; max_tokens: number }[];

    expect(requests.length).toBeGreaterThanOrEqual(3); // one answer, plus a rewrite and an answer for the follow-up
    for (const request of requests) {
        expect(request.model).toBe("anthropic/claude-sonnet-5.6");
        expect(request.provider).toEqual({ data_collection: "deny", zdr: true });
        expect(request.max_tokens).toBe(8000);
    }
});

test("the backend refuses to start without an OpenRouter key", async () => {
    const backend = Bun.spawn(["bun", "--env-file=/dev/null", "index.ts"], {
        cwd: join(import.meta.dir, ".."),
        env: {
            PATH: process.env.PATH, DOTENV_CONFIG_PATH: "/dev/null", SUPABASE_URL: stub, SUPABASE_URL_SECRET: "stub",
            TAVILY_API_KEY: "tvly-stub", DATABASE_URL: "postgresql://nobody@127.0.0.1:1/none", OPENROUTER_API_KEY: "",
        },
        stderr: "pipe",
        timeout: 10_000, // stops it if it wrongly starts
    });

    expect(await backend.exited).not.toBe(0);
    expect(await new Response(backend.stderr).text()).toContain("OPENROUTER_API_KEY is not set");
});
