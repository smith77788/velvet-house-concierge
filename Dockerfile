# Trump Curves Mini App — Railway deploy (standard Node SSR server).
#
# Two stages. The build stage installs every dependency with bun and builds
# the app; Nitro bundles all JavaScript it needs into dist/server. The runtime
# stage gets only that output plus the two native modules the bundle loads
# from disk at run time (sharp for photos, onnxruntime-node for photo
# upscaling). Dev tools (vite, wrangler/miniflare, typescript, eslint, the
# Windows/macOS onnx binaries) never reach the deployed image: it is several
# times smaller, so Railway uploads, deploys and rolls back faster and fails
# less often on the image upload.

# ---------- build ----------
FROM node:20-slim AS build
WORKDIR /app
RUN npm install -g bun@1

# Install dependencies (cached layer)
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile

# Build the app (client assets + Nitro node-server bundle in dist/)
COPY . .
# Public site address for canonical links, sitemap and link previews. Vite
# bakes VITE_* values in at build time, so Railway must pass it to the build:
# a service variable named in an ARG is handed to `docker build` automatically.
ARG VITE_SITE_URL
RUN bun run build

# Native modules the server bundle requires by name at run time (see
# dist/server: sharp loads @img/sharp-<platform>/sharp.node, photo-enhance.ts
# loads onnxruntime-node). Only the Linux binaries for this image's
# architecture are kept; onnxruntime-node ships every OS (~250 MB).
RUN set -eu; \
  mkdir -p /runtime/node_modules/@img /runtime/node_modules/onnxruntime-node/bin/napi-v6/linux; \
  for d in node_modules/@img/sharp-linux-* node_modules/@img/sharp-libvips-linux-*; do \
    [ -d "$d" ] && cp -r "$d" /runtime/node_modules/@img/; \
  done; \
  cp -r node_modules/onnxruntime-common /runtime/node_modules/; \
  cp -r node_modules/onnxruntime-node/package.json node_modules/onnxruntime-node/dist \
    node_modules/onnxruntime-node/lib /runtime/node_modules/onnxruntime-node/; \
  arch="$(node -p process.arch)"; \
  cp -r "node_modules/onnxruntime-node/bin/napi-v6/linux/$arch" \
    /runtime/node_modules/onnxruntime-node/bin/napi-v6/linux/; \
  cp -r dist models scripts /runtime/; \
  cp package.json /runtime/

# ---------- runtime ----------
FROM node:20-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# Fonts for server-side SVG rendering (sharp/libvips): the branded system-card
# pictures draw their titles as text, and node:20-slim ships no fonts, so the
# text would render as tofu boxes. DejaVu Serif covers Latin + Cyrillic.
RUN apt-get update \
  && apt-get install -y --no-install-recommends fonts-dejavu-core fontconfig \
  && fc-cache -f \
  && rm -rf /var/lib/apt/lists/*
# Two server processes by default: pages keep being served while the other
# process is busy (a heavy render, a background job in the leader) or is
# being restarted after a crash. Raise it with a Railway variable
# (WEB_CONCURRENCY=4, or "auto" = one per core, at most 8); each process
# takes ~250–350 MB of memory and up to 5 database connections.
ENV WEB_CONCURRENCY=2
COPY --from=build /runtime/ /app/
# Railway provides $PORT; Nitro's node-server honours it. EXPOSE is informational.
EXPOSE 3000
# scripts/cluster.mjs runs WEB_CONCURRENCY server processes (see above);
# with WEB_CONCURRENCY=1 it is the single process it always was.
CMD ["node", "scripts/cluster.mjs"]
