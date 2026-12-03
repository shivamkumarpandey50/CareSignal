# Build context is the repo root (see docker-compose.yml), because the lockfile lives there.
FROM node:22-alpine
# Keep pnpm in a shared folder so the non-root `node` user does not re-download it at startup.
ENV COREPACK_HOME=/opt/corepack \
    PRISMA_HIDE_UPDATE_MESSAGE=1
RUN corepack enable
WORKDIR /repo

# 1. Install dependencies first. This layer is cached until a package.json or the lockfile changes,
#    so editing source code does not re-download every package.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
RUN corepack install \
 && chmod -R a+rX /opt/corepack \
 && pnpm install --frozen-lockfile --filter @caresignal/api

# 2. Copy the source, generate the Prisma client and compile TypeScript.
#    `prisma generate` reads the config, which needs a DATABASE_URL; no database is contacted.
COPY apps/api apps/api
WORKDIR /repo/apps/api
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm db:generate \
 && pnpm build \
 && chmod +x docker-entrypoint.sh

# The Prisma CLI and tsx (dev dependencies) stay in the image: the entrypoint uses them
# to run migrations and the seed. A production image would split these into a separate job.
USER node
EXPOSE 4000
ENTRYPOINT ["./docker-entrypoint.sh"]
