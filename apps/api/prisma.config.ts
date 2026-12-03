import { config } from 'dotenv';
import { defineConfig, env } from 'prisma/config';

// One .env file at the repo root is shared by the api, the web app and Docker Compose.
// dotenv never overrides a variable that is already set, so values from Docker win.
config({ path: ['.env', '../../.env'], quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
