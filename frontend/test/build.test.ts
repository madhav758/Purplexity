import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
