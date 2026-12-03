# CareSignal

Turns hospital patient data and discharge notes into risk scores and **tiered alerts** for care teams,
without flooding doctors with alerts.

> All data in this project is **synthetic**. No real patient information is used or stored.

**Status:** Milestone 7 of 8. Monorepo, Docker, schema and seed (M1); auth, roles, patients API
and audit log (M2); note upload and AI extraction pipeline (M3); rule-based risk engine (M4);
tiered alerts with email, digest and live updates (M5); read-only AI assistant (M6);
Next.js dashboard (M7) are done.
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
| GET | `/alerts?view=active&tier=&patientId=` | any | views: active, snoozed, resolved, all; HIGH first; audited |
| GET | `/alerts/stream` | any | Server-Sent Events: `alert.created`, `alert.updated` |
| POST | `/alerts/:id/acknowledge` | any | OPEN or SNOOZED only, else 409 |
| POST | `/alerts/:id/snooze` | any | `{ minutes }` 15 to 10080 |
| POST | `/alerts/:id/resolve` | any | |
| POST | `/alerts/digest/send` | ADMIN | send the MEDIUM digest now |
| POST | `/assistant/ask` | ADMIN, DOCTOR | `{ question }`; 10 per minute per user |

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

## Alerts (M5)

| Tier | What happens |
|---|---|
| HIGH | alert + email right away (queued, retried) |
| MEDIUM | alert + one daily digest email (`DIGEST_CRON`, default 08:00 Asia/Kolkata) |
| LOW | no alert; shown on the dashboard only |

- **No flooding:** one alert stream per patient (`dedupeKey = <patientId>:risk`). While an alert is
  active, new scores add nothing. After it is resolved, the same alert is not raised again for
  `ALERT_COOLDOWN_HOURS` (24). MEDIUM -> HIGH is an escalation and always gets through.
- The alert is saved in the same transaction as the risk assessment; a Postgres advisory lock stops
  two jobs from creating the same alert at the same moment.
- Emails never contain patient names or MRNs, only a link to the app. With `MAIL_TRANSPORT=console`
  emails are printed in the api log instead of being sent.
- Live updates use Server-Sent Events with the normal Bearer token (read with `fetch`, not `EventSource`).

## AI assistant (M6)

Ask questions like *"Which high risk patients missed their follow-up?"* or
*"Why is the top high risk patient high risk?"*. The model answers by calling our tools:

| Tool | What it reads |
|---|---|
| `list_patients` | patients by risk score, optional tier |
| `find_overdue_high_risk_patients` | HIGH risk + a follow-up past its due date |
| `get_patient_risk` | one patient: score, factors, latest vitals, next follow-up |
| `list_open_alerts` | alerts that still need attention |
| `get_alert_summary` | counts only |

Safety is in code, not only in the prompt:
- **Read-only:** only read tools exist, and each runs in a Postgres `READ ONLY` transaction.
- **No identities to the model:** patients are `PATIENT_1`, `PATIENT_2`...; names, MRNs and ids never
  leave our system. The doctor gets the real names back, and that read is audited.
- **Untrusted model output:** tool arguments are checked with Zod (strict); unknown tools are refused;
  at most 5 steps per question.
- Works with Gemini, OpenAI or the offline mock (`LLM_PROVIDER`).

## Dashboard (M7)

| Page | What it shows | Who |
|---|---|---|
| `/` Overview | alert and risk counts, newest HIGH alerts, highest risk patients | all |
| `/patients` | search by name or MRN, filter by tier, highest risk first | all |
| `/patients/:id` | why this score (factors), latest vitals, follow-up, timeline, "Recalculate risk" | all (recalculate: ADMIN, DOCTOR) |
| `/alerts` | live board: acknowledge, snooze, resolve; opens the alert from an email link | all |
| `/notes` | recent notes; paste or upload a note and watch it being processed | all (upload: ADMIN, COORDINATOR) |
| `/assistant` | ask questions, see the tools it used and links to patients | ADMIN, DOCTOR |

**How login works (Backend-for-Frontend):**
- The browser never holds the JWT in JavaScript. `/api/auth/login` on the Next.js server calls the
  api and stores the token in an **httpOnly** cookie (`SameSite=Lax`, `Secure` on https).
- Server pages read the cookie and call the api directly. Client components call
  `/api/backend/...`, a small proxy that adds `Authorization: Bearer <token>` and forwards the request
  (including the SSE stream). POST requests from another origin are refused (CSRF check).
- `src/proxy.ts` sends users without a valid cookie to `/login`. The api still checks every request;
  hiding a menu item is only for a clean UI.
- The api trusts `X-Forwarded-For` only from loopback and private networks, so login rate limits and
  the audit log see the real user IP, not the web server's.

After `pnpm db:seed`, patients without notes are queued for scoring at once; patients with a note
are scored after the note is processed. Start the api so its workers can do this.

## Tests

```bash
pnpm --filter @caresignal/api test        # unit tests
pnpm --filter @caresignal/api test:e2e    # e2e, needs `pnpm infra:up` and `pnpm db:seed`
pnpm --filter @caresignal/api typecheck
pnpm --filter @caresignal/web build       # also typechecks the web app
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
      modules/         auth, users, audit, patients, encounters, notes, masking, llm, risk, alerts, mail, assistant
    test/              e2e tests
  web/                 Next.js dashboard
    src/
      app/(app)/       pages behind login (overview, patients, alerts, notes, assistant)
      app/api/         login/logout routes and the /api/backend proxy
      app/login/       login page
      components/      nav, badges, small UI pieces, patient picker
      lib/             server and client API helpers, SSE reader, types, formatting
      proxy.ts         redirects to /login when the cookie is missing or expired
docker-compose.yml     postgres, redis, api, web
```
