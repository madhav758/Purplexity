import { unreachedMessage, REQUEST_REFUSED, turnsFrom, type Turn } from './answer';
import { callBackend } from './backend';
import { createClient } from './supabase/client';

const supabase = createClient();

export type LoadedConversation =
    | { status: "loaded"; turns: Turn[] }
    | { status: "failed"; message: string }
    | { status: "notFound" }
    | { status: "signedOut" };

export async function loadConversation(conversationId: string): Promise<LoadedConversation> {
    try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!session) {
            console.error("No active session found", error);
            return { status: "signedOut" };
        }
        const response = await callBackend(`/conversation/${conversationId}`, { headers: { Authorization: session.access_token } });
        if (response.ok) return { status: "loaded", turns: turnsFrom((await response.json()).conversation.messages) };
        console.error("Loading the conversation failed: the backend answered", response.status);
        if (response.status === 403) return { status: "signedOut" };
        if (response.status === 404) return { status: "notFound" };
        return { status: "failed", message: REQUEST_REFUSED };
    } catch (error) {
        console.error("Loading the conversation failed:", error);
        return { status: "failed", message: unreachedMessage() };
    }
}
