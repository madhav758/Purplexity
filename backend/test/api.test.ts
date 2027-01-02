// Tests the backend through its HTTP API. The verify-purplexity harness runs the real app with a
// throwaway Postgres and local stand-ins for OpenRouter, Tavily and Supabase Auth.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { $ } from "bun";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONVERSATIONS } from "../../.claude/skills/verify-purplexity/scripts/fixtures.mjs";

const verify = join(import.meta.dir, "../../.claude/skills/verify-purplexity/scripts/verify.mjs");
const run = `api-test-${process.pid}`;
// How long the backend waits for a silent search or model.
const STALL_MS = 1000;
const env = { ...process.env, VERIFY_RUN: run, STUB_CHUNK_MS: "1", ANSWER_STALL_MS: String(STALL_MS) };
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

const setClock = (time: string) => $`${verify} clock ${time}`.env(env).quiet();

// Every test gets a day of its own, so questions from other tests never use up its limit.
// These days come after every date that a test sets itself.
const firstDay = Date.parse("2028-01-01T12:00:00Z");
let testsRun = 0;
beforeEach(async () => {
    await setClock(new Date(firstDay + testsRun++ * 24 * 60 * 60 * 1000).toISOString());
});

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

type Source = { number: number; url: string; title: string };
type Message = { role: string; content: string; questionId: string | null; status: string; followUps?: string[]; error?: string; sources: Source[] };

async function messagesIn(conversationId: string, token: string) {
    const response = await fetch(`${api}/conversation/${conversationId}`, { headers: { Authorization: token } });
    if (!response.ok) return [];
    return ((await response.json()) as { conversation: { messages: Message[] } }).conversation.messages;
}

type Event = { type: string; text?: string; sources?: Source[]; questions?: string[]; message?: string };

async function ask(path: string, token: string, body: { query: string; conversationId: string; questionId?: string }, onEvent?: (event: Event) => unknown) {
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
            await onEvent?.(event);
            if (event.type === "done" || event.type === "stopped") savedAtDone = await messagesIn(body.conversationId, token);
        }
    }
    const texts = events.filter((e) => e.type === "text").map((e) => e.text!);
    return { events, savedAtDone, texts, rest: events.filter((e) => e.type !== "text") };
}

async function modelRequests() {
    const response = await fetch(`${stub}/model-requests`);
    return (await response.json()) as { model: string; provider: object; max_tokens: number; messages: object[] }[];
}

async function failNext(kind: string) {
    expect((await fetch(`${stub}/fail-next`, { method: "POST", body: JSON.stringify({ kind }) })).status).toBe(200);
}

async function questionsLeft(token: string) {
    const response = await fetch(`${api}/questions_left`, { headers: { Authorization: token } });
    expect(response.status).toBe(200);
    return (await response.json()) as { left: number; limit: number; resetsAt: string };
}

const newQuestion = (query: string, conversationId: string = crypto.randomUUID()) =>
    ({ query, conversationId, questionId: crypto.randomUUID() });

const answerTo = (query: string, turns: number) =>
    `STUB-ANSWER to "${query}" with **bold text** [1].\n- history turns: ${turns}\n- code like \`list[7]\` is no citation [2]\n- end of answer`;
// The stub's search also returns an address that is not a web page, between these two.
const SOURCES = [
    { number: 1, url: "https://www.example.com/one", title: "Title of https://www.example.com/one" },
    { number: 2, url: "https://docs.example.org/two", title: "Title of https://docs.example.org/two" },
];
const followUpsTo = (query: string) => [`Tell me more about ${query}`, `Who disagrees about ${query}`];
const aroundText = (query: string) => [
    { type: "sources", sources: SOURCES },
    { type: "followUps", questions: followUpsTo(query) },
    { type: "done" },
];

test("a first question streams its sources, clean text and follow-ups, and is saved before done", async () => {
    const token = await signIn("google");
    const query = "is a < b";

    const { events, texts, rest, savedAtDone } = await ask("/purplexity_ask", token, { query, conversationId: crypto.randomUUID() });

    expect(events[0]!.type).toBe("sources"); // so that citations work while the text arrives

    expect(texts.length).toBeGreaterThan(3);
    expect(texts.join("")).toBe(answerTo(query, 1));
    expect(rest).toEqual(aroundText(query));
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
    expect(rest).toEqual(aroundText(query));
    expect(savedAtDone.map((m) => m.role)).toEqual(["User", "Assistant", "User", "Assistant"]);
    expect(savedAtDone.slice(2)).toMatchObject([
        { content: query },
        { content: answerTo(query, 3), followUps: followUpsTo(query) },
    ]);
});

test("a conversation saved in the old format is returned without tags, as completed", async () => {
    const messages = await messagesIn(SKY, await signIn("google"));

    expect(messages.slice(0, 2)).toMatchObject([
        { role: "User", content: "Why is the sky blue?", status: "Completed", questionId: null },
        { role: "Assistant", content: "ALPHA-ANSWER: Rayleigh scattering.", status: "Completed", questionId: null, followUps: ["Why are sunsets red?"], sources: [] },
    ]);
});

async function historyOf(token: string) {
    const response = await fetch(`${api}/conversations`, { headers: { Authorization: token } });
    expect(response.status).toBe(200);
    return ((await response.json()) as { conversations: { id: string; title: string; slug: string }[] }).conversations;
}

// Conversations of the Google user, each with messages from the given dates. Returns their ids, in the given order.
async function seedHistory(...conversations: { id: string; dates: string[] }[]) {
    const owner = `(SELECT "userId" FROM "Conversation" WHERE id = '${SKY}')`;
    await $`${verify} sql ${conversations.map(({ id, dates }) => `
        INSERT INTO "Conversation" (id, title, slug, "userId") VALUES ('${id}', 'Title ${id}', 'slug-${id}', ${owner});
        ${dates.map((date) => `INSERT INTO "Message" (content, role, "conversationId", "createdAt") VALUES ('text', 'User', '${id}', '${date}');`).join("\n")}`).join("\n")}`.env(env).quiet();
    return conversations.map(({ id }) => id);
}

test("history lists the latest activity first, and conversations without messages last", async () => {
    const token = await signIn("google");
    const expected = await seedHistory(
        { id: "history-c", dates: ["2025-01-01 10:00", "2025-06-01 10:00"] }, // started first, active last
        { id: "history-a", dates: ["2025-05-01 10:00"] },
        { id: "history-d", dates: ["2025-04-01 10:00"] }, // the same date as the next one
        { id: "history-e", dates: ["2025-04-01 10:00"] },
        { id: "history-b", dates: [] },
    );

    const history = (await historyOf(token)).filter(({ id }) => id.startsWith("history-"));

    expect(history.map(({ id }) => id)).toEqual(expected);
    expect(history[0]).toEqual({ id: "history-c", title: "Title history-c", slug: "slug-history-c" });
    expect((await historyOf(token)).at(-1)!.id).toBe("history-b");
});

test("a follow-up moves an old conversation to the top of its owner's history only", async () => {
    const [token, other] = [await signIn("google"), await signIn("github")];
    const [old] = await seedHistory({ id: "old-conversation", dates: ["2024-01-01 10:00"] });
    const othersBefore = await historyOf(other);
    expect((await historyOf(token))[0]!.id).not.toBe(old!);

    await messagesIn(old!, token); // opening it does not move it
    expect((await historyOf(token))[0]!.id).not.toBe(old!);

    await ask("/purplexity_ask", token, newQuestion("what about now", old));

    expect((await historyOf(token))[0]!.id).toBe(old!);
    expect(await historyOf(other)).toEqual(othersBefore);
});

test("the same question sent twice at once counts once and gives both callers one answer", async () => {
    const token = await signIn("google");
    const body = newQuestion("why do we yawn");
    const callsBefore = (await modelRequests()).length;

    const answers = await Promise.all([ask("/purplexity_ask", token, body), ask("/purplexity_ask", token, body)]);

    for (const { texts, rest } of answers) {
        expect(texts.join("")).toBe(answerTo(body.query, 1));
        expect(rest.at(-1)).toEqual({ type: "done" });
    }
    expect((await modelRequests()).length).toBe(callsBefore + 1);
    expect((await messagesIn(body.conversationId, token)).map((m) => m.role)).toEqual(["User", "Assistant"]);
    expect((await questionsLeft(token)).left).toBe(4);
    await ask("/purplexity_ask", token, body);
    expect((await questionsLeft(token)).left).toBe(4);
});

test("the same failing question sent twice at once ends for both callers and does not count", async () => {
    const token = await signIn("google");
    const body = newQuestion("why stall twice");
    const callsBefore = (await modelRequests()).length;

    await failNext("stall");
    const answers = await Promise.all([ask("/purplexity_ask", token, body), ask("/purplexity_ask", token, body)]);

    for (const { rest } of answers) expect(rest.at(-1)).toEqual({ type: "error", message: expect.any(String) });
    expect((await modelRequests()).length).toBe(callsBefore + 1);
    expect((await questionsLeft(token)).left).toBe(5);
});

for (const { kind, partial } of [
    { kind: "search", partial: false },
    { kind: "model", partial: false },
    { kind: "midway", partial: true },
    { kind: "stall", partial: true },
]) {
    test(`a first question that fails (${kind}) is saved with a plain message, and a retry replaces it`, async () => {
        const token = await signIn("google");
        const conversationId = crypto.randomUUID();
        const body = { query: `why ${kind}`, conversationId, questionId: conversationId };
        const partialText = partial ? `STUB-PARTIAL to "${body.query}", cut off here [1]` : "";

        await failNext(kind);
        const failed = await ask("/purplexity_ask", token, body);

        expect(failed.texts.join("")).toBe(partialText);
        const sources = kind === "search" ? [] : SOURCES;
        expect(failed.rest).toEqual([
            ...(sources.length ? [{ type: "sources", sources }] : []),
            { type: "error", message: expect.any(String) },
        ]);
        const { message } = failed.rest.at(-1)!;
        expect(message).not.toMatch(/stub|credits|40\d|50\d|openrouter|tavily|abort|timed? ?out/i);
        const question = { role: "User", content: body.query, questionId: conversationId };
        const saved = await messagesIn(conversationId, token);
        expect(saved).toMatchObject([
            question,
            { role: "Assistant", content: partialText, questionId: conversationId, status: "Failed", error: message, sources },
        ]);

        const requestsBefore = (await modelRequests()).length;
        const retried = await ask("/purplexity_ask", token, body);

        expect(retried.rest).toEqual(aroundText(body.query));
        expect(retried.texts.join("")).toBe(answerTo(body.query, 1));
        expect(JSON.stringify((await modelRequests()).slice(requestsBefore))).not.toContain("STUB-PARTIAL");
        expect(retried.savedAtDone).toMatchObject([
            question,
            { role: "Assistant", content: answerTo(body.query, 1), status: "Completed", sources: SOURCES },
        ]);
        expect(retried.savedAtDone[1]).not.toHaveProperty("error");
    });
}

test("a failed follow-up stays out of later questions, and its retry keeps its place", async () => {
    const token = await signIn("google");
    const conversationId = crypto.randomUUID();
    const turn = (query: string) => ({ query, conversationId, questionId: crypto.randomUUID() });
    const [first, broken, later] = [turn("first question"), turn("broken question"), turn("later question")];
    await ask("/purplexity_ask", token, first);

    await failNext("midway");
    expect((await ask("/purplexity_ask", token, broken)).rest.at(-1)!.type).toBe("error");
    let before = (await modelRequests()).length;
    expect((await ask("/purplexity_ask", token, later)).texts.join("")).toBe(answerTo(later.query, 3));
    const laterRequests = JSON.stringify((await modelRequests()).slice(before));
    expect(laterRequests).toContain(first.query);
    expect(laterRequests).not.toMatch(/broken question|STUB-PARTIAL/);

    before = (await modelRequests()).length;
    const { savedAtDone } = await ask("/purplexity_ask", token, broken);

    expect(JSON.stringify((await modelRequests()).slice(before))).not.toMatch(/later question|STUB-PARTIAL/);
    expect(savedAtDone.filter((m) => m.role === "User").map((m) => m.content)).toEqual([first.query, broken.query, later.query]);
    expect(savedAtDone.filter((m) => m.role === "Assistant")).toMatchObject([
        { content: answerTo(first.query, 1), status: "Completed" },
        { content: answerTo(broken.query, 3), status: "Completed" },
        { content: answerTo(later.query, 3), status: "Completed" },
    ]);
});

test("a follow-up whose search rewrite fails is saved as failed", async () => {
    const token = await signIn("google");
    const conversationId = CONVERSATIONS[1]!.id;

    await failNext("model");
    const { events } = await ask("/purplexity_ask/follow_up", token, { query: "rewrite fails", conversationId });

    expect(events.map((e) => e.type)).toEqual(["error"]);
    expect((await messagesIn(conversationId, token)).slice(-2)).toMatchObject([
        { role: "User", content: "rewrite fails" },
        { role: "Assistant", content: "", status: "Failed" },
    ]);
});

test("old questions that never got an answer are not sent to the model", async () => {
    const token = await signIn("google");
    const conversationId = crypto.randomUUID();
    await $`${verify} sql ${`INSERT INTO "Conversation"(id,title,slug,"userId") SELECT '${conversationId}','old','old',"userId" FROM "Conversation" WHERE id='${SKY}';
        INSERT INTO "Message"(content,role,"conversationId") VALUES
        ('never answered','User','${conversationId}'), ('answered with nothing','User','${conversationId}'), ('','Assistant','${conversationId}'),
        ('answered','User','${conversationId}'), ('old answer','Assistant','${conversationId}');`}`.env(env).quiet();

    const { texts } = await ask("/purplexity_ask", token, { query: "and now", conversationId });

    expect(texts.join("")).toBe(answerTo("and now", 3));
});

test("sources are numbered for the model, saved with the answer, and citations that match none are removed", async () => {
    const token = await signIn("google");
    const first = newQuestion("why do leaves fall");
    let before = (await modelRequests()).length;

    await ask("/purplexity_ask", token, first);

    const [request] = (await modelRequests()).slice(before);
    const results = JSON.stringify(request!.messages).replaceAll("\\", "").match(/\[\{"number".*?\}\]/)![0];
    expect(JSON.parse(results)).toMatchObject(SOURCES);
    expect(results).not.toContain("javascript:");
    // Saved without "[7]", and with the one in code untouched.
    const saved = (await $`${verify} sql ${`SELECT content FROM "Message" WHERE "questionId"='${first.questionId}' AND role='Assistant'`}`.env(env).text()).replaceAll("+", "");
    expect(saved.match(/\[[\d, ]+\]/g)).toEqual(["[1]", "[7]", "[2]"]);
    expect((await messagesIn(first.conversationId, token))[1]).toMatchObject({ content: answerTo(first.query, 1), sources: SOURCES });

    // The numbers belong to that answer's sources, so a follow-up's model calls must not see them.
    before = (await modelRequests()).length;
    await ask("/purplexity_ask", token, newQuestion("and in spring", first.conversationId));
    const earlierAnswers = JSON.stringify((await modelRequests()).slice(before)).match(/STUB-ANSWER.*?end of answer.{5}/g)!;
    expect(earlierAnswers.length).toBe(2);
    for (const earlier of earlierAnswers) expect(earlier).not.toMatch(/ \[\d/);
});

test("brackets in the user's own question reach a follow-up unchanged, and streamed text matches saved text", async () => {
    const token = await signIn("google");
    // The stub repeats the question, in pieces that end just after "< " and just after the last "[9]".
    const first = newQuestion("sort two < [9][9][9][9] of [3, 1] from list[0] and ``arr[9]``");

    const { texts, savedAtDone } = await ask("/purplexity_ask", token, first);

    expect(texts.join("")).toBe(savedAtDone[1]!.content);
    expect(texts.join("")).toContain('"sort two < of [1] from list[0] and ``arr[9]``"');
    const before = (await modelRequests()).length;
    await ask("/purplexity_ask", token, newQuestion("now backwards", first.conversationId));
    const requests = (await modelRequests()).slice(before);
    expect(requests.length).toBe(2);
    for (const request of requests) expect(JSON.stringify(request)).toContain(first.query);
});

test("resending an answered question replays the saved answer without a model call", async () => {
    const token = await signIn("google");
    const conversationId = crypto.randomUUID();
    const body = { query: "why is snow white", conversationId, questionId: conversationId };
    const { savedAtDone } = await ask("/purplexity_ask", token, body);
    const callsBefore = (await modelRequests()).length;

    const { events } = await ask("/purplexity_ask", token, body);

    expect(events).toEqual([
        { type: "sources", sources: SOURCES },
        { type: "text", text: answerTo(body.query, 1) },
        { type: "followUps", questions: followUpsTo(body.query) },
        { type: "done" },
    ]);
    expect((await modelRequests()).length).toBe(callsBefore);
    expect(await messagesIn(conversationId, token)).toEqual(savedAtDone);
});

test("first questions and follow-ups count towards 5 a day, and a sixth is refused before any model call", async () => {
    const token = await signIn("google");
    await setClock("2027-03-01T22:00:00Z");
    const resetsAt = "2027-03-02T00:00:00.000Z";
    expect(await questionsLeft(token)).toEqual({ left: 5, limit: 5, resetsAt });

    const first = newQuestion("first");
    await ask("/purplexity_ask", token, first);
    expect((await questionsLeft(token)).left).toBe(4);
    await ask("/purplexity_ask", token, newQuestion("follow-up", first.conversationId));
    expect((await questionsLeft(token)).left).toBe(3);
    await ask("/purplexity_ask/follow_up", token, { query: "from an old tab", conversationId: first.conversationId });
    await ask("/purplexity_ask", token, newQuestion("fourth"));
    await ask("/purplexity_ask", token, newQuestion("fifth"));
    const callsBefore = (await modelRequests()).length;
    const saved = await messagesIn(first.conversationId, token);

    const refused = await post("/purplexity_ask", token, newQuestion("sixth", first.conversationId));

    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ left: 0, limit: 5, resetsAt });
    expect(await questionsLeft(token)).toEqual({ left: 0, limit: 5, resetsAt });
    expect((await modelRequests()).length).toBe(callsBefore);
    expect(await messagesIn(first.conversationId, token)).toEqual(saved); // still readable, and unchanged
    expect((await questionsLeft(await signIn("github"))).left).toBe(5);
});

test("questions sent at once cannot go over the limit", async () => {
    const token = await signIn("google");
    const callsBefore = (await modelRequests()).length;

    const responses = await Promise.all(Array.from({ length: 9 }, (_, i) => post("/purplexity_ask", token, newQuestion(`at once ${i}`))));
    await Promise.all(responses.map((response) => response.text()));

    expect(responses.map((response) => response.status).sort()).toEqual([200, 200, 200, 200, 200, 429, 429, 429, 429]);
    expect((await modelRequests()).length).toBe(callsBefore + 5);
    expect((await questionsLeft(token)).left).toBe(0);
});

test("a failed answer does not count, and its retry counts once", async () => {
    const token = await signIn("google");
    for (let i = 0; i < 4; i++) await ask("/purplexity_ask", token, newQuestion(`filler ${i}`));
    const last = newQuestion("the last one");

    for (const kind of ["search", "midway"]) {
        await failNext(kind);
        expect((await ask("/purplexity_ask", token, last)).rest.at(-1)!.type).toBe("error");
        expect((await questionsLeft(token)).left).toBe(1);
    }
    expect((await ask("/purplexity_ask", token, last)).rest).toEqual(aroundText(last.query));
    expect((await questionsLeft(token)).left).toBe(0);

    // An answer that was already counted can still be fetched again.
    expect((await ask("/purplexity_ask", token, last)).texts.join("")).toBe(answerTo(last.query, 1));
});

test("the count resets at midnight UTC", async () => {
    const token = await signIn("google");
    await setClock("2027-04-01T23:50:00Z");
    for (let i = 0; i < 5; i++) await ask("/purplexity_ask", token, newQuestion(`before midnight ${i}`));
    expect((await post("/purplexity_ask", token, newQuestion("too early"))).status).toBe(429);

    await setClock("2027-04-02T00:00:00Z");

    expect(await questionsLeft(token)).toEqual({ left: 5, limit: 5, resetsAt: "2027-04-03T00:00:00.000Z" });
    await ask("/purplexity_ask", token, newQuestion("after midnight"));
    expect((await questionsLeft(token)).left).toBe(4);
});

test("a question cut off by a crash stops counting and can be asked again", async () => {
    const token = await signIn("google");
    await setClock("2027-04-05T12:00:00Z");
    const body = newQuestion("cut off");
    // What a crash leaves behind: a question whose hold is never renewed.
    await $`${verify} sql ${`INSERT INTO "AskedQuestion" SELECT "userId",'${body.conversationId}','${body.questionId}','2027-04-05 12:00:00','2027-04-05 12:00:30' FROM "Conversation" WHERE id='${SKY}'`}`.env(env).quiet();
    expect((await questionsLeft(token)).left).toBe(4);

    await setClock("2027-04-05T12:01:00Z");

    expect((await questionsLeft(token)).left).toBe(5);
    expect((await ask("/purplexity_ask", token, body)).rest).toEqual(aroundText(body.query));
    expect((await questionsLeft(token)).left).toBe(4);
});

async function stop(token: string, { conversationId, questionId }: { conversationId: string; questionId: string }) {
    const response = await post("/purplexity_ask/stop", token, { conversationId, questionId });
    expect(response.status).toBe(200);
    return ((await response.json()) as { stopped: boolean }).stopped;
}

const cancelledModelCalls = async () => Number(await (await fetch(`${stub}/cancelled-model-calls`)).text());

// A stop that does nothing would still end when the backend gives up on the silent search or model, so a real one must be faster.
const STOPS_WITHIN_MS = STALL_MS * 0.7;

test("stopping partway ends the model call, keeps the text so far, and counts", async () => {
    const token = await signIn("google");
    const first = newQuestion("a long story");
    const cancelled = await cancelledModelCalls();
    let stopping: Promise<boolean> | undefined;
    let stoppedAt = 0;

    await failNext("stall"); // sends some text, then waits
    const { texts, rest, savedAtDone } = await ask("/purplexity_ask", token, first, (event) => {
        if (!event.text?.includes("here")) return;
        stoppedAt = performance.now();
        stopping = stop(token, first);
    });

    expect(performance.now() - stoppedAt).toBeLessThan(STOPS_WITHIN_MS);
    expect(await stopping).toBe(true);
    expect(texts.join("")).toBe(`STUB-PARTIAL to "${first.query}", cut off here [1]`);
    expect(rest).toEqual([{ type: "sources", sources: SOURCES }, { type: "stopped" }]);
    expect(await cancelledModelCalls()).toBe(cancelled + 1);
    expect(savedAtDone).toMatchObject([
        { role: "User", content: first.query },
        { role: "Assistant", content: texts.join(""), status: "Stopped", sources: SOURCES, followUps: [] },
    ]);
    expect(savedAtDone[1]).not.toHaveProperty("error");
    expect((await questionsLeft(token)).left).toBe(4);

    // Sending it again gives the same stopped answer, and a follow-up knows what it said.
    const callsBefore = (await modelRequests()).length;
    expect((await ask("/purplexity_ask", token, first)).events).toEqual([rest[0]!, { type: "text", text: texts.join("") }, { type: "stopped" }]);
    expect((await modelRequests()).length).toBe(callsBefore);
    expect((await ask("/purplexity_ask", token, newQuestion("go on", first.conversationId))).texts.join("")).toBe(answerTo("go on", 3));
    expect((await questionsLeft(token)).left).toBe(3);
});

for (const { kind, during, followUp, afterSearch } of [
    { kind: "silent-search", during: "the search", followUp: false, afterSearch: false },
    { kind: "silent", during: "the model's first words", followUp: false, afterSearch: true },
    { kind: "silent", during: "the search rewrite of a follow-up", followUp: true, afterSearch: false },
]) {
    test(`stopping during ${during} leaves the conversation usable`, async () => {
        const token = await signIn("google");
        const question = newQuestion("never mind", followUp ? CONVERSATIONS[1]!.id : undefined);

        const cancelled = await cancelledModelCalls();
        const searched = Promise.withResolvers<void>();

        await failNext(kind);
        const asking = ask("/purplexity_ask", token, question, (event) => { if (event.type === "sources") searched.resolve(); });
        if (afterSearch) await searched.promise;
        while (!(await stop(token, question))) await Bun.sleep(20);
        const stoppedAt = performance.now();
        const { texts, rest, savedAtDone } = await asking;

        expect(performance.now() - stoppedAt).toBeLessThan(STOPS_WITHIN_MS);
        expect(await cancelledModelCalls()).toBe(cancelled + (kind === "silent" ? 1 : 0));
        expect(texts).toEqual([]);
        expect(rest.at(-1)).toEqual({ type: "stopped" });
        expect(savedAtDone.slice(-2)).toMatchObject([
            { role: "User", content: question.query },
            { role: "Assistant", content: "", status: "Stopped" },
        ]);
        const { rest: next } = await ask("/purplexity_ask", token, newQuestion("something else", question.conversationId));
        expect(next.at(-1)).toEqual({ type: "done" });
    });
}

test("only the user who asked can stop an answer", async () => {
    const token = await signIn("google");
    const intruder = await signIn("github");
    const question = newQuestion("mine");
    let stopping: Promise<boolean> | undefined;

    await failNext("stall");
    const { rest } = await ask("/purplexity_ask", token, question, (event) => {
        if (event.type === "sources") stopping = stop(intruder, question);
    });

    expect(await stopping).toBe(false);
    expect(rest.at(-1)!.type).toBe("error"); // it ran until the backend gave up on the stalled model
});

test("stopping an answer that has finished changes nothing", async () => {
    const token = await signIn("google");
    const question = newQuestion("quick one");
    const { savedAtDone } = await ask("/purplexity_ask", token, question);

    expect(await stop(token, question)).toBe(false);

    expect(await messagesIn(question.conversationId, token)).toEqual(savedAtDone);
    expect((await post("/purplexity_ask/stop", token, { conversationId: 1 })).status).toBe(400);
});

test("an answer finishes and is saved when the tab is closed", async () => {
    const token = await signIn("google");
    const question = newQuestion("leaving now");
    const tab = new AbortController();
    const response = await fetch(`${api}/purplexity_ask`, {
        method: "POST", signal: tab.signal,
        headers: { Authorization: token, "Content-Type": "application/json" }, body: JSON.stringify(question),
    });
    await response.body!.getReader().read();
    tab.abort();
    expect(await messagesIn(question.conversationId, token)).toEqual([]); // still running

    let messages: Message[] = [];
    while (!messages.length) messages = await messagesIn(question.conversationId, token);
    expect(messages[1]).toMatchObject({ content: answerTo(question.query, 1), status: "Completed", sources: SOURCES });
});

test("a question, conversation id or question id that is not a string is refused", async () => {
    const token = await signIn("google");
    for (const path of ["/purplexity_ask", "/purplexity_ask/follow_up"]) {
        expect((await post(path, token, { query: { a: 1 }, conversationId: SKY })).status).toBe(400);
        expect((await post(path, token, { query: "hello" })).status).toBe(400);
        expect((await post(path, token, { query: "hello", conversationId: SKY, questionId: 1 })).status).toBe(400);
    }
});

test("a user cannot ask in another user's conversation", async () => {
    const owner = await signIn("google");
    const before = await messagesIn(SKY, owner);
    const callsBefore = (await modelRequests()).length;

    const intruder = await signIn("github");
    for (const path of ["/purplexity_ask", "/purplexity_ask/follow_up"]) {
        expect((await post(path, intruder, { query: "intruder", conversationId: SKY })).status).toBe(404);
    }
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

test("someone with only the public Supabase key cannot read or change any table", async () => {
    // Supabase gives this role full access to every table, so row level security is the only protection.
    await $`${verify} sql ${`CREATE ROLE anon; GRANT USAGE ON SCHEMA public TO anon; GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;`}`.env(env).quiet();
    await ask("/purplexity_ask", await signIn("google"), newQuestion("fills every table"));
    const list = await $`${verify} sql ${`COPY (SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1) TO STDOUT`}`.env(env).text();
    const tables = list.trim().split("\n");
    expect(tables).toContain("User");

    const rows = async (role: string, table: string) =>
        Number(await $`${verify} sql ${`SET ROLE ${role}; COPY (SELECT count(*) FROM "${table}") TO STDOUT`}`.env(env).text().then((out) => out.match(/\d+/)?.[0]));
    for (const table of tables) {
        const before = await rows("verify", table);
        expect(before).toBeGreaterThan(0);
        expect({ table, visible: await rows("anon", table) }).toEqual({ table, visible: 0 });
        await $`${verify} sql ${`SET ROLE anon; DELETE FROM "${table}"`}`.env(env).quiet().nothrow();
        expect(await rows("verify", table)).toBe(before);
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
