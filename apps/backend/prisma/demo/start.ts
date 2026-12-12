/**
 * Starts the built API on the demo database, for this computer only.
 * Run with: npm run demo:start   (.env is not changed)
 */
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { demoDatabaseUrl, withDemoDatabase } from './demo-database.js';

try {
  await withDemoDatabase(async () => {}); // Safety check.
  spawn(process.execPath, ['dist/main.js'], {
    env: {
      ...process.env,
      DATABASE_URL: demoDatabaseUrl(),
      LISTEN_HOST: '127.0.0.1',
      REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
      FIREBASE_SERVICE_ACCOUNT_FILE: '',
    },
    stdio: 'inherit',
  }).on('exit', (code) => process.exit(code ?? 1));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error('Is PostgreSQL running, and did you run "npm run demo:seed"?');
  process.exitCode = 1;
}
