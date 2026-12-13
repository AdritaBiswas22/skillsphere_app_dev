/**
 * Adds synthetic demonstration students to the ONLINE demo database.
 *
 *   npx tsx prisma/online-demo/run.ts            dry run: shows what would be added
 *   npx tsx prisma/online-demo/run.ts --apply    adds it
 *
 * Asks for the database address and the password in the terminal (hidden).
 * The address can also come from ONLINE_DEMO_DATABASE_URL; the local .env file
 * is never read.
 *
 * Before it runs, as separate steps:
 *  1. All migrations are on the online database, including Phase 11 (credits
 *     and reviews) and Phase 12 (disputes). This script never runs migrations.
 *  2. The owner marked the database (see ONLINE_DEMO_MARKER in target.ts).
 *
 * It never changes or deletes existing rows, never touches the local databases
 * and never creates administrators.
 */
import { lookup } from 'node:dns/promises';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPgAdapter } from '../../src/prisma/pg-adapter.js';
import { addAccounts, MIN_PASSWORD_LENGTH } from './accounts.js';
import { askHidden } from './ask-hidden.js';
import { type Dependencies, main } from './main.js';
import { Refusal } from './target.js';

const dependencies: Dependencies = {
  env: process.env,
  log: (line) => console.log(line),
  askHidden,
  lookup: (host) => lookup(host, { all: true }),
  migrations: () =>
    readdirSync(fileURLToPath(new URL('../migrations/', import.meta.url)), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  connect: (url) => new PrismaClient({ adapter: createPgAdapter(url) }),
  addAccounts,
  minPasswordLength: MIN_PASSWORD_LENGTH,
};

main(process.argv.slice(2), dependencies).catch((error: unknown) => {
  // Database errors can contain the address or login, so only their code is shown.
  const code = (error as { code?: unknown } | null)?.code;
  console.error(
    error instanceof Refusal
      ? error.message
      : `Stopped by an error${typeof code === 'string' ? ` (${code})` : ''}. It adds either everything or nothing: a dry run shows which.`,
  );
  process.exitCode = 1;
});
