// Prisma CLI configuration (Prisma ORM 7).
// The Prisma CLI does not read .env by itself any more, so we load it here.
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // `npx prisma db seed` (or `npm run db:seed`) runs this. Prisma 7 never
    // seeds automatically after migrations.
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Comes from apps/backend/.env (never committed).
    url: env('DATABASE_URL'),
  },
});
