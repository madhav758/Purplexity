import { createClient } from "./supabase/client";

const supabase = createClient();

const SIGN_OUT_MS = 3_000; // the longest wait for Supabase to end the session on its side

// Signs out every tab of this browser, whatever Supabase answers. Other devices stay signed in.
export async function signOut() {
    const ended = await Promise.race([
        supabase.auth.signOut({ scope: "local" }).then(({ error }) => !error, () => false),
        new Promise<boolean>((resolve) => setTimeout(resolve, SIGN_OUT_MS, false)),
    ]);
    if (!ended) {
        // Supabase keeps the session in this browser when its server fails. Without the cookies,
        // signing out needs no server and tells the other tabs.
        for (const cookie of document.cookie.split("; ")) {
            const name = cookie.split("=")[0]!;
            if (/^sb-.+-auth-token/.test(name)) document.cookie = `${name}=; path=/; max-age=0`;
        }
        await supabase.auth.signOut({ scope: "local" });
    }
    location.replace("/auth");
}

// Keeps this tab from showing one user's data after that user signed out, or after someone else signed in,
// in any tab. Loads a new page, so that nothing stays in memory.
export function watchSession() {
    let shown: string | undefined;
    supabase.auth.onAuthStateChange((_, session) => {
        const current = session?.user.id;
        if (shown && shown !== current) location.replace(current ? "/" : "/auth");
        shown = current;
    });
}
