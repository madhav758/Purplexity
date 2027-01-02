import { prisma } from "./db";
import type { Prisma } from "./generated/prisma/client";

// How many questions each user can ask per day. Days start at midnight UTC.
const QUESTIONS_PER_DAY = 5;

const DAY_MS = 24 * 60 * 60 * 1000;
// A running question counts only while its hold is renewed, so one cut off by a crash stops counting.
const HOLD_MS = 30_000;
const RENEW_MS = 10_000;

export type QuestionKey = { userId: string; conversationId: string; questionId: string };

type Database = Prisma.TransactionClient;

function today() {
    const start = Math.floor(Date.now() / DAY_MS) * DAY_MS;
    return { start: new Date(start), end: new Date(start + DAY_MS) };
}

export async function questionsLeft(userId: string, db: Database = prisma) {
    const { start, end } = today();
    const asked = await db.askedQuestion.count({
        where: {
            userId,
            askedAt: { gte: start, lt: end },
            OR: [{ heldUntil: null }, { heldUntil: { gt: new Date(Date.now()) } }],
        },
    });
    return { left: Math.max(0, QUESTIONS_PER_DAY - asked), limit: QUESTIONS_PER_DAY, resetsAt: end };
}

type Start =
    | { status: "started"; askedAt: Date }
    | { status: "taken" }
    | { status: "noneLeft"; questionsLeft: Awaited<ReturnType<typeof questionsLeft>> };

// Counts a question before it is answered. "taken" means the same question is running or already answered.
export async function startQuestion(key: QuestionKey): Promise<Start> {
    return prisma.$transaction(async (tx) => {
        // One question at a time per user, so several sent at once cannot all take the last place.
        await tx.$executeRaw`SELECT 1 FROM "User" WHERE id = ${key.userId} FOR NO KEY UPDATE`;
        const existing = await tx.askedQuestion.findUnique({ where: { userId_conversationId_questionId: key } });
        if (existing && isTaken(existing)) return { status: "taken" };
        const remaining = await questionsLeft(key.userId, tx);
        if (remaining.left === 0) return { status: "noneLeft", questionsLeft: remaining };

        const askedAt = new Date(Date.now());
        const held = { askedAt, heldUntil: new Date(askedAt.getTime() + HOLD_MS) };
        await tx.askedQuestion.upsert({
            where: { userId_conversationId_questionId: key },
            create: { ...key, ...held },
            update: held,
        });
        return { status: "started", askedAt };
    });
}

const isTaken = ({ heldUntil }: { heldUntil: Date | null }) => !heldUntil || heldUntil.getTime() > Date.now();

// Renews a running question's hold until the returned function is called.
export function holdQuestion(key: QuestionKey, askedAt: Date): () => void {
    const timer = setInterval(() => {
        prisma.askedQuestion.updateMany({
            where: { ...key, askedAt, heldUntil: { not: null } },
            data: { heldUntil: new Date(Date.now() + HOLD_MS) },
        }).catch((error) => console.error("Renewing a question's hold failed:", error));
    }, RENEW_MS);
    return () => clearInterval(timer);
}

// A completed or stopped answer counts for good. A failed one does not count.
// Call it in the transaction that saves the answer, so that the two always agree.
export async function settleQuestion(tx: Database, key: QuestionKey, askedAt: Date, counts: boolean) {
    if (counts) {
        await tx.askedQuestion.upsert({
            where: { userId_conversationId_questionId: key },
            create: { ...key, askedAt, heldUntil: null },
            update: { heldUntil: null },
        });
    } else {
        // Only this attempt's row: a retry may have replaced it.
        await tx.askedQuestion.deleteMany({ where: { ...key, askedAt, heldUntil: { not: null } } });
    }
}

// Waits for a taken question to stop running. Resolves to whether it was answered.
export async function waitUntilAnswered(key: QuestionKey): Promise<boolean> {
    while (true) {
        const question = await prisma.askedQuestion.findUnique({ where: { userId_conversationId_questionId: key } });
        if (!question || !isTaken(question)) return false;
        if (!question.heldUntil) return true;
        await Bun.sleep(300);
    }
}
