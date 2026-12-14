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
const DAY_CACHE = "public, max-age=86400, stale-while-revalidate=604800";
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
  // The other fixed-name pictures in public/ (old icon paths, the link
  // preview, promo and bot pictures) get the same day: without it a guest
  // re-checked each one across the ocean on every visit.
  routeRules: Object.fromEntries(
    [
      "/brand/**",
      "/favicon-32.png",
      "/apple-touch-icon.png",
      "/og.jpg",
      "/promo/**",
      "/bot-ui/**",
    ].map((route) => [route, { headers: { "cache-control": DAY_CACHE } }]),
  ),
};

// Server-function files declare zod schemas at module level. In the browser
// their validators are stripped, but the schema constants stay, because zod
// calls look side-effectful to the bundler; that put ~130 KB of zod into the
// first page load. Building a zod schema has no side effects, so client
// builds mark those calls pure and unused schemas drop out.
const ZOD_CALL = /(?<![\w$.])z\.(?=\w+\()/g;
const DERIVED_SCHEMA =
  /^((?:export )?const [\w$]+ = )(?=[\w$]+\.(?:extend|merge|pick|omit|partial)\()/gm;
const pureZodSchemas = {
  name: "pure-zod-schemas",
  enforce: "post" as const,
  applyToEnvironment: (environment: { name: string }) => environment.name === "client",
  transform(code: string, id: string) {
    if (!id.includes("/src/") || !/from ["']zod["']/.test(code)) return null;
    return {
      code: code
        .replace(ZOD_CALL, "/* @__PURE__ */ z.")
        .replace(DERIVED_SCHEMA, "$1/* @__PURE__ */ "),
      map: null,
    };
  },
};

export default defineConfig({
  // TanStack Start owns the document shell and injects the hashed hydration
  // entry from its manifest. Keep the client entry explicit so Vite can build
  // without a root index.html fallback that would expose /src/client.tsx.
  vite: {
    plugins: [pureZodSchemas],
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
            // Icons only. vaul (the filter sheet) and sonner (toasts) load on
            // demand; grouping them here put them into every first paint.
            if (normalized.includes("/node_modules/lucide-react/")) return "vendor-ui";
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
