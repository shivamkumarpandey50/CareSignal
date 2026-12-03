# Build context is the repo root (see docker-compose.yml), because the lockfile lives there.

# ─── Stage 1: install and build ─────────────────────────
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @caresignal/web

COPY apps/web apps/web
# No API URL is baked in: the browser only calls this Next.js server, which reads
# API_INTERNAL_URL at run time (see docker-compose.yml).
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @caresignal/web build

# ─── Stage 2: small runtime image ───────────────────────
# Only the standalone server and static files are copied; no source code and no dev dependencies.
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static

USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
