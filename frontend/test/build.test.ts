import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const outdir = mkdtempSync(path.join(tmpdir(), "purplexity-build-"));

beforeAll(() => {
    const build = Bun.spawnSync([process.execPath, "build.ts", `--outdir=${outdir}`], { cwd: path.join(import.meta.dir, "..") });
    if (!build.success) throw new Error(`The build failed: ${build.stderr}`);
});
afterAll(() => rmSync(outdir, { recursive: true, force: true }));

// The host serves index.html for every page address, and also for a missing file. A browser then gets HTML
// where it expects JavaScript, and the page stays blank.
test.each(["/", "/auth", "/conversation/some-id"])("refreshing %s loads the app's files", (page) => {
    const html = readFileSync(path.join(outdir, "index.html"), "utf8");
    const files = [...html.matchAll(/<(?:script|link)[^>]*\s(?:src|href)="([^"]+)"/g)]
        .map(([, address]) => new URL(address!, `https://app.test${page}`))
        .filter(({ origin }) => origin === "https://app.test")
        .map(({ pathname }) => pathname);

    expect(files.some((file) => file.endsWith(".js"))).toBe(true);
    expect(files.filter((file) => !existsSync(path.join(outdir, file)))).toEqual([]);
});

type Route = { handle?: string; src?: string; headers?: Record<string, string>; continue?: boolean };

// This models how Vercel applies the routes in vercel.json. It does not test Vercel itself.
function cacheControl(address: string) {
    const { routes }: { routes: Route[] } = JSON.parse(readFileSync(path.join(import.meta.dir, "../vercel.json"), "utf8"));
    let header = "public, max-age=0, must-revalidate";
    for (const route of routes) {
        if (route.handle === "filesystem") {
            if (existsSync(path.join(outdir, address))) break;
        } else if (new RegExp(`^${route.src}$`).test(address)) {
            header = route.headers?.["Cache-Control"] ?? header;
            if (!route.continue) break;
        }
    }
    return header;
}

test("the browser keeps its copy of every built .js and .css file", () => {
    const files = readdirSync(outdir, { recursive: true, encoding: "utf8" }).filter((file) => /\.(js|css)$/.test(file));

    expect(files.some((file) => file.endsWith(".js"))).toBe(true);
    expect(files.some((file) => file.endsWith(".css"))).toBe(true);
    expect(files.filter((file) => cacheControl(`/${file}`) !== "public, max-age=31536000, immutable")).toEqual([]);
});

test.each(["/", "/conversation/some-id", "/index.html", "/chunk-zzzzzzzz.js"])("the browser rechecks %s on every load", (address) => {
    expect(cacheControl(address)).toBe("public, max-age=0, must-revalidate");
});
