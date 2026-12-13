import { readdirSync, readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { verifyPassword } from '../../src/common/security/password-hash.js';
import { STUDENTS } from '../demo/students.js';
import { SKILL_CATEGORIES } from '../skill-catalogue.js';
import { addAccounts, type Database, MIN_PASSWORD_LENGTH } from './accounts.js';
import { askHidden } from './ask-hidden.js';
import { type Dependencies, main } from './main.js';
import {
  assertOnlineDemo,
  isPrivateAddress,
  ONLINE_DEMO_MARKER,
  onlineDatabaseUrl,
  Refusal,
} from './target.js';

const ONLINE = 'postgresql://owner:hunter2@db.cloud-host.net/online_demo';
const PASSWORD = 'correct-horse-battery-staple';
const MIGRATIONS = ['1_init', '2_phase11', '3_phase12'];

type Row = Record<string, any>;

/** The four tables in memory. Creating a duplicate fails like PostgreSQL's unique indexes. */
function fakeDatabase() {
  const tables = {
    user: [] as Row[],
    university: [] as Row[],
    skillCategory: [] as Row[],
    skill: [] as Row[],
  };
  const table = (name: keyof typeof tables) => ({
    findMany: vi.fn(async () => structuredClone(tables[name])),
    create: vi.fn(async ({ data }: { data: Row }) => {
      const key = name === 'user' ? 'email' : 'slug';
      if (tables[name].some((row) => row[key] === data[key])) {
        throw new Error(`duplicate ${name}`);
      }
      tables[name].push(data);
      return data;
    }),
  });
  const db = {
    user: table('user'),
    university: table('university'),
    skillCategory: table('skillCategory'),
    skill: table('skill'),
  };
  const creates = () =>
    Object.values(db).reduce((n, t) => n + t.create.mock.calls.length, 0);
  return { db: db as unknown as Database, tables, creates };
}

describe('online demo: the target', () => {
  it('accepts an online database and always checks its certificate', () => {
    expect(
      onlineDatabaseUrl(
        ` ${ONLINE}?sslmode=disable&host=127.0.0.1&options=x#y `,
      ),
    ).toBe(`${ONLINE}?sslmode=verify-full`);
  });

  it.each([
    undefined,
    '',
    'not an address',
    'mysql://u:hunter2@db.cloud-host.net/x',
    // This computer and private networks, in every notation.
    'postgresql://u:hunter2@localhost/online_demo',
    'postgresql://u:hunter2@LOCALHOST:5432/online_demo',
    'postgresql://u:hunter2@localhost./online_demo',
    'postgresql://u:hunter2@127.0.0.1/online_demo',
    'postgresql://u:hunter2@127.1/online_demo',
    'postgresql://u:hunter2@2130706433/online_demo',
    'postgresql://u:hunter2@0x7f.0.0.1/online_demo',
    'postgresql://u:hunter2@[::1]/online_demo',
    'postgresql://u:hunter2@0.0.0.0/online_demo',
    'postgresql://u:hunter2@10.0.0.5/online_demo',
    'postgresql://u:hunter2@172.16.0.5/online_demo',
    'postgresql://u:hunter2@192.168.1.5/online_demo',
    'postgresql://u:hunter2@my-laptop/online_demo',
    'postgresql://u:hunter2@my-laptop.local/online_demo',
    'postgresql://u:hunter2@db.localhost/online_demo',
    'postgresql://u:hunter2@db.internal/online_demo',
    'postgresql:///online_demo',
    'postgresql:///online_demo?host=db.cloud-host.net',
    // The local databases' names, also hidden, and server databases.
    'postgresql://u:hunter2@db.cloud-host.net/skillsphere_demo',
    'postgresql://u:hunter2@db.cloud-host.net/skillsphere_dev',
    'postgresql://u:hunter2@db.cloud-host.net/skillsphere_test',
    'postgresql://u:hunter2@db.cloud-host.net/SkillSphere_Demo',
    'postgresql://u:hunter2@db.cloud-host.net/skillsphere%5Fdemo',
    'postgresql://u:hunter2@db.cloud-host.net/skillsphere_launch_rehearsal',
    'postgresql://u:hunter2@db.cloud-host.net/postgres',
    'postgresql://u:hunter2@db.cloud-host.net/',
    // Breaks the UTC setting every connection needs.
    'postgresql://u:hunter2@db-pooler.cloud-host.net/online_demo',
  ])('refuses %s without repeating it', (raw) => {
    expect(() => onlineDatabaseUrl(raw)).toThrow(Refusal);
    expect(() => onlineDatabaseUrl(raw)).not.toThrow(/hunter2|cloud-host/);
  });

  it('knows private addresses', () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '172.31.255.1',
      '192.168.0.1',
      '169.254.1.1',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      '::',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:192.168.0.1',
    ]) {
      expect([address, isPrivateAddress(address)]).toEqual([address, true]);
    }
    for (const address of ['8.8.8.8', '172.32.0.1', '2606:4700::1']) {
      expect([address, isPrivateAddress(address)]).toEqual([address, false]);
    }
  });

  it('needs the marker, an allowed name and every migration', () => {
    const good = {
      name: 'online_demo',
      marker: ONLINE_DEMO_MARKER,
      migrations: [...MIGRATIONS, 'another'],
    };
    expect(() => assertOnlineDemo(good, MIGRATIONS)).not.toThrow();
    for (const [change, message] of [
      [{ marker: null }, 'not marked'],
      [{ marker: 'SkillSphere demo environment (npm run demo:seed)' }, 'not m'],
      [{ name: 'skillsphere_demo' }, 'never a target'],
      [{ migrations: ['1_init'] }, '2_phase11, 3_phase12'],
      [{ migrations: [] }, 'Migrations are missing'],
    ] as const) {
      expect(() =>
        assertOnlineDemo({ ...good, ...change } as typeof good, MIGRATIONS),
      ).toThrow(message);
    }
  });
});

describe('online demo: the accounts', () => {
  const lines: string[] = [];
  const log = (line: string) => void lines.push(line);
  beforeEach(() => void (lines.length = 0));

  it('only reports in a dry run', async () => {
    const { db, creates } = fakeDatabase();
    expect(await addAccounts(db, { apply: false, log })).toBe(STUDENTS.length);
    expect(creates()).toBe(0);
    expect(lines).toContain(
      'Student would be added: maliha.rahman@shapla-university.example.invalid',
    );
  });

  it('adds synthetic, verified students only, once', async () => {
    const { db, tables, creates } = fakeDatabase();
    await addAccounts(db, { apply: true, password: PASSWORD, log });

    expect(tables.user).toHaveLength(STUDENTS.length);
    for (const user of tables.user) {
      expect(user.email).toMatch(/^[a-z.]+@[a-z-]+\.example\.invalid$/);
      expect(user.role).toBe('STUDENT');
      expect(user.status).toBe('ACTIVE');
      expect(user.profile.create.avatarUrl).toMatch(/^\/media\/portraits\//);
    }
    // No real university domain can register because of this script.
    expect(
      tables.university.map((u) => u.domains.create[0].domain as string),
    ).toEqual(tables.university.map((u) => `${u.slug}.example.invalid`));
    // Every skill a student uses exists.
    const skills = new Set(tables.skill.map(({ slug }) => slug as string));
    for (const user of tables.user) {
      for (const { skill } of user.skills.create) {
        expect(skills).toContain(skill.connect.slug);
      }
    }
    expect(tables.skillCategory).toHaveLength(SKILL_CATEGORIES.length);

    const hashes = tables.user.map((u) => u.passwordHash as string);
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(await verifyPassword(hashes[0], PASSWORD)).toBe(true);
    expect(lines.join('\n')).not.toMatch(/\$argon2|correct-horse/);

    // Again: nothing new and nothing changed.
    const before = structuredClone(tables);
    const created = creates();
    expect(
      await addAccounts(db, { apply: true, password: 'x'.repeat(20), log }),
    ).toBe(0);
    expect(creates()).toBe(created);
    expect(tables).toEqual(before);
  });

  it('adds only what is missing and leaves existing accounts alone', async () => {
    const { db, tables } = fakeDatabase();
    await addAccounts(db, { apply: true, password: PASSWORD, log });
    const [removed] = tables.user.splice(3, 1);
    tables.user[0].passwordHash = 'changed by the student';
    tables.user[1].role = 'ADMIN';
    expect(
      await addAccounts(db, { apply: true, password: PASSWORD, log }),
    ).toBe(1);
    expect(tables.user.at(-1)?.email).toBe(removed.email);
    expect(tables.user[0].passwordHash).toBe('changed by the student');
    expect(tables.user).toHaveLength(STUDENTS.length);
  });

  it('uses random passwords that it never shows when none is given', async () => {
    const { db, tables } = fakeDatabase();
    await addAccounts(db, { apply: true, log });
    expect(await verifyPassword(tables.user[0].passwordHash, '')).toBe(false);
    expect(lines.join('\n')).not.toMatch(/password|\$argon2/i);
  });

  it('refuses a short password before reading anything', async () => {
    const { db } = fakeDatabase();
    await expect(
      addAccounts(db, { apply: true, password: 'short', log }),
    ).rejects.toThrow(`at least ${MIN_PASSWORD_LENGTH}`);
    expect(db.user.findMany).not.toHaveBeenCalled();
  });
});

describe('online demo: the script', () => {
  function setup(change: Partial<Dependencies> = {}, found: Row = {}) {
    const { db, creates, tables } = fakeDatabase();
    const sql: string[] = [];
    const lines: string[] = [];
    const answers: string[] = [];
    const identity = {
      name: 'online_demo',
      marker: ONLINE_DEMO_MARKER,
      hasMigrations: true,
      migrations: MIGRATIONS,
      ...found,
    };
    const tx = {
      ...db,
      $executeRaw: async (text: TemplateStringsArray) => {
        sql.push(text.join('?').trim());
        return 0;
      },
      $queryRaw: async (text: TemplateStringsArray) => {
        sql.push(text.join('?').trim());
        return sql.at(-1)?.includes('FROM _prisma_migrations')
          ? (identity.migrations as string[]).map((name) => ({ name }))
          : [identity];
      },
    };
    const $disconnect = vi.fn(async () => {});
    const connect = vi.fn(() => ({
      $transaction: (work: (tx: unknown) => unknown) => work(tx),
      $disconnect,
    }));
    const deps = {
      env: { ONLINE_DEMO_DATABASE_URL: ONLINE },
      log: (line: string) => void lines.push(line),
      askHidden: vi.fn(async () => answers.shift() ?? ''),
      lookup: vi.fn(async () => [{ address: '203.0.113.10' }]),
      migrations: () => MIGRATIONS,
      connect,
      addAccounts,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      ...change,
    } as unknown as Dependencies;
    return { deps, connect, sql, lines, answers, creates, tables, $disconnect };
  }

  it('is a read-only dry run by default', async () => {
    const { deps, sql, creates, lines, $disconnect } = setup();
    await main([], deps);
    expect(sql[0]).toBe('SET TRANSACTION READ ONLY');
    expect(creates()).toBe(0);
    expect(deps.askHidden).not.toHaveBeenCalled();
    expect(lines.at(-1)).toContain('nothing was changed');
    expect(lines.join('\n')).not.toMatch(/hunter2|cloud-host|owner/);
    expect($disconnect).toHaveBeenCalled();
  });

  it('adds accounts with --apply and shows no secrets', async () => {
    const { deps, sql, answers, tables, lines } = setup();
    answers.push(PASSWORD, PASSWORD);
    await main(['--apply'], deps);
    expect(tables.user).toHaveLength(STUDENTS.length);
    expect(tables.user.some((u) => u.role !== 'STUDENT')).toBe(false);
    expect(lines.join('\n')).not.toMatch(/hunter2|cloud-host|correct-horse/);
    // Only reading, besides the creations above.
    expect(
      sql.every((text) => text.startsWith('SELECT') && !text.includes(';')),
    ).toBe(true);
  });

  it('never uses DATABASE_URL, and asks when its own variable is missing', async () => {
    const { deps, connect } = setup({
      env: { DATABASE_URL: 'postgresql://u:p@db.cloud-host.net/other' },
    });
    await expect(main([], deps)).rejects.toThrow('ONLINE_DEMO_DATABASE_URL');
    expect(deps.askHidden).toHaveBeenCalledTimes(1);
    expect(connect).not.toHaveBeenCalled();
  });

  it('never connects to a refused target', async () => {
    for (const change of [
      { env: { ONLINE_DEMO_DATABASE_URL: 'postgresql://u:p@localhost/x' } },
      {
        env: {
          ONLINE_DEMO_DATABASE_URL:
            'postgresql://u:p@db.cloud-host.net/skillsphere_demo',
        },
      },
      // Public names that lead to this computer or nowhere.
      { lookup: async () => [{ address: '127.0.0.1' }] },
      {
        lookup: async () => [{ address: '203.0.113.10' }, { address: '::1' }],
      },
      { lookup: async () => [] },
      { lookup: async () => Promise.reject(new Error('ENOTFOUND')) },
    ]) {
      const { deps, connect } = setup(change);
      await expect(main(['--apply'], deps)).rejects.toThrow(Refusal);
      expect(connect).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['without the marker', { marker: null }],
    ['with another marker', { marker: 'production' }],
    ['with a forbidden name', { name: 'skillsphere_test' }],
    ['without migrations', { hasMigrations: false }],
    ['with missing migrations', { migrations: ['1_init', '2_phase11'] }],
  ])('changes nothing in a database %s', async (_, found) => {
    const { deps, creates, $disconnect } = setup({}, found);
    await expect(main(['--apply'], deps)).rejects.toThrow(Refusal);
    expect(creates()).toBe(0);
    expect($disconnect).toHaveBeenCalled();
  });

  it('refuses different passwords and unknown options before connecting', async () => {
    const { deps, answers, connect } = setup();
    answers.push(PASSWORD, `${PASSWORD}x`);
    await expect(main(['--apply'], deps)).rejects.toThrow('different');
    await expect(main(['--aply'], deps)).rejects.toThrow('--apply');
    await expect(main(['--apply', '--dry-run'], deps)).rejects.toThrow(
      '--apply',
    );
    expect(connect).not.toHaveBeenCalled();
  });

  it('contains no way to migrate, reset, change or delete, and reads no .env', () => {
    const directory = new URL('./', import.meta.url);
    const code = readdirSync(directory)
      .filter((name) => !name.endsWith('.spec.ts'))
      .map((name) => readFileSync(new URL(name, directory), 'utf8'))
      .join('\n')
      .replace(/\/\*[^]*?\*\/|\/\/.*$/gm, ''); // Comments.
    expect(code).not.toMatch(
      /dotenv|child_process|\.(?:update|upsert|delete)(?:Many)?\(|ExecuteRawUnsafe|\b(?:TRUNCATE|DROP|DELETE FROM|UPDATE)\b|'ADMIN'/i,
    );
  });
});

describe('askHidden', () => {
  function terminal(isTTY = true) {
    const input = Object.assign(new EventEmitter(), {
      isTTY,
      setRawMode: vi.fn(),
      resume: vi.fn(),
      pause: vi.fn(),
    });
    const shown: string[] = [];
    const answer = askHidden(
      'Secret: ',
      input as unknown as Parameters<typeof askHidden>[1],
      (text) => void shown.push(text),
    );
    return { input, shown, answer };
  }

  it('returns what was typed without showing it', async () => {
    const { input, shown, answer } = terminal();
    for (const part of ['hunteX', '\u007f', '\b', 'er2', '\r']) {
      input.emit('data', Buffer.from(part));
    }
    expect(await answer).toBe('hunter2');
    expect(shown).toEqual(['Secret: ', '\n']);
    expect(input.setRawMode.mock.calls).toEqual([[true], [false]]);
    expect(input.listenerCount('data')).toBe(0);
  });

  it('stops on Ctrl+C and outside a terminal', async () => {
    const { input, answer } = terminal();
    input.emit('data', Buffer.from('abc\u0003'));
    await expect(answer).rejects.toThrow('Cancelled');
    await expect(terminal(false).answer).rejects.toThrow('terminal');
  });
});
