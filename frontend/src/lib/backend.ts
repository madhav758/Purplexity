import { BACKEND_URL } from "config";

// The host puts an idle backend to sleep. A request to a sleeping backend is either held until it wakes, or refused.
// A refusal comes from the host without CORS headers, so the browser reports it as a network error.
const RETRY_MS = 10_000; // the host limits wake-up requests, so ask rarely
const GIVE_UP_MS = 120_000;
const START_MS = 90_000; // the longest wait for a response to start
const SLOW_MS = 4_000;

let waking: Promise<boolean> | undefined;

// Resolves to whether the backend is awake. Callers at the same time share one set of requests.
export function wakeBackend(): Promise<boolean> {
    return waking ??= wake().finally(() => { waking = undefined; });
}

async function wake() {
    const giveUpAt = Date.now() + GIVE_UP_MS;
    while (navigator.onLine) {
        try {
            await fetch(BACKEND_URL, { signal: AbortSignal.timeout(START_MS) });
            return true; // any readable response comes from our backend
        } catch { /* still asleep */ }
        if (Date.now() + RETRY_MS > giveUpAt) return false;
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
    return false;
}

// Like fetch, but wakes the backend first when it is asleep. Aborting `request` also stops reading the body.
// A request can be sent twice, so it must be safe to repeat.
export async function callBackend(path: string, init: RequestInit = {}, request = new AbortController()): Promise<Response> {
    const send = async () => {
        const timer = setTimeout(() => request.abort(), START_MS);
        try {
            return await fetch(BACKEND_URL + path, { ...init, signal: request.signal });
        } finally {
            clearTimeout(timer);
        }
    };
    const done = trackSlowCall();
    try {
        if (waking && !(await waking)) throw new Error("The backend did not wake up");
        try {
            return await send();
        } catch (error) {
            if (request.signal.aborted || !(await wakeBackend())) throw error;
            return await send();
        }
    } finally {
        done();
    }
}

let slowCalls = 0;
const listeners = new Set<() => void>();

function trackSlowCall() {
    let slow = false;
    const timer = setTimeout(() => {
        slow = true;
        change(1);
    }, SLOW_MS);
    return () => {
        clearTimeout(timer);
        if (slow) change(-1);
    };
}

function change(by: number) {
    slowCalls += by;
    listeners.forEach((listener) => listener());
}

// For useSyncExternalStore: whether any call has been waiting long enough to tell the user.
export const isWaiting = () => slowCalls > 0;
export function onWaitingChange(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
