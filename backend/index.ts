import express from "express";
import 'dotenv/config';
import { middleware, webhookAuth } from "./middleware";
import cors from "cors";
import { supabase } from "./client";
import { prisma } from "./db";
import { answer, parseAnswer, type AnswerEvent } from "./answer";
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
    const conversations = await prisma.conversation.findMany({
        where: { userId: req.userId },
        select: {
            id: true,
            title: true,
            slug: true,
        },
        orderBy: { id: "asc" },
    })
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
        const { text, followUps } = parseAnswer(message.content);
        return { ...message, content: text, followUps };
    });
    res.json({ conversation: { ...conversation, messages } });
})
app.post("/purplexity_ask", middleware, async (req, res) => {
    const { query, conversationId } = req.body ?? {};
    if (typeof query !== "string" || typeof conversationId !== "string") {
        return res.status(400).json({ error: "query and conversationId must be strings" });
    }
    const userId = req.userId;
    await sendEvents(res, answer({
        query,
        history: [],
        save: (content) => saveNewConversation({ conversationId, userId, query, content }),
    }));
});

app.post('/purplexity_ask/follow_up', middleware, async (req, res) => {
    const { query, conversationId } = req.body ?? {};
    if (typeof query !== "string" || typeof conversationId !== "string") {
        return res.status(400).json({ error: "query and conversationId must be strings" });
    }
    const convo = await prisma.conversation.findFirst({
        where: {
            userId: req.userId,
            id: conversationId
        },
        include: {
            messages: { orderBy: { id: 'asc' } }
        }
    })
    if (!convo) {
        return res.status(404).json({ error: "Conversation not found" });
    }
    await sendEvents(res, answer({
        query,
        history: convo.messages,
        save: (content) => prisma.message.createMany({
            data: [
                { role: "User", content: query, conversationId },
                { role: "Assistant", content, conversationId },
            ],
        }),
    }));
})

async function sendEvents(res: express.Response, events: AsyncIterable<AnswerEvent>) {
    res.header('Cache-Control', 'no-cache');
    res.header('Content-Type', 'text/event-stream');
    for await (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`);
    res.end();
}

async function saveNewConversation({ conversationId, userId, query, content }: {
    conversationId: string; userId: string; query: string; content: string;
}) {
    const title = query.length > 60 ? query.slice(0, 60) + "..." : query;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)+/g, "");
    try {
        await prisma.conversation.create({
            data: {
                id: conversationId,
                title,
                slug,
                userId,
                messages: { create: [{ role: "User", content: query }, { role: "Assistant", content }] },
            },
        });
    } catch (error) {
        // A page refresh sends the same question again. The copy that finished first is already saved.
        const saved = await prisma.conversation.findFirst({
            where: { id: conversationId, userId, messages: { some: { role: "User", content: query } } },
        });
        if (!saved) throw error;
    }
}

app.listen(3001, () => {
    console.log("Server is running on port 3001");
});