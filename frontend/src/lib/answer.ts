import { BACKEND_URL } from 'config';

export type AnswerEvent =
    | { type: "text"; text: string }
    | { type: "sources"; sources: { url: string }[] }
    | { type: "followUps"; questions: string[] }
    | { type: "done" }
    | { type: "error"; message: string };

// Sent on `window` when an answer has been saved, so that sidebars can reload.
export const CONVERSATION_SAVED = "conversation-saved";

// Asks a question and resolves once the answer is complete and saved. Rejects if it fails.
// `onText` gets all the text so far, at most once per screen refresh.
export async function askQuestion({ path, token, query, conversationId, onText }: {
    path: "/purplexity_ask" | "/purplexity_ask/follow_up";
    token: string;
    query: string;
    conversationId: string | undefined;
    onText: (text: string) => void;
}) {
    let text = "";
    let sources: { url: string }[] = [];
    let followUps: string[] = [];
    let frame = 0;
    try {
        const response = await fetch(BACKEND_URL + path, {
            method: "POST",
            headers: { Authorization: token, "Content-Type": "application/json" },
            body: JSON.stringify({ query, conversationId }),
        });
        if (!response.ok || !response.body) throw new Error(`Response status: ${response.status}`);

        for await (const event of readEvents(response.body)) {
            switch (event.type) {
                case "text":
                    text += event.text;
                    frame ||= requestAnimationFrame(() => {
                        frame = 0;
                        onText(text);
                    });
                    break;
                case "sources": sources = event.sources; break;
                case "followUps": followUps = event.questions; break;
                case "error": throw new Error(event.message);
                case "done":
                    window.dispatchEvent(new Event(CONVERSATION_SAVED));
                    return { text, sources, followUps };
            }
        }
        throw new Error("The answer ended before it was complete");
    } finally {
        cancelAnimationFrame(frame);
    }
}

async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<AnswerEvent> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
            if (line.startsWith("data: ")) yield JSON.parse(line.slice("data: ".length));
        }
    }
}
