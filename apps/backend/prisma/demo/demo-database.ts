import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPgAdapter } from '../../src/prisma/pg-adapter.js';

/** The only database the demo scripts ever write to or delete. */
export const DEMO_DATABASE = 'skillsphere_demo';

/** Stored on the database when it is created. Without it, nothing is touched. */
const MARKER = 'SkillSphere demo environment (npm run demo:seed)';

const THIS_COMPUTER = ['localhost', '127.0.0.1', '[::1]'];

/**
 * The server and login from DATABASE_URL, but always with the demo database's
 * name: the development database is never connected to.
 */
export function demoDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
  database = DEMO_DATABASE,
): string {
  if (env.NODE_ENV === 'production') {
    throw new Error('The demo scripts never run in production.');
  }
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set (see .env.example).');
  }
  const url = new URL(env.DATABASE_URL);
  if (!THIS_COMPUTER.includes(url.hostname)) {
    throw new Error('The demo database must be on this computer.');
  }
  url.search = ''; // Parameters could redirect the connection.
  url.hash = '';
  url.pathname = `/${database}`;
  return url.toString();
}

export interface DatabaseIdentity {
  name: string;
  marker: string | null;
  address: string | null;
}

/** Throws unless this really is the marked demo database on this computer. */
export function assertDemoDatabase(found: DatabaseIdentity): void {
  const local = [null, '127.0.0.1', '::1'].includes(found.address);
  if (found.name !== DEMO_DATABASE || found.marker !== MARKER || !local) {
    throw new Error(
      `Safety check failed: "${found.name}" is not the marked demo database on this computer. Nothing was changed.`,
    );
  }
}

/** Runs `work` on the demo database, after checking what is really connected. */
export async function withDemoDatabase<T>(
  work: (db: PrismaClient) => Promise<T>,
): Promise<T> {
  const db = new PrismaClient({ adapter: createPgAdapter(demoDatabaseUrl()) });
  try {
    const [found] = await db.$queryRaw<DatabaseIdentity[]>`
      SELECT current_database()::text AS name,
             shobj_description(oid, 'pg_database') AS marker,
             host(inet_server_addr()) AS address
        FROM pg_database WHERE datname = current_database()`;
    assertDemoDatabase(found);
    return await work(db);
  } finally {
    await db.$disconnect();
  }
}

/** For CREATE and DROP DATABASE, which can't run inside the database itself. */
async function withServer<T>(
  work: (db: PrismaClient) => Promise<T>,
): Promise<T> {
  const url = demoDatabaseUrl(process.env, 'postgres');
  const db = new PrismaClient({ adapter: createPgAdapter(url) });
  try {
    return await work(db);
  } finally {
    await db.$disconnect();
  }
}

export function demoDatabaseExists(): Promise<boolean> {
  return withServer(async (db) => {
    const rows = await db.$queryRaw<unknown[]>`
      SELECT 1 FROM pg_database WHERE datname = ${DEMO_DATABASE}`;
    return rows.length > 0;
  });
}

/** Creates and marks the database. An existing one is never changed. */
export async function createDemoDatabase(): Promise<void> {
  if (await demoDatabaseExists()) return;
  await withServer(async (db) => {
    await db.$executeRawUnsafe(`CREATE DATABASE ${DEMO_DATABASE}`);
    await db.$executeRawUnsafe(
      `COMMENT ON DATABASE ${DEMO_DATABASE} IS '${MARKER}'`,
    );
  });
}

/** Deletes the database, after the same checks as any other access. */
export async function dropDemoDatabase(): Promise<void> {
  await withDemoDatabase(async () => {});
  try {
    await withServer((db) =>
      db.$executeRawUnsafe(`DROP DATABASE ${DEMO_DATABASE}`),
    );
  } catch (error) {
    if (!String(error).includes('accessed by other users')) throw error;
    throw new Error('Stop the demo backend first. Nothing was deleted.', {
      cause: error,
    });
  }
}
