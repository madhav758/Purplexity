import express from "express";
import 'dotenv/config';
import { middleware, webhookAuth } from "./middleware";
import cors from "cors";
import { supabase } from "./client";
import { prisma } from "./db";
import type { Conversation, Message, MessageStatus } from "./generated/prisma/client";
import { answer, ANSWER_FAILED, parseAnswer, replay, type AnswerEvent } from "./answer";
import type { Source } from "./citations";
import { holdQuestion, waitUntilAnswered, questionsLeft, settleQuestion, startQuestion, type QuestionKey } from "./questions";
import { log } from "node:console";
// import { z } from "zod";
// import { prisma } from "./db";

const app = express()

app.use(express.json());
app.use(cors());
app.post("/webhook/user_created", webhookAuth, async (req, res) => {
    const payload = req.body;
    console.log(payload)
    if (payload.type == "INSERT") {
        try {
            await prisma.user.create(
                {
                    data: {
                        id: payload.record.id,
                        supabaseId: payload.record.id,
                        email: payload.record.email,
                        provider: payload.record.raw_app_meta_data.provider == "google" ? "Google" : "Github",
                        name: payload.record.raw_user_meta_data.name
                    }
                }
            );
        } catch (error) {
            console.log(error);

        }

    }
    res.json({ ok: true })
})
// Past conversations get 
app.get('/conversations', middleware, async (req, res) => {
    // Latest activity first. Prisma cannot sort by the newest message, and a second query would cost another trip to the database.
    const conversations = await prisma.$queryRaw<Pick<Conversation, "id" | "title" | "slug">[]>`
        SELECT c.id, c.title, c.slug
        FROM "Conversation" c LEFT JOIN "Message" m ON m."conversationId" = c.id
        WHERE c."userId" = ${req.userId}
        GROUP BY c.id
        ORDER BY max(m."createdAt") DESC NULLS LAST, c.id`;
    res.json({ conversations })
})
//past convcersation get
app.get('/conversation/:conversationId', middleware, async (req, res) => {
    const conversation = await prisma.conversation.findFirst({
        where: {
            userId: req.userId,
            id: req.params.conversationId as string
        },
        include: {
            messages: { orderBy: { id: 'asc' } }
        }
    })
    if (!conversation) {
        return res.status(404).json({ error: "Conversation not found" });
    }
    const messages = conversation.messages.map((message) => {
        if (message.role !== "Assistant") return message;
        const failed = message.status === "Failed";
        const { text, followUps } = parseAnswer(message.content, !failed);
        return { ...message, content: text, followUps, ...(failed && { error: ANSWER_FAILED }) };
    });
    res.json({ conversation: { ...conversation, messages } });
})
app.get("/questions_left", middleware, async (req, res) => {
    res.json(await questionsLeft(req.userId));
});

// The follow_up path is for tabs still running the frontend that had separate paths. Those send no questionId.
app.post(["/purplexity_ask", "/purplexity_ask/follow_up"], middleware, async (req, res) => {
    const { query, conversationId, questionId = crypto.randomUUID() } = req.body ?? {};
    if (typeof query !== "string" || typeof conversationId !== "string" || typeof questionId !== "string") {
        return res.status(400).json({ error: "query, conversationId and questionId must be strings" });
    }
    const userId = req.userId;
    const conversation = await prisma.conversation.findUnique({
        where: { id: conversationId },
        include: { messages: { orderBy: { id: "asc" } } },
    });
    if (conversation && conversation.userId !== userId) {
        return res.status(404).json({ error: "Conversation not found" });
    }
    const messages = conversation?.messages ?? [];

    // The browser can lose the connection after the answer was saved, and then ask again.
    const saved = messages.find((m) => m.questionId === questionId && m.role === "Assistant" && isFinal(m.status));
    if (saved) return sendEvents(res, replay(saved));

    const key = { userId, conversationId, questionId };
    const started = await startQuestion(key);
    if (started.status === "noneLeft") {
        return res.status(429).json({ error: "No questions left today", ...started.questionsLeft });
    }
    if (started.status === "taken") return sendEvents(res, answerToSameQuestion(key));

    const stopHolding = holdQuestion(key, started.askedAt);
    const stop = new AbortController();
    runningAnswers.set(runningId(key), stop);
    try {
        await sendEvents(res, answer({
            query,
            history: answeredBefore(messages, questionId),
            stop: stop.signal,
            save: (result) => saveTurn({ key, askedAt: started.askedAt, query, ...result }),
        }));
    } finally {
        stopHolding();
        if (runningAnswers.get(runningId(key)) === stop) runningAnswers.delete(runningId(key));
    }
});

// The answers this process is writing. The id includes the user, so nobody can stop someone else's.
const runningAnswers = new Map<string, AbortController>();
const runningId = ({ userId, conversationId, questionId }: QuestionKey) => JSON.stringify([userId, conversationId, questionId]);

// `stopped` is false when no such answer is running: it has finished, or its question has not arrived yet.
// When it is true, an answer that was already being saved still completes.
app.post("/purplexity_ask/stop", middleware, (req, res) => {
    const { conversationId, questionId } = req.body ?? {};
    if (typeof conversationId !== "string" || typeof questionId !== "string") {
        return res.status(400).json({ error: "conversationId and questionId must be strings" });
    }
    const running = runningAnswers.get(runningId({ userId: req.userId, conversationId, questionId }));
    running?.abort();
    res.json({ stopped: running !== undefined });
});

// For a question sent again while it is still being answered: waits for that answer instead of writing another.
async function* answerToSameQuestion(key: QuestionKey): AsyncGenerator<AnswerEvent> {
    try {
        if (await waitUntilAnswered(key)) {
            const { conversationId, questionId } = key;
            const message = await prisma.message.findFirstOrThrow({ where: { conversationId, questionId, role: "Assistant" } });
            return yield* replay(message);
        }
    } catch (error) {
        console.error("Waiting for the same question failed:", error);
    }
    yield { type: "error", message: ANSWER_FAILED };
}

// Whether an answer stays as it is and counts. A failed one is replaced when its question is asked again.
const isFinal = (status: MessageStatus) => status !== "Failed";

// The questions before this one that were answered, each followed by its answer.
function answeredBefore(messages: Message[], questionId: string): Message[] {
    const asked = messages.findIndex((m) => m.questionId === questionId);
    const earlier = asked === -1 ? messages : messages.slice(0, asked);
    return earlier.flatMap((question, i) => {
        if (question.role !== "User") return [];
        // Messages saved before questionId existed are paired by position. Some never got an answer.
        const reply = question.questionId
            ? messages.find((m) => m.questionId === question.questionId && m.role === "Assistant")
            : earlier[i + 1];
        const answered = reply?.role === "Assistant" && isFinal(reply.status) && reply.content.trim();
        return answered ? [question, reply] : [];
    });
}

async function sendEvents(res: express.Response, events: Iterable<AnswerEvent> | AsyncIterable<AnswerEvent>) {
    res.header('Cache-Control', 'no-cache');
    res.header('Content-Type', 'text/event-stream');
    res.flushHeaders();
    // Lets the browser tell a slow answer from a lost connection.
    const ping = setInterval(() => res.write(": ping\n\n"), 10_000);
    try {
        for await (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`);
    } finally {
        clearInterval(ping);
    }
    res.end();
}

// Safe to repeat: replaces a failed answer in place, and never changes a completed or stopped one.
async function saveTurn({ key, askedAt, query, content, sources, status }: {
    key: QuestionKey; askedAt: Date; query: string; content: string; sources: Source[]; status: MessageStatus;
}) {
    const { conversationId, userId, questionId } = key;
    const title = query.length > 60 ? query.slice(0, 60) + "..." : query;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)+/g, "");
    await prisma.$transaction(async (tx) => {
        await tx.conversation.createMany({ data: { id: conversationId, title, slug, userId }, skipDuplicates: true });
        await tx.conversation.findFirstOrThrow({ where: { id: conversationId, userId } });
        await tx.message.createMany({
            data: [
                { role: "User", content: query, conversationId, questionId },
                { role: "Assistant", content, sources, status, conversationId, questionId },
            ],
            skipDuplicates: true,
        });
        await tx.message.updateMany({
            where: { conversationId, questionId, role: "Assistant", status: "Failed" },
            data: { content, sources, status },
        });
        await settleQuestion(tx, key, askedAt, isFinal(status));
    });
}

app.listen(3001, () => {
    console.log("Server is running on port 3001");
});