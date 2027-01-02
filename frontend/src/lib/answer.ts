import { callBackend } from './backend';
import { noneLeftMessage, QUESTION_ENDED } from './questionsLeft';

// A web page used for an answer. A citation such as [1] in the answer's text refers to its number.
export type Source = { number: number; url: string; title: string };

export type AnswerEvent =
    | { type: "text"; text: string }
    | { type: "sources"; sources: Source[] }
    | { type: "followUps"; questions: string[] }
    | { type: "done" }
    | { type: "stopped" }
    | { type: "error"; message: string };

export const CONVERSATION_SAVED = "conversation-saved";

// One question and its answer. Retrying a question keeps its id.
export type Turn = {
    id: string;
    question: string;
    answer: string;
    sources: Source[];
    followUps: string[];
    state: { status: "answering" } | { status: "completed" } | { status: "stopped" } | { status: "failed"; message: string };
};

type SavedMessage = {
    id: number;
    role: "User" | "Assistant";
    content: string;
    questionId: string | null;
    status: "Completed" | "Failed" | "Stopped";
    sources: Source[];
    followUps?: string[];
    error?: string;
};

export const newTurn = (id: string, question: string): Turn =>
    ({ id, question, answer: "", sources: [], followUps: [], state: { status: "answering" } });

// Older messages have no questionId. There, an answer belongs to the question before it.
export function turnsFrom(messages: SavedMessage[]): Turn[] {
    const turns: Turn[] = [];
    for (const { id, role, content, questionId, status, sources = [], followUps = [], error } of messages) {
        if (role === "User") {
            turns.push({ ...newTurn(questionId ?? String(id), content), state: { status: "completed" } });
            continue;
        }
        const turn = questionId ? turns.find((t) => t.id === questionId) : turns.at(-1);
        if (!turn) continue;
        turn.answer = content;
        turn.sources = sources;
        turn.followUps = followUps;
        if (status === "Stopped") turn.state = { status: "stopped" };
        if (error) turn.state = { status: "failed", message: error };
    }
    return turns;
}

export const SIGNED_OUT = "We could not confirm that you are signed in. Sign in again, then retry.";
const CONNECTION_LOST = "The connection was lost. Check your internet connection and try again.";
const NOT_REACHED = "We could not reach the server. Wait a minute, then try again.";
export const REQUEST_REFUSED = "Something went wrong. Please try again.";

export const unreachedMessage = () => navigator.onLine ? NOT_REACHED : CONNECTION_LOST;

const SILENCE_MS = 30_000; // the backend sends something at least every 10 seconds

// Asks a question and resolves once the answer is complete and saved, was stopped, or has failed. Never rejects.
// `onProgress` gets the sources and all the text so far, at most once per screen refresh.
export async function askQuestion({ token, query, conversationId, questionId, onProgress }: {
    token: string;
    query: string;
    conversationId: string;
    questionId: string;
    onProgress: (soFar: Pick<Turn, "answer" | "sources">) => void;
}): Promise<Partial<Turn> & Pick<Turn, "state">> {
    let text = "";
    let sources: Source[] = [];
    let followUps: string[] = [];
    let frame = 0;
    const report = () => {
        frame ||= requestAnimationFrame(() => {
            frame = 0;
            onProgress({ answer: text, sources });
        });
    };
    const failed = (message: string) => ({ answer: text, sources, state: { status: "failed" as const, message } });

    const request = new AbortController();
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const onBytes = () => {
        clearTimeout(giveUp);
        giveUp = setTimeout(() => request.abort(), SILENCE_MS);
    };
    try {
        let response: Response;
        try {
            response = await callBackend("/purplexity_ask", {
                method: "POST",
                headers: { Authorization: token, "Content-Type": "application/json" },
                body: JSON.stringify({ query, conversationId, questionId }),
            }, request);
        } catch (error) {
            console.error("Asking failed:", error);
            return failed(unreachedMessage());
        }
        if (response.status === 403) return failed(SIGNED_OUT);
        if (response.status === 429) return failed(noneLeftMessage(await response.json()));
        if (!response.ok || !response.body) return failed(REQUEST_REFUSED);
        onBytes();

        for await (const event of readEvents(response.body, onBytes)) {
            switch (event.type) {
                case "text":
                    text += event.text;
                    report();
                    break;
                case "sources":
                    sources = event.sources;
                    report();
                    break;
                case "followUps": followUps = event.questions; break;
                case "error":
                    window.dispatchEvent(new Event(CONVERSATION_SAVED)); // failed questions are saved too
                    return failed(event.message);
                case "done":
                    window.dispatchEvent(new Event(CONVERSATION_SAVED));
                    return { answer: text, sources, followUps, state: { status: "completed" } };
                case "stopped":
                    window.dispatchEvent(new Event(CONVERSATION_SAVED));
                    return { answer: text, sources, state: { status: "stopped" } };
            }
        }
    } catch (error) {
        console.error("Asking failed:", error);
    } finally {
        clearTimeout(giveUp);
        cancelAnimationFrame(frame);
        window.dispatchEvent(new Event(QUESTION_ENDED));
    }
    return failed(CONNECTION_LOST);
}

// Resolves to whether the answer was still running. If so, askQuestion() ends soon, as stopped, or as completed
// when the answer was already being saved.
export async function requestStop({ token, conversationId, questionId }: {
    token: string;
    conversationId: string;
    questionId: string;
}): Promise<boolean> {
    try {
        const response = await callBackend("/purplexity_ask/stop", {
            method: "POST",
            headers: { Authorization: token, "Content-Type": "application/json" },
            body: JSON.stringify({ conversationId, questionId }),
        });
        return response.ok && (await response.json()).stopped;
    } catch (error) {
        console.error("Stopping failed:", error);
        return false;
    }
}

async function* readEvents(body: ReadableStream<Uint8Array>, onBytes: () => void): AsyncGenerator<AnswerEvent> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        onBytes();
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
            if (line.startsWith("data: ")) yield JSON.parse(line.slice("data: ".length));
        }
    }
}
