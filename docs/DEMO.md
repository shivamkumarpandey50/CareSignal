# CareSignal: 60-second demo

A short, repeatable walkthrough for an interview or a screen recording.
All data is synthetic; the LLM is the offline mock, so it works without internet or API keys.

## Before you start (2 minutes, not part of the 60 seconds)

1. Start the stack: `docker compose up --build` (or `pnpm infra:up`, `pnpm db:seed`, `pnpm dev`).
2. Wait about 30 seconds after the first start, so the workers have scored all patients.
3. Open two browser windows side by side:
   - **Window A** logged in as `doctor@caresignal.test` on **/alerts**
   - **Window B** logged in as `coordinator@caresignal.test` on **/notes** (use a private window,
     because each window keeps its own login cookie)
4. Password for both: `Demo@12345` (or your `SEED_USER_PASSWORD`).
5. Keep a terminal with the api log visible (`docker compose logs -f api`) to show the email.

To reset everything later: `pnpm db:seed` (wipes and re-seeds the same synthetic data).

## The script

| Time | Do | Say |
|---|---|---|
| **0:00-0:08** | Window A: show the **Overview** page | "CareSignal helps a care team after discharge. It reads discharge notes, scores each patient's risk, and raises alerts without flooding the team." |
| **0:08-0:18** | Click a HIGH patient: score gauge and **Why this score** | "The score is rule-based and explainable: every point has a reason. SpO2 below 92 adds 3, an overdue follow-up adds 2. The rules version is saved with each score." |
| **0:18-0:32** | Window B: pick a LOW risk patient (e.g. search `MRN-10004`), click **Use a sample note**, **Submit note**. Watch Queued → AI reading → Processed | "The coordinator uploads a note. The API answers 202 at once and a queue worker does the slow part. Names and MRNs are masked before the LLM, and the output is checked with Zod before anything is saved." |
| **0:32-0:42** | Point at Window A: the new HIGH alert appears on its own, with a pop-up. Point at the terminal: `[console email]` | "The new vitals push the patient to HIGH. The alert reaches the doctor live over Server-Sent Events, and a HIGH alert is emailed at once. The email has only a link, no patient details." |
| **0:42-0:50** | Window A: **Acknowledge**, then **Resolve** | "Each alert has a life cycle. While it is open, new scores don't create duplicates, and after it is resolved there is a 24-hour cooldown. MEDIUM goes into one daily digest instead of many emails." |
| **0:50-0:60** | Window A: **AI assistant**, click **Missed follow-ups** | "Doctors can ask questions. The model can only call five read-only tools, inside a read-only database transaction, and it never sees real names: only PATIENT_1, PATIENT_2. Every step is audited." |

## If you have more time

- **Show the audit trail:** `pnpm db:studio`, open `AuditLog`; every patient read has a row.
- **Show a failure path:** submit a note containing `[[MOCK_INVALID]]`; it ends in *Needs review*,
  and nothing from the bad output is saved.
- **Show escalation:** recalculate a MEDIUM patient after adding a note with low SpO2; the MEDIUM
  alert is resolved and a new HIGH alert is raised.
- **Show the FHIR import:** as the coordinator, open **FHIR import**, click **Use the sample bundle**,
  **Import bundle**. Two patients arrive, Ravi Demo is scored HIGH within seconds (temperature sent
  in °F is stored as 38.3 °C), and three resources are listed as skipped with reasons. Import again:
  nothing new is created.
- **Show the tests:** `pnpm --filter @caresignal/api test` (194 unit tests run in a few seconds).

## Likely follow-up questions (short answers)

- **Why not let the LLM score the risk?** Doctors must be able to check the reason, and the result
  must be the same every time. The LLM only turns text into data; rules decide.
- **What happens if the LLM returns garbage?** Zod rejects it, the model gets one retry with the
  error, then the note goes to *Needs review*. Network errors are retried by the queue.
- **What if two workers score the same patient at once?** A Postgres advisory lock per patient
  makes alert creation one at a time, and a newer-only update stops an old score overwriting a new one.
- **Why SSE and not WebSockets?** Updates only go from server to browser; SSE is plain HTTP and
  reconnects simply.
- **How do you avoid duplicates when the same FHIR file is imported twice?** Each encounter and vital
  keeps its FHIR id in a unique `externalId` column, and the insert skips rows that already exist.
- **Where is the token in the browser?** Nowhere JavaScript can read it: an httpOnly cookie, sent
  to our Next.js server, which adds the Bearer header for the API.
