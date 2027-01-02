import { tavily } from "@tavily/core";
import { generateText, streamText, type ModelMessage } from "ai";
import { cleanCitations, numberSources, type Source } from "./citations";
import type { Message, MessageStatus } from "./generated/prisma/client";
import { model } from "./model";
import { PROMPT_TEMPLATE, SYSTEM_PROMPT } from "./prompt";
import { PROMPT_TEMPLATE_FOLLOWUP, SYSTEM_PROMPT_FOLLOWUP } from "./prompt_followup";

const client = tavily({ apiKey: process.env.TAVILY_API_KEY });

export type AnswerEvent =
    | { type: "text"; text: string }
    | { type: "sources"; sources: Source[] }
    | { type: "followUps"; questions: string[] }
    | { type: "done" }
    | { type: "stopped" }
    | { type: "error"; message: string };

export const ANSWER_FAILED = "Something went wrong while answering. Please try again.";

// The longest wait for the search, the search rewrite, and each piece of the model's answer.
const STALL_MS = Number(process.env.ANSWER_STALL_MS ?? 30_000);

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

// The events for an answer that is already saved.
export function replay({ content, sources, status }: Pick<Message, "content" | "sources" | "status">): AnswerEvent[] {
    const { text, followUps } = parseAnswer(content);
    if (status === "Stopped") {
        return [{ type: "sources", sources: sources as Source[] }, { type: "text", text }, { type: "stopped" }];
    }
    return [
        { type: "sources", sources: sources as Source[] },
        { type: "text", text },
        { type: "followUps", questions: followUps },
        { type: "done" },
    ];
}

// Answers a question from a web search. `save` gets the model's output with its tags, even after a failure,
// and finishes before "done", "stopped" or "error" is sent. Aborting `stop` ends the work and keeps the text so far.
export async function* answer({ query, history: earlier, stop, save }: {
    query: string;
    history: History;
    stop: AbortSignal;
    save: (answer: { content: string; sources: Source[]; status: MessageStatus }) => Promise<unknown>;
}): AsyncGenerator<AnswerEvent> {
    let content = "";
    let sources: Source[] = [];
    // Citations in earlier answers refer to other sources than the ones found for this question.
    const history = earlier.map(({ role, content }) => ({ role, content: role === "Assistant" ? cleanCitations(content, []) : content }));
    const stalled = new AbortController();
    let stallTimer: NodeJS.Timeout | undefined;
    try {
        const searchQuery = history.length ? await rewriteForSearch(query, history, stop) : query;
        stop.throwIfAborted();
        const { results } = await Promise.race([
            client.search(searchQuery, { searchDepth: "advanced", timeout: STALL_MS / 1000 }),
            // Tavily's own timeout starts again with every byte it receives.
            Bun.sleep(STALL_MS).then(() => { throw new Error(`Search took longer than ${STALL_MS} ms`); }),
            new Promise<never>((_, reject) => stop.addEventListener("abort", () => reject(stop.reason), { once: true })),
        ]);

        const numbered = numberSources(results);
        sources = numbered.map(({ number, url, title }) => ({ number, url, title }));
        yield { type: "sources", sources };

        const prompt = PROMPT_TEMPLATE
            .replace("{{WEB_SEARCH_RESULTS}}", JSON.stringify(numbered))
            .replace("{{USER_QUERY}}", query);
        const messages: ModelMessage[] = [
            ...history.map(({ role, content }) => ({ role: role === "User" ? "user" as const : "assistant" as const, content })),
            { role: "user", content: prompt },
        ];
        // Not the SDK's `chunkMs`, which only starts counting after the first chunk.
        stallTimer = setTimeout(() => stalled.abort(), STALL_MS);
        const { fullStream } = streamText({
            model,
            system: SYSTEM_PROMPT,
            messages,
            abortSignal: AbortSignal.any([stalled.signal, stop]),
            onError() {}, // logged below; the default also logs the whole prompt
        });

        let sent = 0;
        for await (const part of fullStream) {
            stallTimer.refresh();
            if (part.type === "error") throw part.error; // textStream would hide this
            if (part.type === "abort") stop.throwIfAborted();
            if (part.type === "abort") throw new Error(`The model sent nothing for ${STALL_MS} ms`);
            if (part.type !== "text-delta") continue;
            content += part.text;
            const { text } = parseAnswer(cleanCitations(content, sources, false), false);
            if (text.length > sent) yield { type: "text", text: text.slice(sent) };
            sent = Math.max(sent, text.length); // removing a citation can uncover a partial tag, which shortens the text
        }

        content = cleanCitations(content, sources);
        const { text, followUps } = parseAnswer(content);
        if (!text) throw new Error("The model returned no answer");
        if (text.length > sent) yield { type: "text", text: text.slice(sent) };
        yield { type: "followUps", questions: followUps };
        await save({ content, sources, status: "Completed" });
        yield { type: "done" };
    } catch (error) {
        const arrived = cleanCitations(content, sources, false);
        if (stop.aborted) {
            const { text } = parseAnswer(arrived, false);
            try {
                // Closes the tag the model did not get to, so that it reads like any other answer.
                await save({ content: text && `<ANSWER>\n${text}\n</ANSWER>`, sources, status: "Stopped" });
                yield { type: "stopped" };
                return;
            } catch (saveError) {
                error = saveError;
            }
        }
        // Only the stack: error objects from the model provider also carry the user's question.
        console.error("Answer failed:", error instanceof Error ? error.stack : error);
        try {
            await save({ content: arrived, sources, status: "Failed" });
        } catch (saveError) {
            console.error("Saving the failed answer failed:", saveError instanceof Error ? saveError.stack : saveError);
        }
        yield { type: "error", message: ANSWER_FAILED };
    } finally {
        clearTimeout(stallTimer);
    }
}

async function rewriteForSearch(query: string, history: History, stop: AbortSignal) {
    const { text } = await generateText({
        model,
        system: SYSTEM_PROMPT_FOLLOWUP,
        prompt: PROMPT_TEMPLATE_FOLLOWUP
            .replace("{{PREVIOUS_CONVERSATION}}", history.map(({ role, content }) => `${role}: ${content}`).join("\n"))
            .replace("{{USER_QUERY}}", query),
        timeout: STALL_MS,
        abortSignal: stop,
    });
    return text;
}
