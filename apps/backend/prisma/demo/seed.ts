/**
 * Fills the demo database with students, bookings, chats and notifications.
 * Run with: npm run demo:seed   (see docs/DEMO.md)
 *
 * Only ever touches the marked database `skillsphere_demo`, and only adds what
 * is missing, so it is safe to run again. All students are fictional.
 */
import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { seedActivity } from './activity.js';
import {
  createDemoDatabase,
  DEMO_DATABASE,
  demoDatabaseUrl,
  withDemoDatabase,
} from './demo-database.js';
import { seedStudents } from './students.js';

/** Runs a Node program from the project on the demo database. */
function run(...args: string[]): void {
  const { status } = spawnSync(process.execPath, args, {
    env: { ...process.env, DATABASE_URL: demoDatabaseUrl() },
    stdio: 'inherit',
  });
  if (status !== 0) throw new Error(`${args.join(' ')} failed.`);
}

async function main(): Promise<void> {
  const password = process.env.SEED_USER_PASSWORD?.trim();
  if (!password) {
    throw new Error('Set SEED_USER_PASSWORD in .env: demo accounts use it.');
  }
  await createDemoDatabase();
  await withDemoDatabase(async () => {}); // Safety check before anything else.
  run('node_modules/prisma/build/index.js', 'migrate', 'deploy');
  run('--import', 'tsx', 'prisma/seed.ts');
  await withDemoDatabase((db) => seedStudents(db, password));
  await withDemoDatabase(seedActivity);
  console.log(`The demo database ${DEMO_DATABASE} is ready.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
