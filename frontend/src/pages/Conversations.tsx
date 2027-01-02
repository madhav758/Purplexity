
import { createClient } from '@/lib/supabase/client';
import { askQuestion, requestStop, CONVERSATION_SAVED, newTurn, SIGNED_OUT, type Source, type Turn } from '@/lib/answer';
import { callBackend } from '@/lib/backend';
import { loadConversation, type LoadedConversation } from '@/lib/conversation';
import { signOut } from '@/lib/session';
import { useQuestionsLeft } from '@/lib/questionsLeft';
import { QuestionsLeftNote } from '@/components/QuestionsLeftNote';
import { Square } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

const Supabase = createClient();

// ─── UI-only helpers ──────────────────────────────────────────────────────────

function SparkLogo({ size = 36 }: { size?: number }) {
    return (
        <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
            <div
                className="absolute inset-0 rounded-full opacity-40 blur-md"
                style={{ background: "radial-gradient(circle, hsl(270 80% 60%), transparent 70%)" }}
            />
            <svg width={size} height={size} viewBox="0 0 52 52" fill="none" aria-label="Purplexity logo">
                {[0, 45, 90, 135, 180, 225, 270, 315].map((angle, i) => (
                    <rect
                        key={i}
                        x="24" y="6" width="4" height="18" rx="2"
                        fill={"url(#convRayGrad-" + i + ")"}
                        transform={"rotate(" + angle + " 26 26)"}
                        opacity={i % 2 === 0 ? 1 : 0.55}
                    />
                ))}
                <defs>
                    {[0, 45, 90, 135, 180, 225, 270, 315].map((_, i) => (
                        <linearGradient key={i} id={"convRayGrad-" + i} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="hsl(270 80% 75%)" />
                            <stop offset="100%" stopColor="hsl(250 70% 55%)" stopOpacity="0.4" />
                        </linearGradient>
                    ))}
                </defs>
            </svg>
        </div>
    );
}

function ChatIcon() {
    return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"
            style={{ color: "hsl(240 5% 50%)", flexShrink: 0 }}>
            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"
                stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

function PlusIcon() {
    return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
    );
}

function ArrowIcon() {
    return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2.2"
                strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

function PurplexityAvatar() {
    return (
        <div
            className="flex items-center justify-center rounded-full shrink-0"
            style={{
                width: 30,
                height: 30,
                background: "linear-gradient(135deg, hsl(270 80% 55%), hsl(240 70% 50%))",
                boxShadow: "0 0 12px rgba(139,92,246,0.4)",
            }}
        >
            <svg width="14" height="14" viewBox="0 0 52 52" fill="none">
                {[0, 90, 180, 270].map((angle, i) => (
                    <rect key={i} x="24" y="6" width="4" height="14" rx="2"
                        fill="white" opacity={i % 2 === 0 ? 1 : 0.6}
                        transform={`rotate(${angle} 26 26)`} />
                ))}
            </svg>
        </div>
    );
}

function StreamingCursor() {
    return (
        <span style={{
            display: "inline-block", width: 2, height: "1em",
            background: "hsl(270 80% 70%)", borderRadius: 1,
            marginLeft: 2, verticalAlign: "text-bottom",
            animation: "blink 0.9s step-end infinite",
        }} />
    );
}

// Three pulsing dots shown while waiting for the first streamed token
function TypingDots() {
    return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 0" }}>
            {[0, 1, 2].map(i => (
                <span key={i} style={{
                    display: "inline-block", width: 7, height: 7, borderRadius: "50%",
                    background: "hsl(270 60% 65%)",
                    animation: `blink 1.2s step-end infinite`,
                    animationDelay: `${i * 0.2}s`,
                    opacity: 0.7,
                }} />
            ))}
        </span>
    );
}

function getHostname(url: string) {
    try { return new URL(url).hostname.replace(/^www\./, ''); }
    catch { return url; }
}
function Citation({ source }: { source: Source }) {
    return (
        <a href={source.url} target="_blank" rel="noreferrer" title={source.title || source.url}
            aria-label={`Source ${source.number}: ${source.title || getHostname(source.url)}`}
            className="inline-block px-1 rounded hover:brightness-125"
            style={{ marginLeft: 2, fontSize: "0.72em", lineHeight: 1.5, verticalAlign: "super", color: "hsl(270 80% 80%)", background: "rgba(139,92,246,0.18)", textDecoration: "none" }}
        >
            {source.number}
        </a>
    );
}

// Bold, italic, inline code and citations
function renderInline(raw: string, sources: Source[]): React.ReactNode[] {
    const parts: React.ReactNode[] = [];
    const inlineRegex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[1-9]\d{0,2}\])/g;
    let last = 0;
    let match;
    while ((match = inlineRegex.exec(raw)) !== null) {
        if (match.index > last) parts.push(raw.slice(last, match.index));
        const m = match[0];
        if (m.startsWith("`"))
            parts.push(<code key={match.index} style={{ background: "rgba(139,92,246,0.15)", borderRadius: 4, padding: "1px 5px", fontFamily: "monospace", fontSize: "0.88em", color: "hsl(270 70% 80%)" }}>{m.slice(1, -1)}</code>);
        else if (m.startsWith("**"))
            parts.push(<strong key={match.index} style={{ color: "hsl(0 0% 96%)", fontWeight: 600 }}>{renderInline(m.slice(2, -2), sources)}</strong>);
        else if (m.startsWith("*"))
            parts.push(<em key={match.index}>{renderInline(m.slice(1, -1), sources)}</em>);
        else {
            // Older answers can hold such a number without a source. It stays as text.
            const source = sources.find(({ number }) => number === Number(m.slice(1, -1)));
            parts.push(source ? <Citation key={match.index} source={source} /> : m);
        }
        last = match.index + m.length;
    }
    if (last < raw.length) parts.push(raw.slice(last));
    return parts;
}

const ACTION_CLASS = "px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-150 cursor-pointer hover:brightness-125 disabled:opacity-40 disabled:cursor-not-allowed";
const ACTION_STYLE = { color: "hsl(0 0% 85%)", background: "rgba(139,92,246,0.10)", border: "1px solid rgba(139,92,246,0.20)", textDecoration: "none" };

type Unloaded = { status: "loading" } | Exclude<LoadedConversation, { status: "loaded" }>;

function WhyBlank({ conversation, onRetry, onNew }: { conversation: Unloaded; onRetry: () => void; onNew: () => void }) {
    const retry = <button id="btn-retry-conversation" onClick={onRetry} className={ACTION_CLASS} style={ACTION_STYLE}>Retry</button>;
    const belowWakingNotice = "mt-12";
    const row = `${belowWakingNotice} flex flex-wrap items-center gap-3 text-sm leading-relaxed`;
    const color = "hsl(0 0% 88%)";
    switch (conversation.status) {
        case "loading": return (
            <div id="conversation-loading" className={row} style={{ color }}>
                <TypingDots />
                <p style={{ margin: 0 }}>Loading conversation...</p>
            </div>
        );
        case "failed": return (
            <div id="conversation-failed" className={row} style={{ color }}>
                <p role="alert" style={{ margin: 0, color: "hsl(0 80% 75%)" }}>{conversation.message}</p>
                {retry}
            </div>
        );
        case "notFound": return (
            <div id="conversation-not-found" className={row} style={{ color }}>
                <p style={{ margin: 0 }}>We could not find this conversation.</p>
                <button id="btn-new-conversation" onClick={onNew} className={ACTION_CLASS} style={ACTION_STYLE}>Start a new conversation</button>
            </div>
        );
        case "signedOut": return (
            <div id="conversation-signed-out" className={row} style={{ color }}>
                <p style={{ margin: 0 }}>{SIGNED_OUT}</p>
                <Link id="link-sign-in" to="/auth" className={ACTION_CLASS} style={ACTION_STYLE}>Sign in</Link>
                {retry}
            </div>
        );
    }
}

// ─── UI-only types ────────────────────────────────────────────────────────────
type SidebarConversation = { id: string; title?: string; };

// ─── Main Component ───────────────────────────────────────────────────────────
function Conversations() {

    const navigate = useNavigate();

    const { conversationId = "" } = useParams();
    const [searchParams] = useSearchParams();
    const query = searchParams.get("query");

    const [conversation, setConversation] = useState<Unloaded | LoadedConversation>(
        query ? { status: "loaded", turns: [] } : { status: "loading" });
    const isLoaded = conversation.status === "loaded";
    const turns = isLoaded ? conversation.turns : [];
    const setTurns = (change: (prev: Turn[]) => Turn[]) =>
        setConversation(prev => prev.status === "loaded" ? { ...prev, turns: change(prev.turns) } : prev);
    const { questionsLeft, noneLeft, recheck } = useQuestionsLeft();
    const isAnswering = turns.some(t => t.state.status === "answering");
    const hasLeft = useRef(false);
    // A new object for every attempt: a retry has the same id, but must not be stopped by an earlier click.
    const attempt = useRef<{ id: string } | null>(null);
    const [isStopping, setIsStopping] = useState(false);

    useEffect(() => {
        hasLeft.current = false;
        // React StrictMode mounts twice in development. The timer makes only the second mount send.
        // The first question shares the conversation's id, so refreshing the page repeats it instead of adding one.
        const start = setTimeout(() => query ? answerTurn(conversationId, query) : loadHistory());
        return () => {
            clearTimeout(start);
            hasLeft.current = true;
        };
    }, [conversationId])

    const updateTurn = (id: string, changes: Partial<Turn>) =>
        setTurns(prev => prev.map(t => t.id === id ? { ...t, ...changes } : t));

    // Asks a new question, or asks again when a turn with this id is already shown.
    async function answerTurn(id: string, question: string) {
        const turn = newTurn(id, question);
        attempt.current = { id };
        setIsStopping(false);
        setTurns(prev => prev.some(t => t.id === id) ? prev.map(t => t.id === id ? turn : t) : [...prev, turn]);

        const { data: { session } } = await Supabase.auth.getSession();
        if (!session) return endTurn(id, { state: { status: "failed", message: SIGNED_OUT } });

        // Not aborted when the user leaves, so the sidebar still updates when the answer is saved.
        const result = await askQuestion({
            token: session.access_token, query: question, conversationId, questionId: id,
            onProgress: soFar => updateTurn(id, soFar),
        });
        endTurn(id, result);
        if (query && result.state.status !== "failed" && !hasLeft.current) {
            navigate(`/conversation/${conversationId}`, { replace: true });
        }
    }

    function endTurn(id: string, result: Partial<Turn>) {
        attempt.current = null;
        updateTurn(id, result);
    }

    // The answer ends through askQuestion(), once the backend has saved what arrived.
    async function stopAnswering() {
        const stopping = attempt.current;
        if (!stopping) return;
        setIsStopping(true);
        const { data: { session } } = await Supabase.auth.getSession();
        if (!session) return setIsStopping(false);
        // The question itself can still be on its way to the backend, so ask until the answer ends.
        while (attempt.current === stopping && !(await requestStop({ token: session.access_token, conversationId, questionId: stopping.id }))) {
            await new Promise(resolve => setTimeout(resolve, 1000));
        }
    }

    async function loadHistory() {
        setConversation({ status: "loading" });
        setConversation(await loadConversation(conversationId));
    }

    // ── UI-only state (does not touch original logic above) ───────────────────
    const [followUpInput, setFollowUpInput] = useState("");
    const [inputFocused, setInputFocused] = useState(false);
    const [userEmail, setUserEmail] = useState("");
    const [sidebarConversations, setSidebarConversations] = useState<SidebarConversation[] | null>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const bottomRef = useRef<HTMLDivElement>(null);

    // Load user email + sidebar conversation list for the sidebar
    useEffect(() => {
        async function loadSidebar() {
            const { data: { user } } = await Supabase.auth.getUser();
            if (user?.email) setUserEmail(user.email);
            const { data: { session } } = await Supabase.auth.getSession();
            const jwt = session?.access_token;
            if (!jwt) return;
            try {
                const res = await callBackend("/conversations", { headers: { Authorization: jwt } });
                if (res.ok) setSidebarConversations((await res.json()).conversations);
            } catch { /* silent */ }
        }
        loadSidebar();
        window.addEventListener(CONVERSATION_SAVED, loadSidebar);
        return () => window.removeEventListener(CONVERSATION_SAVED, loadSidebar);
    }, [conversationId]);

    // Auto-scroll to bottom when the last turn changes. Retrying an earlier one does not move the page.
    const lastTurn = turns.at(-1);
    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [lastTurn]);

    function askFollowUp(q: string) {
        if (!isLoaded || !q.trim() || noneLeft) return;
        setFollowUpInput("");
        answerTurn(crypto.randomUUID(), q);
    }

    const initials = userEmail ? userEmail.slice(0, 2).toUpperCase() : "U";

    // Simple markdown → JSX renderer (headings, lists and inline styles)
    function renderMarkdown(text: string, sources: Source[]): React.ReactNode {
        const lines = text.split("\n");
        let inCodeBlock = false; // code can hold something that looks like a citation
        return lines.map((line, li) => {
            const startedInCode = inCodeBlock;
            if ((line.match(/```/g)?.length ?? 0) % 2) inCodeBlock = !inCodeBlock;
            // Heading
            const h3 = line.match(/^### (.+)/);
            const h2 = line.match(/^## (.+)/);
            const h1 = line.match(/^# (.+)/);
            // Bullet
            const bullet = line.match(/^[-*] (.+)/);
            // Numbered list
            const numbered = line.match(/^(\d+)\. (.+)/);

            const raw = h3?.[1] ?? h2?.[1] ?? h1?.[1] ?? bullet?.[1] ?? numbered?.[2] ?? line;

            const content = startedInCode || inCodeBlock ? raw : renderInline(raw, sources);

            if (h1) return <p key={li} style={{ fontWeight: 700, fontSize: "1.1em", color: "hsl(0 0% 96%)", margin: "8px 0 4px" }}>{content}</p>;
            if (h2) return <p key={li} style={{ fontWeight: 700, fontSize: "1.05em", color: "hsl(0 0% 94%)", margin: "8px 0 4px" }}>{content}</p>;
            if (h3) return <p key={li} style={{ fontWeight: 600, color: "hsl(0 0% 92%)", margin: "6px 0 2px" }}>{content}</p>;
            if (bullet) return <p key={li} style={{ margin: "2px 0", paddingLeft: 14 }}>• {content}</p>;
            if (numbered) return <p key={li} style={{ margin: "2px 0", paddingLeft: 14 }}>{numbered[1]}. {content}</p>;
            if (!line.trim()) return <br key={li} />;
            return <p key={li} style={{ margin: "3px 0" }}>{content}</p>;
        });
    }

    return (
        <div
            className="flex w-screen h-screen overflow-hidden"
            style={{ background: "hsl(240 10% 3.9%)", fontFamily: "'Inter', system-ui, sans-serif" }}
        >
            {/* Blink keyframe */}
            <style>{`@keyframes blink { 0%,100%{opacity:1} 50%{opacity:0} }`}</style>

            {/* Ambient background orbs */}
            <div aria-hidden="true" className="pointer-events-none fixed -top-32 -left-32 w-[480px] h-[480px] rounded-full opacity-35 blur-[110px]"
                style={{ background: "radial-gradient(circle, hsl(270 80% 50%), transparent 70%)" }} />
            <div aria-hidden="true" className="pointer-events-none fixed -bottom-32 right-1/3 w-[420px] h-[420px] rounded-full opacity-25 blur-[110px]"
                style={{ background: "radial-gradient(circle, hsl(240 70% 55%), transparent 70%)" }} />
            <div aria-hidden="true" className="pointer-events-none fixed top-1/2 -right-40 w-[400px] h-[400px] rounded-full opacity-20 blur-[120px]"
                style={{ background: "radial-gradient(circle, hsl(270 80% 45%), transparent 70%)" }} />

            {/* ── Sidebar ── */}
            <aside
                className="relative z-10 flex flex-col h-full shrink-0"
                style={{
                    width: "260px",
                    background: "rgba(255,255,255,0.025)",
                    backdropFilter: "blur(20px)",
                    WebkitBackdropFilter: "blur(20px)",
                    borderRight: "1px solid rgba(255,255,255,0.06)",
                }}
            >
                <div className="flex items-center px-5 pt-5 pb-4">
                    <SparkLogo size={36} />
                </div>

                <div className="px-3 mb-3">
                    <button
                        id="btn-new-thread"
                        className="flex items-center gap-2 w-full px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 cursor-pointer"
                        style={{ color: "hsl(0 0% 85%)", background: "rgba(139,92,246,0.10)", border: "1px solid rgba(139,92,246,0.20)" }}
                        onMouseEnter={e => { e.currentTarget.style.background = "rgba(139,92,246,0.18)"; e.currentTarget.style.borderColor = "rgba(139,92,246,0.35)"; e.currentTarget.style.transform = "translateY(-1px)"; }}
                        onMouseLeave={e => { e.currentTarget.style.background = "rgba(139,92,246,0.10)"; e.currentTarget.style.borderColor = "rgba(139,92,246,0.20)"; e.currentTarget.style.transform = "translateY(0)"; }}
                        onClick={() => navigate('/')}
                    >
                        <PlusIcon />
                        <span>New Thread</span>
                    </button>
                </div>

                <p className="px-5 mb-2 text-xs font-semibold uppercase tracking-widest" style={{ color: "hsl(240 5% 40%)" }}>History</p>

                <div className="flex-1 overflow-y-auto px-3 pb-3" style={{ scrollbarWidth: "none" }}>
                    {sidebarConversations?.length === 0 ? (
                        <p className="px-2 py-3 text-xs" style={{ color: "hsl(240 5% 38%)" }}>No conversations yet.</p>
                    ) : (
                        sidebarConversations?.map(conv => {
                            const isActive = conv.id === conversationId;
                            return (
                                <button
                                    key={conv.id}
                                    id={"conv-" + conv.id}
                                    className="flex items-center gap-2.5 w-full text-left px-3 py-2.5 rounded-lg mb-0.5 transition-all duration-150 cursor-pointer"
                                    style={{
                                        color: isActive ? "hsl(270 80% 80%)" : "hsl(240 5% 65%)",
                                        background: isActive ? "rgba(139,92,246,0.12)" : "transparent",
                                        border: isActive ? "1px solid rgba(139,92,246,0.20)" : "1px solid transparent",
                                    }}
                                    onMouseEnter={e => { if (!isActive) { e.currentTarget.style.background = "rgba(255,255,255,0.05)"; e.currentTarget.style.color = "hsl(0 0% 90%)"; } }}
                                    onMouseLeave={e => { if (!isActive) { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "hsl(240 5% 65%)"; } }}
                                    onClick={() => navigate(`/conversation/${conv.id}`)}
                                >
                                    <ChatIcon />
                                    <span className="text-sm truncate flex-1">{conv.title || "Conversation " + conv.id.slice(0, 8)}</span>
                                </button>
                            );
                        })
                    )}
                </div>

                <div className="px-3 py-4 mt-auto" style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                    <div className="flex items-center gap-3 px-2">
                        <div className="flex items-center justify-center w-8 h-8 rounded-full text-xs font-bold shrink-0"
                            style={{ background: "linear-gradient(135deg, hsl(270 80% 55%), hsl(240 70% 50%))", color: "white" }}>
                            {initials}
                        </div>
                        <span className="text-xs truncate flex-1" style={{ color: "hsl(240 5% 60%)" }}>{userEmail || "Guest"}</span>
                        <button id="btn-logout" onClick={signOut} title="Sign out"
                            className="flex items-center justify-center w-7 h-7 rounded-lg transition-all duration-150 cursor-pointer"
                            style={{ color: "hsl(240 5% 45%)" }}
                            onMouseEnter={e => { e.currentTarget.style.background = "rgba(255,255,255,0.07)"; e.currentTarget.style.color = "hsl(0 80% 65%)"; }}
                            onMouseLeave={e => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "hsl(240 5% 45%)"; }}
                        >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-label="Sign out">
                                <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                                <polyline points="16 17 21 12 16 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                                <line x1="21" y1="12" x2="9" y2="12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                        </button>
                    </div>
                </div>
            </aside>

            {/* ── Main chat area ── */}
            <main className="relative z-10 flex flex-1 flex-col h-full overflow-hidden">

                {/* Scrollable thread */}
                <div className="flex-1 overflow-y-auto px-6 py-8" style={{ scrollbarWidth: "none" }}>
                    <div className="mx-auto flex flex-col gap-6" style={{ maxWidth: "720px" }}>

                        {!isLoaded && <WhyBlank conversation={conversation} onRetry={loadHistory} onNew={() => navigate('/')} />}

                        {turns.map(({ id, question, answer, sources, followUps, state }, index) => (
                            <React.Fragment key={id}>
                                {/* User bubble */}
                                <div className="flex justify-end">
                                    <div className="px-4 py-3 rounded-2xl text-sm leading-relaxed"
                                        style={{
                                            maxWidth: "70%",
                                            background: "linear-gradient(135deg, hsl(270 60% 30%), hsl(250 55% 28%))",
                                            border: "1px solid rgba(139,92,246,0.25)",
                                            color: "hsl(0 0% 92%)",
                                            boxShadow: "0 4px 20px rgba(139,92,246,0.15)",
                                        }}>
                                        {question}
                                    </div>
                                </div>

                                {/* Assistant answer bubble. Some old questions never got an answer. */}
                                {(answer || state.status !== "completed") && (
                                    <div className="flex items-start gap-3">
                                        <PurplexityAvatar />
                                        <div className="flex flex-col gap-3" style={{ maxWidth: "calc(100% - 42px)" }}>
                                            <div className="px-5 py-4 rounded-2xl text-sm leading-relaxed"
                                                style={{
                                                    background: "rgba(255,255,255,0.04)",
                                                    backdropFilter: "blur(12px)",
                                                    WebkitBackdropFilter: "blur(12px)",
                                                    border: "1px solid rgba(255,255,255,0.08)",
                                                    color: "hsl(0 0% 88%)",
                                                    boxShadow: "0 4px 24px rgba(0,0,0,0.25)",
                                                }}>
                                                {state.status === "answering" && !answer
                                                    ? <TypingDots />
                                                    : <>{answer && renderMarkdown(answer, sources)}{state.status === "answering" && <StreamingCursor />}</>}

                                                {state.status === "failed" && (
                                                    <div className="flex flex-wrap items-center gap-3" style={{ marginTop: answer ? 12 : 0 }}>
                                                        <p role="alert" style={{ margin: 0, color: "hsl(0 80% 75%)" }}>{state.message}</p>
                                                        <button id={`btn-retry-${index}`}
                                                            onClick={() => answerTurn(id, question)}
                                                            disabled={isAnswering}
                                                            className={ACTION_CLASS}
                                                            style={ACTION_STYLE}
                                                        >
                                                            Retry
                                                        </button>
                                                    </div>
                                                )}

                                                {state.status === "stopped" && (
                                                    <p className="text-xs" style={{ margin: answer ? "12px 0 0" : 0, color: "hsl(240 5% 58%)" }}>You stopped this answer.</p>
                                                )}

                                                {/* Sources, as soon as they arrive. An answer that ended without text does not list them. */}
                                                {sources.length > 0 && (answer || state.status === "answering") && (
                                                    <>
                                                        <hr style={{ margin: "12px 0 10px", border: "none", borderTop: "1px solid rgba(255,255,255,0.07)" }} />
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="text-xs font-semibold uppercase tracking-widest" style={{ color: "hsl(240 5% 40%)" }}>Sources</span>
                                                            {sources.map(src => (
                                                                <a key={src.number} href={src.url} target="_blank" rel="noreferrer" title={src.title}
                                                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs transition-all duration-150"
                                                                    style={{ background: "rgba(139,92,246,0.08)", border: "1px solid rgba(139,92,246,0.16)", color: "hsl(270 60% 72%)", textDecoration: "none" }}
                                                                    onMouseEnter={e => { e.currentTarget.style.background = "rgba(139,92,246,0.16)"; e.currentTarget.style.borderColor = "rgba(139,92,246,0.30)"; }}
                                                                    onMouseLeave={e => { e.currentTarget.style.background = "rgba(139,92,246,0.08)"; e.currentTarget.style.borderColor = "rgba(139,92,246,0.16)"; }}
                                                                >
                                                                    <span style={{ opacity: 0.55 }}>[{src.number}]</span>
                                                                    {src.title && <span className="truncate" style={{ maxWidth: 260 }}>{src.title}</span>}
                                                                    <span style={{ opacity: src.title ? 0.55 : 1 }}>{getHostname(src.url)}</span>
                                                                </a>
                                                            ))}
                                                        </div>
                                                    </>
                                                )}
                                            </div>

                                            {/* Suggested follow-ups, only on the last turn */}
                                            {state.status === "completed" && followUps.length > 0 && index === turns.length - 1 && (
                                                <div className="flex flex-col" style={{ gap: "2px" }}>
                                                    <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: "hsl(240 5% 38%)" }}>Suggested</p>
                                                    {followUps.map((q, qi) => (
                                                        <button key={qi} id={`followup-${index}-${qi}`}
                                                            onClick={() => askFollowUp(q)}
                                                            disabled={isAnswering || noneLeft}
                                                            className="flex items-center gap-2.5 text-left px-3 py-2.5 rounded-xl text-sm transition-all duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                                            style={{ color: "hsl(240 5% 68%)", background: "transparent", border: "1px solid transparent" }}
                                                            onMouseEnter={e => { if (!isAnswering) { e.currentTarget.style.background = "rgba(139,92,246,0.07)"; e.currentTarget.style.borderColor = "rgba(139,92,246,0.15)"; e.currentTarget.style.color = "hsl(270 70% 80%)"; } }}
                                                            onMouseLeave={e => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.borderColor = "transparent"; e.currentTarget.style.color = "hsl(240 5% 68%)"; }}
                                                        >
                                                            <span style={{ color: "hsl(270 80% 65%)", fontSize: 13, flexShrink: 0 }}>✦</span>
                                                            <span>{q}</span>
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </React.Fragment>
                        ))}

                        <div ref={bottomRef} />
                    </div>
                </div>

                {/* ── Sticky follow-up input bar ── */}
                <div className="shrink-0 px-6 pb-6 pt-3" style={{ borderTop: "1px solid rgba(255,255,255,0.05)" }}>
                    <div className="mx-auto" style={{ maxWidth: "720px" }}>
                        <div
                            className="relative rounded-2xl transition-all duration-300"
                            style={{
                                background: "rgba(255,255,255,0.04)",
                                backdropFilter: "blur(20px)",
                                WebkitBackdropFilter: "blur(20px)",
                                border: inputFocused ? "1px solid rgba(139,92,246,0.55)" : "1px solid rgba(255,255,255,0.10)",
                                boxShadow: inputFocused
                                    ? "0 0 0 3px rgba(139,92,246,0.12), 0 8px 40px rgba(139,92,246,0.20)"
                                    : "0 4px 24px rgba(0,0,0,0.30)",
                            }}
                        >
                            <textarea
                                ref={inputRef}
                                id="followup-input"
                                rows={1}
                                value={followUpInput}
                                onChange={e => setFollowUpInput(e.target.value)}
                                onFocus={() => { setInputFocused(true); recheck(); }}
                                onBlur={() => setInputFocused(false)}
                                placeholder="Ask a follow-up..."
                                disabled={!isLoaded || isAnswering}
                                className="w-full resize-none bg-transparent outline-none px-5 pt-4 pb-4 pr-16 text-sm leading-relaxed disabled:opacity-50"
                                style={{ color: "hsl(0 0% 90%)", caretColor: "hsl(270 80% 70%)" }}
                                onKeyDown={e => {
                                    if (e.key === "Enter" && !e.shiftKey) {
                                        e.preventDefault();
                                        askFollowUp(followUpInput);
                                    }
                                }}
                            />
                            {isAnswering ? (
                                <button
                                    id="btn-stop"
                                    onClick={stopAnswering}
                                    disabled={isStopping}
                                    aria-label="Stop answering"
                                    title="Stop answering"
                                    className="absolute right-3 flex items-center justify-center w-9 h-9 rounded-xl transition-all duration-200 cursor-pointer hover:brightness-125 disabled:opacity-40 disabled:cursor-not-allowed"
                                    style={{ top: "50%", transform: "translateY(-50%)", color: "hsl(0 0% 92%)", background: "rgba(139,92,246,0.25)", border: "1px solid rgba(139,92,246,0.45)" }}
                                >
                                    <Square size={14} fill="currentColor" aria-hidden="true" />
                                </button>
                            ) : (
                                <button
                                    id="btn-followup-submit"
                                    disabled={!isLoaded || !followUpInput.trim() || noneLeft}
                                    onClick={() => askFollowUp(followUpInput)}
                                    className="absolute right-3 flex items-center justify-center w-9 h-9 rounded-xl transition-all duration-200 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                                    style={{
                                        top: "50%",
                                        transform: "translateY(-50%)",
                                        background: "linear-gradient(135deg, hsl(270 80% 55%), hsl(240 70% 50%))",
                                        color: "white",
                                        boxShadow: followUpInput.trim() ? "0 0 16px rgba(139,92,246,0.4)" : "none",
                                    }}
                                    onMouseEnter={e => {
                                        if (followUpInput.trim()) {
                                            e.currentTarget.style.transform = "translateY(-50%) scale(1.08)";
                                            e.currentTarget.style.boxShadow = "0 0 24px rgba(139,92,246,0.6)";
                                        }
                                    }}
                                    onMouseLeave={e => {
                                        e.currentTarget.style.transform = "translateY(-50%)";
                                        e.currentTarget.style.boxShadow = followUpInput.trim() ? "0 0 16px rgba(139,92,246,0.4)" : "none";
                                    }}
                                >
                                    <ArrowIcon />
                                </button>
                            )}
                        </div>
                        <QuestionsLeftNote questionsLeft={questionsLeft} />
                    </div>
                </div>
            </main>
        </div>
    )
}


export default Conversations