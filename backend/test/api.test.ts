// Tests the backend through its HTTP API. The verify-purplexity harness runs the real app with a
// throwaway Postgres and local stand-ins for OpenRouter, Tavily and Supabase Auth.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { $ } from "bun";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONVERSATIONS, FAIL_MARKER } from "../../.claude/skills/verify-purplexity/scripts/fixtures.mjs";

const verify = join(import.meta.dir, "../../.claude/skills/verify-purplexity/scripts/verify.mjs");
const run = `api-test-${process.pid}`;
const env = { ...process.env, VERIFY_RUN: run, STUB_CHUNK_MS: "1" };
let api: string;
let stub: string;
const SKY = CONVERSATIONS[0]!.id; // seeded, owned by the Google user

beforeAll(async () => {
    await $`${verify} up --api`.env(env).quiet();
    ({ api, stub } = await Bun.file(join(tmpdir(), "verify-purplexity", run, "state.json")).json());
    // Slow saves down, so that an answer reported as done before it is saved is always caught.
    await $`${verify} sql ${`CREATE FUNCTION slow_save() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(0.2); RETURN NULL; END';
        CREATE TRIGGER slow_save BEFORE INSERT ON "Message" FOR EACH STATEMENT EXECUTE FUNCTION slow_save();`}`.env(env).quiet();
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

type Message = { role: string; content: string; followUps?: string[] };

async function messagesIn(conversationId: string, token: string) {
    const response = await fetch(`${api}/conversation/${conversationId}`, { headers: { Authorization: token } });
    if (!response.ok) return [];
    return ((await response.json()) as { conversation: { messages: Message[] } }).conversation.messages;
}

type Event = { type: string; text?: string; sources?: object[]; questions?: string[]; message?: string };

// Collects a response's events. The moment "done" arrives, it reads the conversation back once.
async function ask(path: string, token: string, body: { query: string; conversationId: string }) {
    const response = await post(path, token, body);
    expect(response.status).toBe(200);
    const events: Event[] = [];
    let savedAtDone: Message[] = [];
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body!) {
        buffer += decoder.decode(chunk, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop()!;
        for (const part of parts) {
            const event = JSON.parse(part.replace(/^data: /, "")) as Event;
            events.push(event);
            if (event.type === "done") savedAtDone = await messagesIn(body.conversationId, token);
        }
    }
    const texts = events.filter((e) => e.type === "text").map((e) => e.text!);
    return { events, savedAtDone, texts, rest: events.slice(texts.length) };
}

async function modelRequests() {
    const response = await fetch(`${stub}/model-requests`);
    return (await response.json()) as { model: string; provider: object; max_tokens: number }[];
}

// What the stand-in model answers, without its tags.
const answerTo = (query: string, turns: number) =>
    `STUB-ANSWER to "${query}" with **bold text**.\n- history turns: ${turns}\n- end of answer`;
const followUpsTo = (query: string) => [`Tell me more about ${query}`, `Who disagrees about ${query}`];
const afterText = (query: string) => [
    { type: "sources", sources: [{ url: "https://www.example.com/one" }, { url: "https://docs.example.org/two" }] },
    { type: "followUps", questions: followUpsTo(query) },
    { type: "done" },
];

test("a first question streams clean text, then sources and follow-ups, and is saved before done", async () => {
    const token = await signIn("google");
    const query = "is a < b";

    const { texts, rest, savedAtDone } = await ask("/purplexity_ask", token, { query, conversationId: crypto.randomUUID() });

    expect(texts.length).toBeGreaterThan(3); // arrives in pieces, not all at once
    expect(texts.join("")).toBe(answerTo(query, 1));
    expect(rest).toEqual(afterText(query));
    expect(savedAtDone).toMatchObject([
        { role: "User", content: query },
        { role: "Assistant", content: answerTo(query, 1), followUps: followUpsTo(query) },
    ]);
});

test("a follow-up uses the earlier messages, sends the same events and is saved before done", async () => {
    const token = await signIn("google");
    const query = "and at sunset";

    const { texts, rest, savedAtDone } = await ask("/purplexity_ask/follow_up", token, { query, conversationId: SKY });

    expect(texts.length).toBeGreaterThan(3);
    expect(texts.join("")).toBe(answerTo(query, 3)); // two seeded messages plus this question
    expect(rest).toEqual(afterText(query));
    expect(savedAtDone.map((m) => m.role)).toEqual(["User", "Assistant", "User", "Assistant"]);
    expect(savedAtDone.slice(2)).toMatchObject([
        { content: query },
        { content: answerTo(query, 3), followUps: followUpsTo(query) },
    ]);
});

test("a conversation saved in the old format is returned without tags", async () => {
    const messages = await messagesIn(SKY, await signIn("google"));

    expect(messages.slice(0, 2)).toMatchObject([
        { role: "User", content: "Why is the sky blue?" },
        { role: "Assistant", content: "ALPHA-ANSWER: Rayleigh scattering.", followUps: ["Why are sunsets red?"] },
    ]);
});

test("the same question sent twice at once finishes both times and is saved once", async () => {
    const token = await signIn("google");
    const body = { query: "why do we yawn", conversationId: crypto.randomUUID() };

    const answers = await Promise.all([ask("/purplexity_ask", token, body), ask("/purplexity_ask", token, body)]);

    for (const { rest } of answers) expect(rest).toEqual(afterText(body.query));
    expect((await messagesIn(body.conversationId, token)).map((m) => m.role)).toEqual(["User", "Assistant"]);
});

test("a question is never reported as saved when its id belongs to another conversation", async () => {
    const owner = await signIn("google");
    const before = await messagesIn(SKY, owner);

    // Another user, even with the same question, and the owner with a different question.
    const intruder = await ask("/purplexity_ask", await signIn("github"), { query: "Why is the sky blue?", conversationId: SKY });
    const reused = await ask("/purplexity_ask", owner, { query: "something else", conversationId: SKY });

    for (const { events } of [intruder, reused]) {
        expect(events.at(-1)!.type).toBe("error");
        expect(events.map((e) => e.type)).not.toContain("done");
    }
    expect(await messagesIn(SKY, owner)).toEqual(before);
});

test("a model failure sends one plain error, never done, and saves nothing", async () => {
    const token = await signIn("google");
    const before = await messagesIn(SKY, token);
    const conversationId = crypto.randomUUID();
    const query = `please ${FAIL_MARKER}`;

    const first = await ask("/purplexity_ask", token, { query, conversationId });
    const followUp = await ask("/purplexity_ask/follow_up", token, { query, conversationId: SKY });

    for (const { events } of [first, followUp]) {
        expect(events).toEqual([{ type: "error", message: expect.any(String) }]);
        expect(events[0]!.message).not.toMatch(/stub|credits|402|openrouter/i);
    }
    expect(await messagesIn(conversationId, token)).toEqual([]);
    expect(await messagesIn(SKY, token)).toEqual(before);
});

test("a question or conversation id that is not a string is refused", async () => {
    const token = await signIn("google");
    for (const path of ["/purplexity_ask", "/purplexity_ask/follow_up"]) {
        expect((await post(path, token, { query: { a: 1 }, conversationId: SKY })).status).toBe(400);
        expect((await post(path, token, { query: "hello" })).status).toBe(400);
    }
});

test("a user cannot add a follow-up to another user's conversation", async () => {
    const owner = await signIn("google");
    const before = await messagesIn(SKY, owner);
    const callsBefore = (await modelRequests()).length;

    const response = await post("/purplexity_ask/follow_up", await signIn("github"), { query: "intruder", conversationId: SKY });

    expect(response.status).toBe(404);
    await Bun.sleep(300);
    expect(await messagesIn(SKY, owner)).toEqual(before);
    expect((await modelRequests()).length).toBe(callsBefore);
});

test("every model request goes to Claude Sonnet 5.6, with a length cap, only on hosts that do not train on or keep prompts", async () => {
    const token = await signIn("google");
    const before = (await modelRequests()).length;
    await (await post("/purplexity_ask", token, { query: "how tall is Everest", conversationId: crypto.randomUUID() })).text();
    await (await post("/purplexity_ask/follow_up", token, { query: "and K2", conversationId: CONVERSATIONS[1]!.id })).text();

    const requests = (await modelRequests()).slice(before);
    expect(requests.length).toBe(3); // one answer, then a search rewrite and an answer for the follow-up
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
