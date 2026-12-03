# CareSignal

Turns hospital patient data and discharge notes into risk scores and **tiered alerts** for care teams,
without flooding doctors with alerts.

> All data in this project is **synthetic**. No real patient information is used or stored.

**Status:** Milestone 2 of 8. Monorepo, Docker, schema and seed (M1); auth, roles, patients API
and audit log (M2) are done.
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

## API (so far)

Every route needs `Authorization: Bearer <token>` except the ones marked public.

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/health` | public | database check |
| POST | `/auth/login` | public | 5 attempts / minute / IP |
| GET | `/auth/me` | any | |
| GET | `/users` | ADMIN | |
| GET | `/patients?search=&tier=&page=&pageSize=` | any | audited: one row per patient shown |
| GET | `/patients/:id` | any | summary, latest risk and vitals; audited |
| GET | `/patients/:id/timeline` | any | encounters, notes, vitals, risk, follow-ups; audited |
| POST | `/patients` | ADMIN, COORDINATOR | |
| GET | `/patients/:patientId/encounters` | any | audited |
| POST | `/patients/:patientId/encounters` | ADMIN, COORDINATOR | |

Every error has the same shape:
`{ statusCode, error, message, path, timestamp, requestId }`.

## Tests

```bash
pnpm --filter @caresignal/api test        # unit tests
pnpm --filter @caresignal/api test:e2e    # e2e, needs `pnpm infra:up` and `pnpm db:seed`
pnpm --filter @caresignal/api typecheck
```

## Project layout

```
apps/
  api/                 NestJS backend
    prisma/            schema, migrations, seed (+ 15 sample discharge notes)
    src/
      config/          env validation (Zod)
      prisma/          PrismaService (one shared connection pool)
      health/          GET /health
      common/          error filter, guards, decorators, request logger, pagination
      modules/         auth, users, audit, patients, encounters
    test/              e2e tests
  web/                 Next.js dashboard
docker-compose.yml     postgres, redis, api, web
```
