# Velvet House Mini App — Railway deploy (standard Node SSR server).
# Build with bun (fast, uses bun.lock), run the Nitro node-server output with Node.
FROM node:20-slim AS base
WORKDIR /app
RUN npm install -g bun@1

# Install dependencies (cached layer)
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile || bun install

# Build the app (client assets + Nitro node-server bundle in dist/)
COPY . .
# Public site address for canonical links, sitemap and link previews. Vite
# bakes VITE_* values in at build time, so Railway must pass it to the build:
# a service variable named in an ARG is handed to `docker build` automatically.
ARG VITE_SITE_URL
RUN bun run build

ENV NODE_ENV=production
# Railway provides $PORT; Nitro's node-server honours it. EXPOSE is informational.
EXPOSE 3000
CMD ["node", "dist/server/index.mjs"]
