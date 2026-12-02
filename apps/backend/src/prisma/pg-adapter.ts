import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Every SkillSphere database session runs in UTC.
 *
 * Why it matters: @prisma/adapter-pg sends a JavaScript Date as its UTC clock
 * time WITHOUT an offset (PostgreSQL reads it in the session time zone) and,
 * when reading, replaces the session offset with +00:00. Both are only correct
 * when the session time zone is UTC. With any other zone, stored instants and
 * database-generated times (now(), column defaults) are off by that offset.
 * See docs/ARCHITECTURE.md ("Time zones").
 */
export const DATABASE_SESSION_TIME_ZONE = 'UTC';

/**
 * libpq startup option sent with EVERY new connection of the pool (pg applies
 * `options` in each connection's startup message), so pooled and reconnected
 * connections are covered too - not only the first one.
 */
export const UTC_SESSION_OPTIONS = `-c TimeZone=${DATABASE_SESSION_TIME_ZONE}`;

/**
 * The migration that converted existing data to UTC. The API refuses to start
 * on a database where it has not been applied (old data would read 6 h early).
 */
export const UTC_TIMESTAMPS_MIGRATION =
  '20261201190230_store_timestamps_in_utc';

/**
 * THE way to create a Prisma driver adapter in this project (API, seed, tests).
 * Never call `new PrismaPg(...)` anywhere else; a unit test enforces this.
 */
export function createPgAdapter(connectionString: string): PrismaPg {
  return new PrismaPg({ connectionString, options: UTC_SESSION_OPTIONS });
}
