import { BlockList, isIPv6 } from 'node:net';

/** Where the address comes from. Never DATABASE_URL, and never the local .env. */
export const URL_VARIABLE = 'ONLINE_DEMO_DATABASE_URL';

/**
 * Must already be on the database, put there by hand by its owner:
 *   COMMENT ON DATABASE <name> IS 'SkillSphere online demo (synthetic accounts only)';
 * The script only reads it, so a real or forgotten database is never filled.
 */
export const ONLINE_DEMO_MARKER =
  'SkillSphere online demo (synthetic accounts only)';

/** Databases that are never a target, wherever they are. */
const FORBIDDEN_DATABASES = new Set([
  'skillsphere_demo',
  'skillsphere_dev',
  'skillsphere_test',
  'skillsphere_launch_rehearsal',
  'postgres',
  'template0',
  'template1',
]);

/** A problem explained in safe words: shown as it is. Other errors may hold the address. */
export class Refusal extends Error {}

const PRIVATE = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const) {
  PRIVATE.addSubnet(network, prefix, 'ipv4');
}
PRIVATE.addAddress('::', 'ipv6');
PRIVATE.addAddress('::1', 'ipv6');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');
PRIVATE.addSubnet('fe80::', 10, 'ipv6');

/** This computer or its own network. IPv4 addresses inside IPv6 ones count too. */
export const isPrivateAddress = (address: string): boolean =>
  PRIVATE.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');

function assertDatabaseName(name: string): void {
  if (!name || FORBIDDEN_DATABASES.has(name.toLowerCase())) {
    throw new Refusal('This database name is never a target of this script.');
  }
}

/**
 * The checked address of the online database. Requires an internet host name
 * and always an encrypted connection with a checked certificate.
 */
export function onlineDatabaseUrl(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) {
    throw new Refusal(
      `${URL_VARIABLE} is empty. Nothing else is used instead.`,
    );
  }
  let url: URL;
  let name: string;
  try {
    url = new URL(value);
    name = decodeURIComponent(url.pathname.slice(1));
  } catch {
    throw new Refusal(`${URL_VARIABLE} is not a valid address.`);
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Refusal(`${URL_VARIABLE} must start with postgresql://`);
  }
  const host = url.hostname.toLowerCase();
  if (
    // A name with a dot and an ending in letters: no IP addresses, no "localhost".
    !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host) ||
    /\.(?:localhost|local|localdomain|internal|intranet|lan|home|corp|arpa|test|invalid|example)$/.test(
      host,
    )
  ) {
    throw new Refusal('The database must be on an online server.');
  }
  if (host.includes('-pooler.')) {
    throw new Refusal(
      'Use the direct address of the database, not the pooled one ("-pooler").',
    );
  }
  assertDatabaseName(name);
  // Other parameters could redirect the connection or switch encryption off.
  url.search = '?sslmode=verify-full';
  url.hash = '';
  return url.toString();
}

/** Refuses a public name that leads to this computer or its network. */
export async function assertPublicHost(
  url: string,
  lookup: (host: string) => Promise<{ address: string }[]>,
): Promise<void> {
  const addresses = await lookup(new URL(url).hostname).catch(() => {
    throw new Refusal('The database server was not found.');
  });
  if (
    addresses.length === 0 ||
    addresses.some(({ address }) => isPrivateAddress(address))
  ) {
    throw new Refusal('The database must be on an online server.');
  }
}

export interface DatabaseState {
  name: string;
  marker: string | null;
  /** Names of the finished migrations. */
  migrations: string[];
}

/** Checks what is really connected, before anything else is read or written. */
export function assertOnlineDemo(
  found: DatabaseState,
  expectedMigrations: string[],
): void {
  assertDatabaseName(found.name);
  if (found.marker !== ONLINE_DEMO_MARKER) {
    throw new Refusal(
      'This database is not marked as the online demo. Nothing was changed.',
    );
  }
  const missing = expectedMigrations.filter(
    (name) => !found.migrations.includes(name),
  );
  if (missing.length > 0) {
    throw new Refusal(
      `Migrations are missing (${missing.join(', ')}). Apply them first, as a separate step. Nothing was changed.`,
    );
  }
}
