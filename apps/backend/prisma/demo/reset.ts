/**
 * Deletes the demo database after you confirm it. `npm run demo:reset` then
 * fills a new one. No other database can be deleted with this script.
 */
import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import {
  DEMO_DATABASE,
  demoDatabaseExists,
  demoDatabaseUrl,
  dropDemoDatabase,
  withDemoDatabase,
} from './demo-database.js';

async function main(): Promise<void> {
  if (!(await demoDatabaseExists())) return; // Nothing to delete.
  await withDemoDatabase(async () => {}); // Safety check before asking.

  console.log(
    `This deletes everything in "${DEMO_DATABASE}" on ${new URL(demoDatabaseUrl()).host}, including accounts you added there.`,
  );
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const answer = await new Promise<string>((resolve) => {
    input.once('close', () => resolve('')); // No keyboard, or Ctrl+C.
    void input
      .question(`Type ${DEMO_DATABASE} to continue: `)
      .then(resolve, () => resolve(''));
  });
  input.close();
  if (answer.trim() !== DEMO_DATABASE) {
    throw new Error('Cancelled. Nothing was deleted.');
  }
  await dropDemoDatabase();
  console.log('The old demo database was deleted.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
