# Deploy CareSignal on Render + Neon (free, no card)

Everything here has a free plan you can open with your GitHub account. No card is needed.

| Part | Service | Free plan |
|---|---|---|
| Website (Next.js) | Render web service | sleeps after 15 min without visitors |
| API (NestJS + queue workers) | Render web service | sleeps after 15 min without visitors |
| Redis (job queues) | Render Key Value | 25 MB |
| Postgres | **Neon** | 0.5 GB, does not expire |

Everything Render needs is described in [`render.yaml`](../render.yaml) (a "Blueprint"), so most of
the work is clicking. Plan for about 30 minutes, most of it waiting for the first build.

> Want a server that never sleeps? See [DEPLOY.md](DEPLOY.md) (one Oracle Cloud free server).

## 1. Create the database on Neon

1. Go to [neon.tech](https://neon.tech) → **Sign up** → **Continue with GitHub**.
2. Create a project:
   - Name: `caresignal`
   - Postgres version: **17**
   - Region: **AWS US West 2 (Oregon)**. It matches the Render region in `render.yaml`, so the
     database is close to the API.
3. On the project dashboard click **Connect**:
   - Turn **Connection pooling OFF**. Prisma's migrations need a direct connection.
   - Copy the connection string. It looks like
     `postgresql://neondb_owner:...@ep-...-123456.us-west-2.aws.neon.tech/neondb?sslmode=require`
4. Keep it for step 3. It contains the database password, so do not share it.

## 2. Sign in to Render

1. Go to [render.com](https://render.com) → **Get Started** → **GitHub**.
2. When Render asks which repositories it may see, allow **CareSignal** (or all repositories).

## 3. Create everything from the Blueprint

1. In the Render dashboard: **New → Blueprint**.
2. Choose the **CareSignal** repository, branch `main`. Render finds `render.yaml` and shows three
   resources: `caresignal-api`, `caresignal-web` and `caresignal-redis`.
3. Blueprint name: `caresignal`.
4. Render asks for the values marked `sync: false`:

   | Variable | What to enter |
   |---|---|
   | `DATABASE_URL` | the Neon connection string from step 1 |
   | `SEED_USER_PASSWORD` | a password you make up for the demo users (**not** `Demo@12345`) |
   | `GEMINI_API_KEY` | leave empty for now (the AI uses the free mock) |
   | `WEB_URL` | `https://caresignal-web.onrender.com` |
   | `API_INTERNAL_URL` | `https://caresignal-api.onrender.com` |

5. Click **Deploy Blueprint**. The first build of both services takes about **10–15 minutes**.

On its first start the API applies the database migrations and fills the empty database with the
**synthetic** demo data. Then the workers score every patient.

## 4. Check the two addresses

Render normally gives a service the address `https://<name>.onrender.com`. If that name is already
taken, it adds a few letters, for example `caresignal-api-x7k2.onrender.com`.

1. Open **caresignal-api** in the dashboard and copy its address (top left, under the name).
   Open `<address>/health` in the browser. It should show `{"status":"ok"...}`.
2. Open **caresignal-web** and copy its address.
3. If either address is **not** exactly what you typed in step 3:
   - **caresignal-web → Environment →** set `API_INTERNAL_URL` to the real **API** address.
   - **caresignal-api → Environment →** set `WEB_URL` to the real **web** address.
   - Click **Save, rebuild and deploy**.

## 5. Open your site

Open the **caresignal-web** address and log in with:
- `admin@caresignal.test`, `doctor@caresignal.test` or `coordinator@caresignal.test`
- the `SEED_USER_PASSWORD` you chose

The first visit after a quiet period takes **about a minute**, because both services wake up.
Before showing it to someone, open the site a couple of minutes early.

## Optional: real AI with Gemini

**caresignal-api → Environment:**
- `LLM_PROVIDER` = `gemini`
- `GEMINI_API_KEY` = your key, from a **free-tier** Google AI Studio project (no billing)

Then click **Save, rebuild and deploy**.

On a public link anyone who has the demo password can use the assistant. With a free-tier key the
worst case is that the free daily quota runs out.

> **Why Oregon and not Singapore?** Google's Gemini API refuses calls from Render's Singapore
> servers. The assistant then answers 503 and the api log shows
> `User location is not supported for the API use.` (`FAILED_PRECONDITION`), even though the same
> key works on your own computer. Render cannot move a service to another region, so an older
> Singapore deployment needs a new API service and Key Value in Oregon (see the table at the end).

## Updates

Every `git push` to `main` makes Render rebuild and redeploy both services by itself. Watch the
progress under each service → **Events**.

## Useful places in the Render dashboard

| Need | Where |
|---|---|
| API log, including the "emails" | caresignal-api → **Logs** |
| Change a setting | the service → **Environment** → Save, rebuild and deploy |
| Database tables | Neon → **Tables** |

**Reset the demo data** (wipes everything and loads the synthetic data again). Run it from your own
computer in the CareSignal folder, with the Neon connection string:

```powershell
$env:DATABASE_URL = "<your Neon connection string>"; pnpm db:seed; Remove-Item Env:DATABASE_URL
```

The demo users then get the password from your local `.env` (`SEED_USER_PASSWORD`), so set the same
value there first if you want to keep the Render one.

## What the free plan means (good answers in an interview)

- **Sleeps after 15 minutes without visitors.** While asleep the queue workers pause too. Queued
  notes and scores continue when it wakes up. The daily MEDIUM digest is skipped if it is asleep at 08:00.
- **The web server calls the API over the public internet.** Free services cannot receive
  private-network traffic. The API still checks the token, the role and the rate limit on every request.
- **The login rate limit counts per web server here, not per user.** Every request reaches the API from
  the web server, and the API only trusts forwarded IPs from private networks. On a real deployment
  the web server and the API would share a private network, as in the Oracle setup.
- **512 MB of memory per service** is enough for this demo, but not for heavy use.

## If something goes wrong

| Problem | What to check |
|---|---|
| API build or start fails | caresignal-api → **Logs**. The API lists every invalid setting at startup; usually `DATABASE_URL` is wrong. |
| `password authentication failed` or `SSL` errors | copy the Neon string again, with pooling **off** and `?sslmode=require` at the end |
| The site shows "Request failed" on every page | `API_INTERNAL_URL` on caresignal-web is not the real API address (step 4) |
| "Cross-site request refused" | open the site by its `onrender.com` address, not through another link or proxy |
| Very slow first page | normal on the free plan: both services are waking up |
| Assistant says "not available" (503) | caresignal-api → **Logs**, search `model call failed`. `User location is not supported` means the API runs in a region Gemini blocks (e.g. Singapore): create the API and Key Value again in **Oregon**, copy the environment variables, and point `API_INTERNAL_URL` at the new address. `API key not valid` means the key on Render is wrong |
