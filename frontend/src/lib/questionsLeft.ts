import { useCallback, useEffect, useRef, useState } from "react";
import { callBackend } from "./backend";
import { createClient } from "./supabase/client";

export type QuestionsLeft = { left: number; limit: number; resetsAt: string };

// Sent on window when a question ends, in any way.
export const QUESTION_ENDED = "question-ended";

// In the user's own time zone. Names the day, because the reset can be tomorrow.
const resetTime = (resetsAt: string) =>
    new Date(resetsAt).toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" });

export const noneLeftMessage = ({ resetsAt }: QuestionsLeft) =>
    `You have no questions left today. You can ask again on ${resetTime(resetsAt)}.`;

const supabase = createClient();

// `questionsLeft` is null until it is known. The backend enforces the limit, so the page works without it.
// Call `recheck` when the user is about to ask: a page that says none are left can be out of date.
export function useQuestionsLeft() {
    const [questionsLeft, setQuestionsLeft] = useState<QuestionsLeft | null>(null);
    const noneLeft = questionsLeft?.left === 0;
    const latestCall = useRef(0);

    const load = useCallback(async () => {
        const call = ++latestCall.current;
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) return;
            const response = await callBackend("/questions_left", { headers: { Authorization: session.access_token } });
            if (!response.ok) throw new Error(`The backend answered ${response.status}`);
            const loaded = await response.json();
            if (call === latestCall.current) setQuestionsLeft(loaded);
        } catch (error) {
            console.error("Loading the questions left failed:", error);
        }
    }, []);

    useEffect(() => {
        load();
        window.addEventListener(QUESTION_ENDED, load);
        return () => window.removeEventListener(QUESTION_ENDED, load);
    }, [load]);

    useEffect(() => {
        if (!questionsLeft) return;
        // The minimum stops constant requests when the user's clock is ahead.
        const wait = Math.max(Date.parse(questionsLeft.resetsAt) - Date.now(), 10_000);
        const timer = setTimeout(load, wait);
        return () => clearTimeout(timer);
    }, [questionsLeft, load]);

    // Only when none are left, so that an open tab does not keep waking the backend.
    const recheck = useCallback(() => { if (noneLeft) load(); }, [noneLeft, load]);
    useEffect(() => {
        const onVisible = () => { if (document.visibilityState === "visible") recheck(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => document.removeEventListener("visibilitychange", onVisible);
    }, [recheck]);

    return { questionsLeft, noneLeft, recheck };
}
