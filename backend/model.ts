import { createOpenRouter } from "@openrouter/ai-sdk-provider";

const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY is not set. Create a key at https://openrouter.ai/settings/keys");
}

// The model that answers every question. Requests only go to hosts that neither train on prompts nor keep them.
export const model = createOpenRouter({ apiKey, compatibility: "strict" }).chat("anthropic/claude-sonnet-5.6", {
    provider: { data_collection: "deny", zdr: true },
    // Caps what one call can cost. Without it, OpenRouter refuses calls unless the balance covers the model's longest possible answer.
    extraBody: { max_tokens: 8000 },
});
