# CareSignal

Turns hospital patient data and discharge notes into risk scores and **tiered alerts** for care teams,
without flooding doctors with alerts.

> All data in this project is **synthetic**. No real patient information is used or stored.

**Status:** Milestone 1 of 8. Monorepo, Docker Compose, Prisma schema, migrations and seed are done.
The full README (architecture diagram, design decisions, demo script) comes in milestone 8.

## Stack

| Area | Choice |
|---|---|
| API | NestJS 12, TypeScript |
| Web | Next.js 16 (App Router), Tailwind CSS 4 |
| Database | PostgreSQL 17 + Prisma 7 |
| Jobs | Redis + BullMQ (from M3) |
| Monorepo | pnpm workspaces |

## Run everything (one command)

Needs Docker Desktop.

```bash
docker compose up --build
```

- Web: http://localhost:3000
- API health: http://localhost:4000/health

On first start the api container applies migrations and seeds the empty database.
Restarting the stack keeps your data.

## Run locally for development

Needs Node 22 and pnpm (`corepack enable pnpm`).

```bash
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
pnpm install
pnpm infra:up                 # only Postgres + Redis in Docker
pnpm db:generate              # generate the Prisma client
pnpm db:migrate               # apply migrations
pnpm db:seed                  # wipe and re-seed synthetic data
pnpm dev                      # api on :4000, web on :3000
```

Demo logins (password from `SEED_USER_PASSWORD`, default `Demo@12345`):
`admin@caresignal.test`, `doctor@caresignal.test`, `coordinator@caresignal.test`.

## Project layout

```
apps/
  api/                 NestJS backend
    prisma/            schema, migrations, seed (+ 15 sample discharge notes)
    src/
      config/          env validation (Zod)
      prisma/          PrismaService (one shared connection pool)
      health/          GET /health
      common/          shared helpers (filters, guards… from M2)
      modules/         feature modules (from M2)
  web/                 Next.js dashboard
docker-compose.yml     postgres, redis, api, web
```
