// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
// @cloudflare/vite-plugin builds from this — wrangler.jsonc main alone is insufficient.
// Self-hosted deploy (Railway) — build a standard Node server instead of the
// Cloudflare Worker bundle. Nitro's "node-server" preset emits a Node entry
// that listens on $PORT and serves the client assets.
//
// Declared separately: the Lovable config types only list a subset of Nitro's
// options, but forwards the whole object to Nitro (so `plugins` does apply).
const nitro = {
  preset: "node-server",
  // Nitro v3 server plugin: launches the Telegram bot at container boot,
  // regardless of whether/when the SSR entry is evaluated. See the file.
  plugins: ["./src/nitro/start-bot.ts"],
  // Pre-compress JS/CSS at build time (.br and .gz next to each file); the
  // server picks the one the browser accepts. ~600 KB of JS becomes ~150 KB.
  compressPublicAssets: { gzip: true, brotli: true },
  // Logos and icons have fixed names (not hashed like /assets), so without a
  // header every Mini App launch re-checks them, including the 144 KB splash
  // logo. A day is long enough to skip that, short enough for a logo change.
  routeRules: {
    "/brand/**": {
      headers: { "cache-control": "public, max-age=86400, stale-while-revalidate=604800" },
    },
  },
};

export default defineConfig({
  // TanStack Start owns the document shell and injects the hashed hydration
  // entry from its manifest. Keep the client entry explicit so Vite can build
  // without a root index.html fallback that would expose /src/client.tsx.
  vite: {
    build: {
      rollupOptions: {
        input: "src/client.tsx",
        output: {
          // Keep the initial Mini App shell small. These dependencies are
          // shared by many routes and otherwise end up in the generated
          // client entry, which makes every navigation pay for them again.
          manualChunks(id) {
            const normalized = id.replaceAll("\\", "/");
            if (!normalized.includes("/node_modules/")) return undefined;
            if (
              normalized.includes("/node_modules/react/") ||
              normalized.includes("/node_modules/react-dom/")
            ) {
              return "vendor-react";
            }
            if (
              normalized.includes("/node_modules/@tanstack/react-router/") ||
              normalized.includes("/node_modules/@tanstack/react-query/")
            ) {
              return "vendor-tanstack";
            }
            if (normalized.includes("/node_modules/framer-motion/")) return "vendor-motion";
            if (
              normalized.includes("/node_modules/lucide-react/") ||
              normalized.includes("/node_modules/sonner/") ||
              normalized.includes("/node_modules/vaul/")
            ) {
              return "vendor-ui";
            }
            return undefined;
          },
        },
      },
    },
  },
  tanstackStart: {
    server: { entry: "server" },
  },
  nitro,
});
