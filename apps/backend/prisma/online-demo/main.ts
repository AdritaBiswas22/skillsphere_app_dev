import type { PrismaClient } from '../../src/generated/prisma/client.js';
import type { addAccounts } from './accounts.js';
import {
  assertOnlineDemo,
  assertPublicHost,
  type DatabaseState,
  onlineDatabaseUrl,
  Refusal,
  URL_VARIABLE,
} from './target.js';

type Client = Pick<PrismaClient, '$transaction' | '$disconnect'>;

/** Everything outside the script, so tests run it without a terminal or a database. */
export interface Dependencies {
  env: Readonly<Record<string, string | undefined>>;
  log: (line: string) => void;
  askHidden: (question: string) => Promise<string>;
  lookup: (host: string) => Promise<{ address: string }[]>;
  /** The names of this project's migrations. */
  migrations: () => string[];
  connect: (url: string) => Client;
  addAccounts: typeof addAccounts;
  minPasswordLength: number;
}

export async function main(args: string[], deps: Dependencies): Promise<void> {
  const { log } = deps;
  const apply = args.includes('--apply');
  const unknown = args.filter((arg) => !['--apply', '--dry-run'].includes(arg));
  if (unknown.length > 0 || (apply && args.includes('--dry-run'))) {
    throw new Refusal(
      'Use --apply to add the accounts, or nothing for a dry run.',
    );
  }

  const url = onlineDatabaseUrl(
    deps.env[URL_VARIABLE] ||
      (await deps.askHidden('Address of the online database (hidden): ')),
  );
  await assertPublicHost(url, deps.lookup);

  let password: string | undefined;
  if (apply) {
    password =
      (await deps.askHidden(
        `Password for the new demo accounts (hidden, at least ${deps.minPasswordLength} characters; empty = random ones nobody knows): `,
      )) || undefined;
    if (
      password &&
      password !== (await deps.askHidden('The same password again: '))
    ) {
      throw new Refusal(
        'The two passwords are different. Nothing was changed.',
      );
    }
  }

  const db = deps.connect(url);
  try {
    // One transaction: after any error nothing has been added.
    const added = await db.$transaction(
      async (tx) => {
        // PostgreSQL itself then refuses every write.
        if (!apply) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const [identity] = await tx.$queryRaw<
          (Omit<DatabaseState, 'migrations'> & { hasMigrations: boolean })[]
        >`
          SELECT current_database()::text AS name,
                 shobj_description(oid, 'pg_database') AS marker,
                 to_regclass('_prisma_migrations') IS NOT NULL AS "hasMigrations"
            FROM pg_database WHERE datname = current_database()`;
        const finished = identity.hasMigrations
          ? await tx.$queryRaw<{ name: string }[]>`
              SELECT migration_name AS name FROM _prisma_migrations
               WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`
          : [];
        assertOnlineDemo(
          { ...identity, migrations: finished.map(({ name }) => name) },
          deps.migrations(),
        );
        log(
          `Database ${identity.name}: marked as the online demo. ${apply ? 'Adding accounts.' : 'Dry run.'}`,
        );
        return deps.addAccounts(tx, { apply, password, log });
      },
      { maxWait: 30_000, timeout: 300_000 },
    );
    log(
      apply
        ? `Done. Students added: ${added}.`
        : `Dry run finished, nothing was changed. Students to add: ${added}.`,
    );
  } finally {
    await db.$disconnect();
  }
}
