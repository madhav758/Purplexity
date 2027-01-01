// Bun bundler plugin: swaps the hardcoded production BACKEND_URL in frontend/config.ts for the local one.
import type { BunPlugin } from "bun";
export default {
  name: "verify-backend-url",
  setup(build) {
    build.onLoad({ filter: /\/frontend\/config\.ts$/ }, async ({ path }) => {
      const src = await Bun.file(path).text();
      const out = src.replace(/(BACKEND_URL\s*=\s*)["'`][^"'`]*["'`]/, `$1${JSON.stringify(process.env.VERIFY_BACKEND_URL)}`);
      if (out === src) throw new Error("verify-purplexity: BACKEND_URL literal not found in frontend/config.ts");
      return { contents: out, loader: "ts" };
    });
  },
} satisfies BunPlugin;
