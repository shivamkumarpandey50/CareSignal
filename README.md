# CareSignal

Turns hospital patient data and discharge notes into risk scores and **tiered alerts** for care teams,
without flooding doctors with alerts.

> All data in this project is **synthetic**. No real patient information is used or stored.

**Status:** Milestone 4 of 8. Monorepo, Docker, schema and seed (M1); auth, roles, patients API
and audit log (M2); note upload and AI extraction pipeline (M3); rule-based risk engine (M4) are done.
The full README (architecture diagram, design decisions, demo script) comes in milestone 8.

## Stack

| Area | Choice |
|---|---|
| API | NestJS 12, TypeScript |
| Web | Next.js 16 (App Router), Tailwind CSS 4 |
| Database | PostgreSQL 17 + Prisma 7 |
| Jobs | Redis + BullMQ |
| LLM | Gemini, OpenAI or a Mock (`LLM_PROVIDER`), output checked with Zod |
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
| POST | `/notes` | ADMIN, COORDINATOR | JSON `{ patientId, text }`; returns **202** and a `statusUrl` |
| POST | `/notes/upload` | ADMIN, COORDINATOR | multipart `file` (.txt or .pdf, max 2 MB) + `patientId` |
| GET | `/notes?patientId=&status=` | any | audited |
| GET | `/notes/:id` | any | status, extracted data, last error; audited |
| POST | `/notes/:id/reprocess` | ADMIN | only for NEEDS_REVIEW or FAILED notes |
| POST | `/patients/:id/risk/recalculate` | ADMIN, DOCTOR | queues a new score; returns **202** |
| POST | `/risk/recalculate-all` | ADMIN | queues every patient (after rules change, or for the demo) |

Every error has the same shape:
`{ statusCode, error, message, path, timestamp, requestId }`.

## Note pipeline (M3)

1. `POST /notes` saves the note as `PENDING` (the same text for the same patient is not saved twice)
   and puts a job on the BullMQ `notes` queue (job id = note id).
2. The worker claims the note (`PROCESSING`, with a 5 minute lease) and **masks** names, MRNs, phones
   and emails as tokens like `[PATIENT_NAME_1]` before anything is sent to the LLM.
3. The LLM answer is checked with Zod. Invalid answer: one retry with the error in the prompt,
   then `NEEDS_REVIEW`. Network or provider error: BullMQ retries 3 times, then `FAILED`.
4. Valid answer: vitals and the follow-up date are saved in one transaction, note becomes `PROCESSED`.
5. A recovery sweep re-queues notes that were saved but never queued (for example Redis was down).

Use `LLM_PROVIDER=mock` to run without an API key.

## Risk engine (M4)

- `risk-engine.ts` is a **pure function**: `calculateRisk(input, config)` returns
  `{ score, tier, factors }`. No database, no clock, so it is fully unit tested.
- All weights and limits are in `risk.config.ts`; its `version` is saved with every score.
- Rules: low SpO2, fast breathing, low/high BP, fast heart rate, fever, high glucose, age,
  several chronic conditions, admissions in the last 30 days, overdue follow-ups, red flags from the note.
- Tiers: score 0-3 LOW, 4-6 MEDIUM, 7+ HIGH.
- After a note is processed, a separate `risk` queue job scores the patient. The new
  `RiskAssessment` and the copy on the patient row are saved in one transaction, and an older
  score can never overwrite a newer one.

> These rules are a simplified demo, not a clinically validated score.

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
      modules/         auth, users, audit, patients, encounters, notes, masking, llm, risk
    test/              e2e tests
  web/                 Next.js dashboard
docker-compose.yml     postgres, redis, api, web
```
