import { tavily } from "@tavily/core";
import { generateText, streamText, type ModelMessage } from "ai";
import type { Message } from "./generated/prisma/client";
import { model } from "./model";
import { PROMPT_TEMPLATE, SYSTEM_PROMPT } from "./prompt";
import { PROMPT_TEMPLATE_FOLLOWUP, SYSTEM_PROMPT_FOLLOWUP } from "./prompt_followup";

const client = tavily({ apiKey: process.env.TAVILY_API_KEY });

export type AnswerEvent =
    | { type: "text"; text: string }
    | { type: "sources"; sources: { url: string }[] }
    | { type: "followUps"; questions: string[] }
    | { type: "done" }
    | { type: "error"; message: string };

type History = Pick<Message, "role" | "content">[];

// The only reader of the tags the model writes (see prompt.ts). Saved messages keep their tags.
// With `complete` false, the returned text only ever grows as more content arrives.
export function parseAnswer(content: string, complete = true): { text: string; followUps: string[] } {
    const open = /<ANSWER>/i.exec(content);
    if (!open && !complete) return { text: "", followUps: [] };

    const body = open ? content.slice(open.index + open[0].length) : content;
    const end = body.search(/<\/ANSWER>|<FOLLOW_UPS>/i);
    if (end === -1) return { text: (complete ? body : withoutPartialTag(body)).trim(), followUps: [] };

    const followUps = [...body.slice(end).matchAll(/<question>([\s\S]*?)<\/question>/gi)].map((m) => m[1]!.trim());
    return { text: body.slice(0, end).trim(), followUps };
}

// Drops a trailing piece of a closing tag, such as "</ANS", until the rest of it arrives.
function withoutPartialTag(text: string) {
    const start = text.lastIndexOf("<");
    if (start === -1) return text;
    const tail = text.slice(start).toUpperCase();
    return ["</ANSWER>", "<FOLLOW_UPS>"].some((tag) => tag.startsWith(tail)) ? text.slice(0, start) : text;
}

// Answers a question from a web search. `save` gets the model's raw output and finishes before "done" is sent.
export async function* answer({ query, history, save }: {
    query: string;
    history: History;
    save: (content: string) => Promise<unknown>;
}): AsyncGenerator<AnswerEvent> {
    try {
        const searchQuery = history.length ? await rewriteForSearch(query, history) : query;
        const { results } = await client.search(searchQuery, { searchDepth: "advanced" });

        const prompt = PROMPT_TEMPLATE
            .replace("{{WEB_SEARCH_RESULTS}}", JSON.stringify(results))
            .replace("{{USER_QUERY}}", query);
        const messages: ModelMessage[] = [
            ...history.map(({ role, content }) => ({ role: role === "User" ? "user" as const : "assistant" as const, content })),
            { role: "user", content: prompt },
        ];
        const { fullStream } = streamText({
            model,
            system: SYSTEM_PROMPT,
            messages,
            onError() {}, // logged below; the default also logs the whole prompt
        });

        let content = "";
        let sent = 0;
        for await (const part of fullStream) {
            if (part.type === "error") throw part.error; // textStream would hide this
            if (part.type !== "text-delta") continue;
            content += part.text;
            const { text } = parseAnswer(content, false);
            if (text.length > sent) yield { type: "text", text: text.slice(sent) };
            sent = text.length;
        }

        const { text, followUps } = parseAnswer(content);
        if (text.length > sent) yield { type: "text", text: text.slice(sent) };
        yield { type: "sources", sources: results.map(({ url }) => ({ url })) };
        yield { type: "followUps", questions: followUps };
        await save(content);
        yield { type: "done" };
    } catch (error) {
        // Only the stack: error objects from the model provider also carry the user's question.
        console.error("Answer failed:", error instanceof Error ? error.stack : error);
        yield { type: "error", message: "Something went wrong while answering. Please try again." };
    }
}

async function rewriteForSearch(query: string, history: History) {
    const { text } = await generateText({
        model,
        system: SYSTEM_PROMPT_FOLLOWUP,
        prompt: PROMPT_TEMPLATE_FOLLOWUP
            .replace("{{PREVIOUS_CONVERSATION}}", history.map(({ role, content }) => `${role}: ${content}`).join("\n"))
            .replace("{{USER_QUERY}}", query),
    });
    return text;
}
