#!/bin/sh
# Runs every time the api container starts.
set -e

# Apply any migrations the database does not have yet. Safe to run repeatedly.
pnpm exec prisma migrate deploy

# Fill an empty database with synthetic demo data (never wipes existing data).
if [ "$SEED_ON_START" = "true" ]; then
  pnpm exec prisma db seed -- --if-empty
fi

# exec replaces the shell, so Node receives SIGTERM directly from `docker stop`.
exec node dist/main.js
