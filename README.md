# CareSignal

[![CI](https://github.com/shivamkumarpandey50/CareSignal/actions/workflows/ci.yml/badge.svg)](https://github.com/shivamkumarpandey50/CareSignal/actions/workflows/ci.yml)

Turns hospital patient data and discharge notes into **explainable risk scores** and **tiered alerts**
for care teams, without flooding doctors with alerts.

> All data in this project is **synthetic**. No real patient information is used or stored.
> The risk rules are a simplified demo, not a clinically validated score.

**The problem:** after discharge, some patients get worse at home and come back to hospital. The
warning signs are often already written in the discharge note (low oxygen, missed medicines, lives
alone), but nobody reads every note again. And when a system *does* raise alerts, it raises so many
that people stop reading them (alert fatigue).

**What CareSignal does:**
1. Reads discharge notes with an LLM (names masked first) and turns them into checked, structured data.
2. Scores every patient with transparent rules: each point in the score has a reason you can read.
3. Raises **one** alert per patient, at the right level: HIGH is emailed now, MEDIUM goes into a
   daily digest, LOW stays on the dashboard. No repeats, a cooldown after resolving.
4. Gives the care team a live dashboard and a read-only AI assistant ("Which high risk patients
   missed their follow-up?").
5. Imports patients, conditions, admissions and vitals from other hospital systems as **FHIR R4**
   bundles, and scores the imported patients straight away.

60-second walkthrough: [docs/DEMO.md](docs/DEMO.md). Free deployment: [Render + Neon, no card](docs/DEPLOY-RENDER.md) or [one Oracle Cloud server](docs/DEPLOY.md).

## Contents

- [Architecture](#architecture)
- [How a note becomes an alert](#how-a-note-becomes-an-alert)
- [FHIR R4 import](#fhir-r4-import)
- [Key design decisions](#key-design-decisions)
- [Security and privacy](#security-and-privacy)
- [Run it](#run-it)
- [Dashboard](#dashboard)
- [API](#api)
- [Tests and CI](#tests-and-ci)
- [Project layout](#project-layout)
- [Limits and next steps](#limits-and-next-steps)

## Architecture

```mermaid
flowchart LR
    Browser["Browser<br/>(no token in JS)"]

    subgraph Web["Next.js 16 web app"]
        Pages["Server pages"]
        BFF["/api/backend proxy<br/>cookie → Bearer"]
    end

    subgraph API["NestJS 12 API"]
        REST["REST + SSE<br/>guards, audit"]
        Workers["BullMQ workers<br/>notes · risk · alerts"]
        Engine["Risk engine<br/>pure function"]
        Mask["Masking"]
    end

    PG[("PostgreSQL 17<br/>Prisma 7")]
    Redis[("Redis<br/>queues")]
    LLM["LLM<br/>Gemini · OpenAI · Ollama · Mock"]
    Mail["Email<br/>console or SMTP"]
    EHR["Other systems (EHR)<br/>FHIR R4 bundle"]

    Browser -- "httpOnly cookie" --> Pages
    Browser -- "fetch + SSE" --> BFF
    Pages -- Bearer --> REST
    BFF -- Bearer --> REST
    EHR -- "POST /fhir/import" --> REST
    REST --> PG
    REST -- "add job" --> Redis
    Redis --> Workers
    Workers --> Mask --> LLM
    Workers --> Engine
    Workers --> PG
    Workers --> Mail
```

| Part | Choice | Why |
|---|---|---|
| API | NestJS 12, TypeScript | modules, guards and DI keep auth, audit and roles in one place |
| Web | Next.js 16 (App Router), Tailwind 4 | server pages read data with the user's token; small client parts for live views |
| Database | PostgreSQL 17 + Prisma 7 | relational data, transactions, advisory locks, `READ ONLY` transactions |
| Jobs | Redis + BullMQ | slow LLM calls and emails never block a request; retries with backoff |
| LLM | Gemini, OpenAI, local Ollama or offline Mock | one interface (`LlmProvider`); the Mock makes tests and demos free and repeatable; Ollama keeps all text on your machine |
| Validation | Zod (env, LLM output, tool arguments), class-validator (HTTP DTOs) | nothing from outside is trusted |

## How a note becomes an alert

```mermaid
sequenceDiagram
    autonumber
    actor C as Coordinator
    participant API
    participant Q as Redis queues
    participant W as Workers
    participant L as LLM
    participant DB as Postgres
    actor D as Doctor

    C->>API: POST /notes (text or .pdf)
    API->>DB: save note PENDING (same text twice = same note)
    API->>Q: job "extract-note"
    API-->>C: 202 Accepted + statusUrl
    Q->>W: extract-note
    W->>W: mask name, MRN, phone, email
    W->>L: masked text + JSON schema
    L-->>W: JSON
    W->>W: Zod check (1 retry, then NEEDS_REVIEW)
    W->>DB: vitals + follow-up + PROCESSED (one transaction)
    W->>Q: job "assess-patient"
    Q->>W: assess-patient
    W->>W: calculateRisk() → score, tier, factors
    W->>DB: assessment + patient score + alert decision (one transaction, advisory lock)
    W-->>D: SSE "alert.created" (dashboard updates live)
    W->>Q: HIGH → job "notify-high"
    Q->>W: notify-high
    W-->>D: email with a link only, no patient details
```

### Alert life cycle

```mermaid
stateDiagram-v2
    [*] --> OPEN: score reaches MEDIUM or HIGH
    OPEN --> ACKNOWLEDGED: acknowledge
    OPEN --> SNOOZED: snooze 15 min to 7 days
    ACKNOWLEDGED --> SNOOZED: snooze
    SNOOZED --> ACKNOWLEDGED: acknowledge
    SNOOZED --> SNOOZED: snooze again
    OPEN --> RESOLVED: resolve
    ACKNOWLEDGED --> RESOLVED: resolve
    SNOOZED --> RESOLVED: resolve
    RESOLVED --> [*]
    note right of RESOLVED
        Same patient again within 24 h: no new alert (cooldown)
        MEDIUM → HIGH: always a new alert (escalation)
    end note
```

A snoozed alert whose time is over shows up in the "active" view again. Any other change returns
**409 Conflict**: the status check and the update are one SQL statement, so two people clicking at
once cannot both win.

## FHIR R4 import

[FHIR](https://hl7.org/fhir/R4/) is the standard format hospitals use to exchange patient data.
`POST /fhir/import` takes a **Bundle** (`collection`, `transaction`, `batch` or `searchset`) as
`application/json` or `application/fhir+json`, at most 5 MB and 1000 entries.

| FHIR resource | Becomes | How |
|---|---|---|
| `Patient` | Patient | matched by the identifier with type `MR` (the MRN); name, age from `birthDate`, sex, phone |
| `Condition` | chronic condition | SNOMED CT or ICD-10 code (`E11.9` → `DIABETES_T2`); active conditions only |
| `Encounter` | encounter | `class` IMP / EMER / AMB → inpatient / emergency / outpatient; `period` → admitted / discharged |
| `Observation` | vital | LOINC code (SpO2, BP panel split into systolic and diastolic, heart rate, respiratory rate, temperature, glucose); °F → °C and mmol/L → mg/dL; values outside the plausible range are refused |

Every other resource, and anything that cannot be mapped safely (unknown code, unknown unit, a date
in the future, a `preliminary` result, a resolved condition), is **skipped and listed in the report
with the reason**. The importer never guesses.

How it works:
1. **Zod checks the envelope.** Not a Bundle → `400` with the reasons. Each resource is then checked
   on its own, so one bad resource is reported instead of failing the whole file.
2. **A pure mapper** (`fhir-mapper.ts`) turns the bundle into a plan of plain objects. References work
   as `Patient/<id>`, `urn:uuid:...` or a full URL, wherever the Patient sits in the bundle.
3. **One transaction saves the plan**, all of it or nothing, with one audit row per patient (counts
   only, no clinical values). A per-MRN advisory lock stops two parallel imports creating the same patient.
4. **Idempotent:** each encounter and vital stores `externalId` (`fhir:Observation/obs-1`, unique).
   A re-import uses `INSERT ... ON CONFLICT DO NOTHING` and creates nothing.
5. **After commit**, a risk assessment is queued for each patient whose data changed (none on a re-import).

```bash
# Try it: download the synthetic sample bundle, then import it (as ADMIN or COORDINATOR)
curl -H "Authorization: Bearer $TOKEN" localhost:4000/fhir/sample-bundle > bundle.json
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/fhir+json" \
     --data-binary @bundle.json localhost:4000/fhir/import
```

The report says what happened, for example:
`patients 2 new · encounters 2 new · vitals 6 new · 3 skipped · 2 risk scores queued`.
Or use the **FHIR import** page in the dashboard.

## Key design decisions

| Decision | Why | Trade-off |
|---|---|---|
| **Rules engine, not an ML model, for the score** | every point has a reason a doctor can check ("SpO2 89% (below 92%) +3"); weights live in one config file with a version saved on each score | less accurate than a trained model; the weights are not clinically validated |
| **LLM only extracts, never decides** | the model turns free text into data; Zod checks it; the deterministic engine decides the risk | needs a good schema; free-text nuance outside the schema is lost |
| **202 + queue for notes** | LLM calls take seconds and can fail; the request returns at once and the job retries with backoff | the UI must poll for the result |
| **Side effects only after commit** | SSE events and emails are sent after the transaction commits, so nobody is told about data that was rolled back | a crash between commit and send could lose a notification, so a sweep re-queues unsent HIGH emails |
| **One alert stream per patient (`dedupeKey`)** + advisory lock | no duplicate alerts, even when two jobs score the same patient at once | per-patient, not per-problem: two different problems share one alert |
| **Newer-only score update** | `WHERE riskUpdatedAt <= assessedAt`, so a slow old job can never overwrite a newer score | scores can be computed and then discarded |
| **SSE, not WebSocket** | updates only go server → browser; SSE is plain HTTP and reconnects simply | one-way only; with several API instances the in-memory event bus must become Redis pub/sub |
| **Backend-for-Frontend auth** | the JWT lives in an httpOnly cookie, so injected JavaScript (XSS) cannot steal it | needs a proxy route and a CSRF check |
| **FHIR import: pure mapper, one transaction, `externalId`** | mapping rules are unit-tested without a database; a half-imported bundle cannot exist; importing twice is safe | conditions are only added, never removed (one bundle is rarely the full history) |
| **Assistant uses tools, not SQL** | the model can only call five read-only functions with strictly checked arguments, inside a `READ ONLY` transaction | it can answer only what the tools cover |

## Security and privacy

- **Synthetic data only.** Faker with a fixed seed; the seed refuses to run when `NODE_ENV=production`.
- **Minimum necessary:** list views leave out the phone number; SSE events carry no names; emails contain only a link.
- **Masking before any LLM call:** patient name (and its parts), MRNs, phone numbers and emails become tokens like `[PATIENT_NAME_1]`.
- **Assistant:** the model only sees `PATIENT_1`, `PATIENT_2`…; real names are filled in for the doctor afterwards, and that is audited.
- **Audit log:** every read of patient data (lists, details, timelines, notes, alerts, assistant answers) and every change writes a row: who, what, when, IP.
- **Auth:** bcrypt hashes; the same error and the same timing for an unknown email and a wrong password; login limited to 5 attempts per minute per IP; roles checked by a guard on every route.
- **Web:** token in an httpOnly, `SameSite=Lax` cookie; POSTs from another origin are refused; `helmet` on the API.
- **Config:** every environment variable is validated at startup; secrets only in `.env` (not committed), see `.env.example`.

## Run it

### Everything in Docker (one command)

Needs Docker Desktop.

```bash
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
docker compose up --build
```

- Web: http://localhost:3000 (change `WEB_HOST_PORT` in `.env` if 3000 is taken)
- API health: http://localhost:4000/health

On first start the api container applies migrations and seeds the empty database, then the
workers score all patients. Restarting the stack keeps your data.

Demo logins (password from `SEED_USER_PASSWORD`, default `Demo@12345`):
`admin@caresignal.test`, `doctor@caresignal.test`, `coordinator@caresignal.test`.

### Deploy for free

Two ways, both free:

| Guide | Needs a card | Sleeps when idle | Setup |
|---|---|---|---|
| [Render + Neon](docs/DEPLOY-RENDER.md) | no | yes, after 15 min (about 1 min to wake) | `render.yaml` Blueprint, mostly clicks |
| [One Oracle Cloud server](docs/DEPLOY.md) | for identity check only | no | SSH and Docker Compose |

#### One server

[docs/DEPLOY.md](docs/DEPLOY.md) puts the whole stack on one Oracle Cloud Always Free server with
`docker-compose.prod.yml`: Caddy serves HTTPS (Let's Encrypt) and is the only public part; Postgres,
Redis and the api have no public ports; every secret is required; containers restart on their own.

### Local development

Needs Node 22 and pnpm (`corepack enable pnpm`).

```bash
cp .env.example .env
pnpm install
pnpm infra:up                 # only Postgres + Redis in Docker
pnpm db:generate              # generate the Prisma client
pnpm db:migrate               # apply migrations
pnpm db:seed                  # wipe and re-seed synthetic data, queue risk scoring
pnpm dev                      # api on :4000, web on :3000
```

Set `LLM_PROVIDER=gemini` or `openai` with an API key in `.env` to use a real model; `mock` needs no key.

### A local model with Ollama (no key, nothing leaves your machine)

[Ollama](https://ollama.com) runs open models locally and speaks the OpenAI API, so CareSignal uses its
OpenAI provider with a different address. The `ollama` service is off unless you ask for it.

```bash
docker compose --profile ollama up -d ollama               # start Ollama
docker compose exec ollama ollama pull qwen2.5:3b         # download the model once (~2 GB)
```

Then in `.env`: `LLM_PROVIDER=ollama`, `OLLAMA_MODEL=qwen2.5:3b`, `LLM_TIMEOUT_MS=120000`, and restart
the api: `docker compose --profile ollama up -d --force-recreate api`.
For `pnpm dev` (api outside Docker) the default `OLLAMA_BASE_URL=http://localhost:11434/v1` already points at it.

What to expect: on a laptop CPU without a GPU, a 3B model takes tens of seconds per call, and small
models make more mistakes with strict JSON and tool calls. The safety net is the same as for any model:
Zod rejects bad output, the model gets one retry, then the note goes to *Needs review*; a bad tool
call is refused. Bigger models (7B+) need about 8 GB of free memory and work much better with a GPU.
`LLM_TIMEOUT_MS` must stay below 150 s, so two calls per note fit inside the 5-minute claim lease
(the api refuses to start otherwise).

## Dashboard

| Page | What it shows | Who |
|---|---|---|
| `/` Overview | alert and risk counts, risk mix, newest HIGH alerts, highest risk patients | all |
| `/patients` | search by name or MRN, filter by tier, highest risk first | all |
| `/patients/:id` | score gauge, why this score, latest vitals, follow-up, timeline, "Recalculate risk" | all (recalculate: ADMIN, DOCTOR) |
| `/alerts` | live board: acknowledge, snooze, resolve; opens the alert from an email link | all |
| `/notes` | recent notes; paste or upload a note and watch it being processed | all (upload: ADMIN, COORDINATOR) |
| `/assistant` | ask questions, see the tools it used and links to patients | ADMIN, DOCTOR |
| `/import` | paste or upload a FHIR bundle (or load the sample); see created, already imported and skipped items | ADMIN, COORDINATOR |

How the web app talks to the API:
- `/api/auth/login` calls the API and stores the token in the httpOnly cookie; the response body has no token.
- Server pages read the cookie and call the API directly. Client components call `/api/backend/...`,
  which adds `Authorization: Bearer <token>` and streams the answer back (SSE included).
- `src/proxy.ts` sends users without a valid cookie to `/login`. Hiding a menu item is only for a
  clean UI; the API checks roles on every request.
- The API trusts `X-Forwarded-For` only from loopback and private networks, so rate limits and the
  audit log see the user's IP, not the web server's.

## API

Every route needs `Authorization: Bearer <token>` except the ones marked public.

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/health` | public | database check |
| POST | `/auth/login` | public | 5 attempts / minute / IP |
| GET | `/auth/me` | any | |
| GET | `/users` | ADMIN | |
| GET | `/patients?search=&tier=&page=&pageSize=` | any | highest risk first; audited |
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
| POST | `/risk/recalculate-all` | ADMIN | queues every patient (after a rules change) |
| GET | `/alerts?view=active&tier=&patientId=` | any | views: active, snoozed, resolved, all; HIGH first; audited |
| GET | `/alerts/stream` | any | Server-Sent Events: `alert.created`, `alert.updated`, `ping` |
| POST | `/alerts/:id/acknowledge` | any | 409 if not allowed from the current status |
| POST | `/alerts/:id/snooze` | any | `{ minutes }` 15 to 10080 |
| POST | `/alerts/:id/resolve` | any | |
| POST | `/alerts/digest/send` | ADMIN | send the MEDIUM digest now |
| POST | `/assistant/ask` | ADMIN, DOCTOR | `{ question }`; 10 per minute per user |
| POST | `/fhir/import` | ADMIN, COORDINATOR | FHIR R4 Bundle, max 5 MB / 1000 entries; returns a report; 5 per minute per user |
| GET | `/fhir/sample-bundle` | ADMIN, COORDINATOR | synthetic bundle, dates relative to now |

Every error has the same shape: `{ statusCode, error, message, path, timestamp, requestId }`.

### Risk rules (`rules-v1`)

| Factor | Points |
|---|---|
| SpO2 below 92% | 3 |
| 2+ admissions in the last 30 days | 3 |
| Respiratory rate 22+, systolic BP below 100, age 75+, overdue follow-up | 2 each |
| Systolic BP 180+, heart rate above 100, temperature 38+ °C, glucose 250+ mg/dL, age 65-74, 2+ chronic conditions, 1 recent admission | 1 each |
| Red flags from the latest note | 1 each, at most 2 |

Score 0-3 = LOW, 4-6 = MEDIUM, 7+ = HIGH. Vitals and admissions count for 30 days. All numbers
live in `apps/api/src/modules/risk/risk.config.ts`.

## Tests and CI

| Suite | What it covers | Count |
|---|---|---|
| API unit (Jest) | risk engine, LLM provider choice, alert dedupe, masking, extraction retries, guards, error filter, env validation, note text, tool schemas, mock extractor on all 15 seed notes, FHIR mapper (codes, units, references, ranges) | 194 |
| API e2e (Jest + Supertest, real Postgres and Redis) | auth and roles, audit rows, note pipeline, risk, alerts with SSE and email, assistant, FHIR import (idempotent re-import, 400/403/413, background scoring) | 40 |
| Web unit (Vitest) | login cookie, API proxy (Bearer, CSRF incl. Docker port mapping, SSE headers, FHIR media type), Secure cookie behind HTTPS proxy, login redirect, SSE parser, formatting | 31 |

```bash
pnpm --filter @caresignal/api test        # API unit
pnpm --filter @caresignal/api test:e2e    # needs `pnpm infra:up` and `pnpm db:seed`
pnpm --filter @caresignal/api typecheck
pnpm --filter @caresignal/web test        # web unit
pnpm --filter @caresignal/web build       # also type-checks the web app
```

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs all of the above on every
push and pull request, with throwaway Postgres and Redis services and the mock LLM, so no secrets are needed.

## Project layout

```
apps/
  api/                 NestJS backend
    prisma/            schema, migrations, seed (+ 15 synthetic discharge notes)
    src/
      config/          env validation (Zod)
      common/          error filter, guards, decorators, request logger, pagination
      modules/
        auth, users, audit, patients, encounters
        notes/         upload, queue, pipeline, recovery sweep
        masking/       identifier masking before the LLM
        llm/           provider interface, Gemini, OpenAI (+ Ollama), Mock, extraction schema
        risk/          pure engine + config, queue processor
        alerts/        dedupe, transitions, SSE events, HIGH email, MEDIUM digest
        mail/          console or SMTP transport
        assistant/     tool-calling loop, read-only tools, patient refs
        fhir/          FHIR R4 schemas, code tables, pure mapper, import service, sample bundle
    test/              e2e tests
  web/                 Next.js dashboard
    src/
      app/(app)/       pages behind login
      app/api/         login/logout and the /api/backend proxy
      app/login/       login page
      components/      nav, icons, badges, UI kit, patient picker
      lib/             server and client API helpers, SSE reader, types, formatting
      proxy.ts         redirects to /login when the cookie is missing or expired
docs/DEMO.md           60-second demo script
docs/DEPLOY.md         free deployment on one server (Oracle Cloud Always Free + Caddy)
docs/DEPLOY-RENDER.md  free deployment on Render + Neon (no card)
render.yaml            Render Blueprint: api, web, Key Value
deploy/Caddyfile       HTTPS reverse proxy for production
docker-compose.prod.yml  production stack: only Caddy is public
docker-compose.yml     postgres, redis, api, web
```

## Limits and next steps

- **Not clinically validated.** The weights are examples. A real deployment would calibrate them on
  outcome data (for example 30-day readmission) and track precision and recall per tier.
- **One API instance.** The SSE event bus is in memory; more instances need Redis pub/sub.
- **Scanned PDFs** (images without a text layer) are rejected; OCR is out of scope.
- **Names typed into the assistant** by the doctor are sent to the model; only MRNs, phones and
  emails in the question are masked.
- **FHIR import is push only.** Someone sends a bundle. Next: pull from an EHR with SMART on FHIR
  backend services, and the Bulk Data `$export` (NDJSON) for large loads.
- **FHIR ids are not namespaced by source.** `fhir:Observation/obs-1` from two different hospitals
  would be treated as the same row; a real deployment would add the source system to `externalId`.
- **Only the listed codes are mapped.** Medications, allergies and lab results other than glucose
  are skipped (and reported).
