// A web page given to the model for an answer. Also declared in frontend/src/lib/answer.ts.
// Citations in the answer, such as [1], use its number.
export type Source = { number: number; url: string; title: string };

// Numbers the search results that are web pages. The model and the user see the same numbers.
export function numberSources<T extends { url: string; title: string }>(results: T[]) {
    return results
        .filter(({ url }) => /^https?:\/\//i.test(url))
        .map((result, i) => ({ number: i + 1, ...result }));
}

// Code between three, two or one backticks.
const CODE = "```[\\s\\S]*?(?:```|$)|``(?:[^`\\n]|`(?!`))+``|`[^`\\n]+`";
// Sources start at 1, so "list[0]" and "[0, 1]" are ordinary text.
const CITATION = "([ \\t]{0,4})\\[([1-9]\\d{0,2}(?:[ \\t]*,[ \\t]*[1-9]\\d{0,2})*)\\]";
// The start of a citation or of inline code, which could still turn out to hold something like a citation.
const UNFINISHED = "``(?:[^`\\n]|`(?!`))*$|`[^`\\n]*$|\\[[\\d, \\t]*$";
const FINISHED_TEXT = new RegExp(`(${CODE})|${CITATION}`, "g");
const ARRIVING_TEXT = new RegExp(`(${CODE})|${CITATION}|${UNFINISHED}`, "g");

// Removes citations that match no source, and writes the rest one by one: "[2, 9]" becomes "[2]". Code is left alone.
// With `complete` false, leaves out an unfinished ending, so that text already shown never has to change.
export function cleanCitations(text: string, sources: Source[], complete = true): string {
    return text.replace(complete ? FINISHED_TEXT : ARRIVING_TEXT, (_, code?: string, space?: string, numbers?: string) => {
        if (code) return code;
        if (!numbers) return "";
        const known = numbers.split(",").map(Number).filter((number) => sources.some((source) => source.number === number));
        return known.length ? space + known.map((number) => `[${number}]`).join("") : "";
    });
}
