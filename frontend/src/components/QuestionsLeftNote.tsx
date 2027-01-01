import { noneLeftMessage, type QuestionsLeft } from "@/lib/questionsLeft";

export function QuestionsLeftNote({ questionsLeft }: { questionsLeft: QuestionsLeft | null }) {
    if (!questionsLeft) return null;
    const { left, limit } = questionsLeft;
    return (
        <p id="questions-left" className="mt-2 mb-0 text-center text-xs"
            style={{ color: left === 0 ? "hsl(35 90% 70%)" : "hsl(240 5% 58%)" }}>
            {left === 0 ? noneLeftMessage(questionsLeft) : `${left} of ${limit} questions left today`}
        </p>
    );
}
