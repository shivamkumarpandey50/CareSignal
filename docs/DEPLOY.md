# Deploy CareSignal for free

One small server runs everything (Postgres, Redis, API, web) with Docker Compose. **Caddy** is the
only part the internet can reach: it serves HTTPS and passes requests to the web app.

| Part | Free option used here |
|---|---|
| Server | **Oracle Cloud Always Free**: Ampere A1 (ARM) VM, up to 4 CPUs and 24 GB RAM, no time limit |
| Web address | **sslip.io**: `140-238-12-34.sslip.io` points at IP `140.238.12.34`, no sign-up |
| HTTPS certificate | **Let's Encrypt**, requested and renewed by Caddy |
| CI | GitHub Actions (already in the repo) |
| AI | `mock` (free, safe for a public demo) or a **Gemini free-tier** key |
| Email | `console`: HIGH-alert emails are written to the api log |

> Oracle asks for a card to check your identity. Always Free resources are not charged; keep the
> account on the free tier (do not upgrade to "Pay As You Go" unless you want to).

```
Internet ──> :443 Caddy (HTTPS) ──> web:3000 ──> api:4000 ──> postgres, redis
             :80  (redirects to https)        all private, inside Docker
```

## 1. Create the server

1. Sign up at [cloud.oracle.com](https://cloud.oracle.com). Pick a **home region** close to you; Always
   Free ARM machines are only created in the home region.
2. **Compute → Instances → Create instance.**
   - Image: **Canonical Ubuntu 24.04**.
   - Shape: **Ampere → VM.Standard.A1.Flex**, **2 OCPUs and 12 GB** memory (inside the free limit).
   - Networking: keep the new VCN and **assign a public IPv4 address**.
   - SSH keys: **Generate a key pair** and download the private key (e.g. `caresignal.key`).
3. Create, wait until it is *Running*, and note the **public IP address**.

"Out of capacity" for A1 is common in busy regions. Try another availability domain, or again a few
hours later.

## 2. Open ports 80 and 443

Oracle blocks traffic in **two** places; both must allow it.

**a) The cloud firewall.** Instance → *Primary VNIC* → *Subnet* → *Security Lists* → *Default
Security List* → **Add Ingress Rules**:

| Source CIDR | IP protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

**b) The firewall inside Ubuntu** (Oracle's images block everything except SSH). After step 3:

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

Do **not** open 4000, 5432 or 6379. The production compose file does not publish them anyway.

## 3. Log in and install Docker

From PowerShell on your computer (use your key file and IP):

```powershell
ssh -i C:\path\to\caresignal.key ubuntu@140.238.12.34
```

On the server:

```bash
sudo apt-get update && sudo apt-get upgrade -y
# Docker's official install script (Docker Engine + Compose plugin)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
exit    # log out and back in, so the docker group applies
```

## 4. Get the code and the settings

```bash
git clone https://github.com/shivamkumarpandey50/CareSignal.git
cd CareSignal
cp .env.production.example .env.production
nano .env.production
```

Fill in:

- `SITE_ADDRESS`: your IP with dashes plus `.sslip.io`, e.g. `140-238-12-34.sslip.io`
  (or your own domain, after pointing its A record at the IP).
- `POSTGRES_PASSWORD`, `JWT_SECRET`: run `openssl rand -hex 32` once for each and paste the result.
- `SEED_USER_PASSWORD`: the password of the demo users. **Not** the `Demo@12345` from the README;
  give it only to people you invite.
- `LLM_PROVIDER`: keep `mock`, or `gemini` with `GEMINI_API_KEY` from a free-tier key (no billing set
  up, so strangers can at most use up the free quota).

`.env.production` is git-ignored. It stays on the server only.

## 5. Start it

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

The first build takes several minutes. On the first start the api applies the migrations and fills the
empty database with the **synthetic** demo data; then the workers score every patient. Caddy asks Let's
Encrypt for a certificate as soon as ports 80 and 443 are reachable.

Open `https://<SITE_ADDRESS>` and log in as `admin@caresignal.test`, `doctor@caresignal.test` or
`coordinator@caresignal.test` with your `SEED_USER_PASSWORD`.

## Everyday commands (on the server, in `~/CareSignal`)

```bash
# Shorter to type:
alias prod='docker compose --env-file .env.production -f docker-compose.prod.yml'

prod ps                         # what is running, and is it healthy
prod logs -f api                # api log (also shows the "emails")
prod logs caddy                 # certificate problems show up here

# Deploy a new version after `git push` from your computer:
git pull && prod up -d --build

# Reset the demo to the original synthetic data (wipes everything):
prod exec api pnpm exec prisma db seed

# Back up the database to a file:
prod exec -T postgres pg_dump -U caresignal caresignal > backup-$(date +%F).sql

prod down                       # stop (data is kept in Docker volumes)
```

## If something is wrong

| Problem | Likely cause |
|---|---|
| The site does not load at all | port 80/443 closed in one of the two firewalls (step 2) |
| Browser warns about the certificate | Caddy could not get one yet: `prod logs caddy`; usually the firewall, or sslip.io hit Let's Encrypt's weekly limit (use a free DuckDNS name or your own domain) |
| `required variable ... is missing a value` | a secret in `.env.production` is empty |
| api keeps restarting | `prod logs api`: usually a wrong `.env.production` value; the api lists every invalid setting at startup |
| Login works but buttons say "Cross-site request refused" | open the site by exactly `SITE_ADDRESS`, not by the raw IP |

## What this setup protects

- Only ports 80 and 443 are public. Postgres, Redis and the api are reachable only inside Docker.
- HTTPS everywhere; http redirects to https; HSTS and other security headers are set by Caddy.
- The login cookie is `Secure` and `HttpOnly` (the web app reads `X-Forwarded-Proto` from Caddy).
- The stack refuses to start without its secrets, and the public README password does not work.
- Containers restart by themselves after a crash or a reboot.

Still your job: keep Ubuntu updated (`sudo apt-get upgrade`), keep the SSH key private, and remember
the server has **one** copy of the data: back it up if it matters.
