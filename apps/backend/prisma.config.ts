// Prisma CLI configuration (Prisma ORM 7).
// The Prisma CLI does not read .env by itself any more, so we load it here.
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Comes from apps/backend/.env (never committed).
    url: env('DATABASE_URL'),
  },
});
