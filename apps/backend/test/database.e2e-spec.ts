import { createHash, randomUUID } from 'node:crypto';
import { config } from 'dotenv';
import { type Prisma, PrismaClient } from '../src/generated/prisma/client.js';
import { createPgAdapter } from '../src/prisma/pg-adapter.js';
import {
  domainCandidates,
  extractEmailDomain,
  findMatchingDomain,
} from '../src/modules/universities/email-domain.js';

config({ quiet: true });

/**
 * Database schema tests against the real local PostgreSQL database.
 *
 * Every test runs inside a transaction that is ALWAYS rolled back, so nothing
 * is ever left behind. The final test checks that row counts are unchanged.
 */

type Tx = Prisma.TransactionClient;

/** Thrown at the end of a test transaction to undo everything it wrote. */
class Rollback extends Error {}

/** Has the shape of an Argon2id hash (enough for the CHECK constraint); tests never log in. */
const FAKE_ARGON2_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$c29tZWhhc2g';
const sha256Hex = (value: string) =>
  createHash('sha256').update(value).digest('hex');

describe('Database schema (e2e): relationships and constraints', () => {
  let prisma: PrismaClient;
  let countsBefore: Record<string, number>;

  const countAll = async () => ({
    universities: await prisma.university.count(),
    universityDomains: await prisma.universityDomain.count(),
    users: await prisma.user.count(),
    profiles: await prisma.profile.count(),
    refreshTokens: await prisma.refreshToken.count(),
    oneTimeTokens: await prisma.oneTimeToken.count(),
    skillCategories: await prisma.skillCategory.count(),
    skills: await prisma.skill.count(),
    userSkills: await prisma.userSkill.count(),
  });

  /** Runs `fn` in a transaction that is always rolled back afterwards. */
  async function inRollback(fn: (tx: Tx) => Promise<void>): Promise<void> {
    await expect(
      prisma.$transaction(
        async (tx) => {
          await fn(tx);
          throw new Rollback();
        },
        { timeout: 20_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  /** Runs `fn` in a rolled-back transaction and returns the database error it caused. */
  async function databaseError(
    fn: (tx: Tx) => Promise<unknown>,
  ): Promise<unknown> {
    try {
      await prisma.$transaction(
        async (tx) => {
          await fn(tx);
          throw new Rollback();
        },
        { timeout: 20_000 },
      );
    } catch (error) {
      if (error instanceof Rollback) {
        throw new Error(
          'Expected the database to reject this, but it was accepted',
        );
      }
      return error;
    }
    throw new Error('unreachable');
  }

  /** Error message + metadata as one string, to look for a constraint name. */
  function describeError(error: unknown): string {
    if (!(error instanceof Error)) return String(error);
    const meta = (error as { meta?: unknown }).meta;
    return `${error.message} ${JSON.stringify(meta ?? {})}`;
  }

  async function expectCheckViolation(
    fn: (tx: Tx) => Promise<unknown>,
    constraint: string,
  ) {
    expect(describeError(await databaseError(fn))).toContain(constraint);
  }

  async function expectErrorCode(
    fn: (tx: Tx) => Promise<unknown>,
    code: string,
  ) {
    expect(await databaseError(fn)).toMatchObject({ code });
  }

  /** A university (with a sub-domain-friendly domain), a category, 3 skills and one student. */
  async function createFixture(tx: Tx) {
    const id = randomUUID().slice(0, 8);
    const university = await tx.university.create({
      data: {
        name: `Test University ${id}`,
        slug: `test-university-${id}`,
        country: 'GB',
        domains: {
          create: [{ domain: `test-${id}.example`, allowSubdomains: true }],
        },
      },
    });
    const category = await tx.skillCategory.create({
      data: { name: `Test Category ${id}`, slug: `test-category-${id}` },
    });
    const skills = [];
    for (const n of [1, 2, 3]) {
      skills.push(
        await tx.skill.create({
          data: {
            name: `Test Skill ${n} ${id}`,
            slug: `test-skill-${n}-${id}`,
            categoryId: category.id,
          },
        }),
      );
    }
    const user = await tx.user.create({
      data: {
        email: `student-${id}@cs.test-${id}.example`,
        passwordHash: FAKE_ARGON2_HASH,
        universityId: university.id,
        profile: {
          create: {
            fullName: 'Test Student',
            displayName: 'Test S.',
          },
        },
      },
    });
    return { id, university, category, skills, user };
  }

  beforeAll(async () => {
    prisma = new PrismaClient({
      adapter: createPgAdapter(process.env.DATABASE_URL as string),
    });
    countsBefore = await countAll();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ───────────────────────────── Relationships ─────────────────────────────

  describe('relationships', () => {
    it('links a student to one university and exactly one profile, with sensible defaults', async () => {
      await inRollback(async (tx) => {
        const fx = await createFixture(tx);

        const user = await tx.user.findUniqueOrThrow({
          where: { id: fx.user.id },
          include: { university: true, profile: true },
        });

        expect(user.university?.id).toBe(fx.university.id);
        expect(user.profile?.userId).toBe(fx.user.id);
        expect(user.role).toBe('STUDENT');
        expect(user.status).toBe('PENDING_VERIFICATION');
        expect(user.emailVerifiedAt).toBeNull();
        expect(user.profile).toMatchObject({
          timezone: 'UTC',
          languages: [],
          isDiscoverable: true,
        });
      });
    });

    it('lets a student teach several skills and learn others (many-to-many)', async () => {
      await inRollback(async (tx) => {
        const fx = await createFixture(tx);
        const [a, b, c] = fx.skills;
        await tx.userSkill.createMany({
          data: [
            {
              userId: fx.user.id,
              skillId: a.id,
              type: 'TEACH',
              level: 'ADVANCED',
            },
            {
              userId: fx.user.id,
              skillId: b.id,
              type: 'TEACH',
              level: 'INTERMEDIATE',
            },
            {
              userId: fx.user.id,
              skillId: c.id,
              type: 'LEARN',
              level: 'BEGINNER',
            },
          ],
        });

        const user = await tx.user.findUniqueOrThrow({
          where: { id: fx.user.id },
          include: { skills: true },
        });
        expect(user.skills.filter((s) => s.type === 'TEACH')).toHaveLength(2);
        expect(user.skills.filter((s) => s.type === 'LEARN')).toHaveLength(1);

        // Discovery query: "who teaches skill A?"
        const teachers = await tx.userSkill.findMany({
          where: { skillId: a.id, type: 'TEACH' },
          include: { user: { include: { profile: true } } },
        });
        expect(teachers.map((t) => t.user.profile?.displayName)).toEqual([
          'Test S.',
        ]);
      });
    });

    it('resolves a university from a student email domain (verification support)', async () => {
      await inRollback(async (tx) => {
        const fx = await createFixture(tx);
        await tx.universityDomain.createMany({
          data: [
            {
              universityId: fx.university.id,
              domain: `exact-${fx.id}.example`,
              allowSubdomains: false,
            },
            {
              universityId: fx.university.id,
              domain: `old-${fx.id}.example`,
              isActive: false,
            },
          ],
        });

        const resolve = async (email: string) => {
          const domain = extractEmailDomain(email);
          if (!domain) return null;
          const rules = await tx.universityDomain.findMany({
            where: {
              domain: { in: domainCandidates(domain) },
              isActive: true,
              university: { isActive: true },
            },
          });
          return findMatchingDomain(domain, rules)?.universityId ?? null;
        };

        expect(await resolve(`ana@test-${fx.id}.example`)).toBe(
          fx.university.id,
        );
        expect(await resolve(`ana@cs.test-${fx.id}.example`)).toBe(
          fx.university.id,
        ); // sub-domain allowed
        expect(await resolve(`ana@exact-${fx.id}.example`)).toBe(
          fx.university.id,
        );
        expect(await resolve(`ana@sub.exact-${fx.id}.example`)).toBeNull(); // sub-domain not allowed
        expect(await resolve(`ana@old-${fx.id}.example`)).toBeNull(); // inactive domain
        expect(await resolve(`ana@unknown-${fx.id}.example`)).toBeNull();

        await tx.university.update({
          where: { id: fx.university.id },
          data: { isActive: false },
        });
        expect(await resolve(`ana@test-${fx.id}.example`)).toBeNull(); // inactive university
      });
    });

    it('deleting a user also deletes their profile, skills and refresh tokens (cascade)', async () => {
      await inRollback(async (tx) => {
        const fx = await createFixture(tx);
        await tx.userSkill.create({
          data: {
            userId: fx.user.id,
            skillId: fx.skills[0].id,
            type: 'TEACH',
            level: 'EXPERT',
          },
        });
        await tx.refreshToken.create({
          data: {
            userId: fx.user.id,
            tokenHash: sha256Hex(randomUUID()),
            familyId: randomUUID(),
            expiresAt: new Date(Date.now() + 86_400_000),
          },
        });

        await tx.user.delete({ where: { id: fx.user.id } });

        expect(await tx.profile.count({ where: { userId: fx.user.id } })).toBe(
          0,
        );
        expect(
          await tx.userSkill.count({ where: { userId: fx.user.id } }),
        ).toBe(0);
        expect(
          await tx.refreshToken.count({ where: { userId: fx.user.id } }),
        ).toBe(0);
      });
    });

    it('deleting a university without students also deletes its domains (cascade)', async () => {
      await inRollback(async (tx) => {
        const id = randomUUID().slice(0, 8);
        const university = await tx.university.create({
          data: {
            name: `Empty University ${id}`,
            slug: `empty-university-${id}`,
            country: 'US',
            domains: { create: [{ domain: `empty-${id}.example` }] },
          },
        });

        await tx.university.delete({ where: { id: university.id } });

        expect(
          await tx.universityDomain.count({
            where: { universityId: university.id },
          }),
        ).toBe(0);
      });
    });
  });

  // ───────────────────────────── Unique constraints ─────────────────────────────

  describe('unique constraints', () => {
    it('rejects a second account with the same email', async () => {
      await expectErrorCode(async (tx) => {
        const fx = await createFixture(tx);
        await tx.user.create({
          data: { email: fx.user.email, passwordHash: FAKE_ARGON2_HASH },
        });
      }, 'P2002');
    });

    it('rejects a second profile for the same user (strict one-to-one)', async () => {
      await expectErrorCode(async (tx) => {
        const fx = await createFixture(tx);
        await tx.profile.create({
          data: {
            userId: fx.user.id,
            fullName: 'Duplicate Profile',
            displayName: 'Dup',
          },
        });
      }, 'P2002');
    });

    it('rejects the same email domain for two universities', async () => {
      await expectErrorCode(async (tx) => {
        const fx = await createFixture(tx);
        await tx.university.create({
          data: {
            name: `Other University ${fx.id}`,
            slug: `other-university-${fx.id}`,
            country: 'US',
            domains: { create: [{ domain: `test-${fx.id}.example` }] },
          },
        });
      }, 'P2002');
    });

    it('rejects listing the same skill twice with the same type', async () => {
      await expectErrorCode(async (tx) => {
        const fx = await createFixture(tx);
        const entry = {
          userId: fx.user.id,
          skillId: fx.skills[0].id,
          type: 'TEACH' as const,
          level: 'ADVANCED' as const,
        };
        await tx.userSkill.create({ data: entry });
        await tx.userSkill.create({ data: entry });
      }, 'P2002');
    });
  });

  // ───────────────────────────── CHECK constraints ─────────────────────────────

  describe('CHECK constraints', () => {
    it('rejects an email that is not lower-case', async () => {
      await expectCheckViolation(
        (tx) =>
          tx.user.create({
            data: {
              email: 'Mixed.Case@Test.example',
              passwordHash: FAKE_ARGON2_HASH,
            },
          }),
        'users_email_lowercase',
      );
    });

    it('rejects a plain-text password (only Argon2id hashes are allowed)', async () => {
      await expectCheckViolation(
        (tx) =>
          tx.user.create({
            data: {
              email: `plain-${randomUUID()}@test.example`,
              passwordHash: 'MyPassword123!',
            },
          }),
        'users_password_hash_argon2id',
      );
    });

    it('rejects a raw refresh token but accepts its SHA-256 digest', async () => {
      await expectCheckViolation(async (tx) => {
        const fx = await createFixture(tx);
        await tx.refreshToken.create({
          data: {
            userId: fx.user.id,
            tokenHash:
              'raw-refresh-token-value-that-is-not-a-hash-0123456789abcdefABCD',
            familyId: randomUUID(),
            expiresAt: new Date(Date.now() + 86_400_000),
          },
        });
      }, 'refresh_tokens_token_hash_sha256');

      await inRollback(async (tx) => {
        const fx = await createFixture(tx);
        await tx.refreshToken.create({
          data: {
            userId: fx.user.id,
            tokenHash: sha256Hex('raw-refresh-token'),
            familyId: randomUUID(),
            expiresAt: new Date(Date.now() + 86_400_000),
          },
        });
      });
    });

    it.each(['Upper.Example', 'name@domain.example', 'nodot'])(
      'rejects the badly formatted domain "%s"',
      async (domain) => {
        await expectCheckViolation(async (tx) => {
          const fx = await createFixture(tx);
          await tx.universityDomain.create({
            data: { universityId: fx.university.id, domain },
          });
        }, 'university_domains_domain_format');
      },
    );

    it('rejects a country that is not a 2-letter upper-case code', async () => {
      await expectCheckViolation(
        (tx) =>
          tx.university.create({
            data: {
              name: `Bad ${randomUUID()}`,
              slug: `bad-${randomUUID()}`,
              country: 'gb',
            },
          }),
        'universities_country_iso2',
      );
    });

    it('rejects a year of study outside 1-10 but accepts a valid one', async () => {
      await expectCheckViolation(async (tx) => {
        const fx = await createFixture(tx);
        await tx.profile.update({
          where: { userId: fx.user.id },
          data: { yearOfStudy: 11 },
        });
      }, 'profiles_year_of_study_range');

      await inRollback(async (tx) => {
        const fx = await createFixture(tx);
        await tx.profile.update({
          where: { userId: fx.user.id },
          data: { yearOfStudy: 4 },
        });
      });
    });

    it('rejects a raw email token but accepts its SHA-256 digest (one_time_tokens)', async () => {
      const base = {
        purpose: 'EMAIL_VERIFICATION' as const,
        expiresAt: new Date(Date.now() + 60_000),
      };
      await expectCheckViolation(async (tx) => {
        const fx = await createFixture(tx);
        await tx.oneTimeToken.create({
          data: {
            ...base,
            userId: fx.user.id,
            tokenHash:
              'raw-email-token-not-a-hash-0123456789abcdefghijklmnopqrstuvwx',
          },
        });
      }, 'one_time_tokens_token_hash_sha256');

      await inRollback(async (tx) => {
        const fx = await createFixture(tx);
        await tx.oneTimeToken.create({
          data: {
            ...base,
            userId: fx.user.id,
            tokenHash: sha256Hex('raw-email-token'),
          },
        });
      });
    });

    it('requires revoked_at and revoked_reason to be set together', async () => {
      const token = () => ({
        tokenHash: sha256Hex(randomUUID()),
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      await expectCheckViolation(async (tx) => {
        const fx = await createFixture(tx);
        await tx.refreshToken.create({
          data: { ...token(), userId: fx.user.id, revokedAt: new Date() },
        });
      }, 'refresh_tokens_revoked_reason_consistent');
      await expectCheckViolation(async (tx) => {
        const fx = await createFixture(tx);
        await tx.refreshToken.create({
          data: { ...token(), userId: fx.user.id, revokedReason: 'LOGOUT' },
        });
      }, 'refresh_tokens_revoked_reason_consistent');
    });

    it('rejects a blank full name', async () => {
      await expectCheckViolation(async (tx) => {
        const fx = await createFixture(tx);
        await tx.profile.update({
          where: { userId: fx.user.id },
          data: { fullName: '   ' },
        });
      }, 'profiles_full_name_not_blank');
    });
  });

  // ───────────────────────────── Delete protection (RESTRICT) ─────────────────────────────

  describe('delete protection', () => {
    it('cannot delete a university that still has students', async () => {
      await expectErrorCode(async (tx) => {
        const fx = await createFixture(tx);
        await tx.university.delete({ where: { id: fx.university.id } });
      }, 'P2003');
    });

    it('cannot delete a skill that a student has listed', async () => {
      await expectErrorCode(async (tx) => {
        const fx = await createFixture(tx);
        await tx.userSkill.create({
          data: {
            userId: fx.user.id,
            skillId: fx.skills[0].id,
            type: 'LEARN',
            level: 'BEGINNER',
          },
        });
        await tx.skill.delete({ where: { id: fx.skills[0].id } });
      }, 'P2003');
    });

    it('cannot delete a category that still contains skills', async () => {
      await expectErrorCode(async (tx) => {
        const fx = await createFixture(tx);
        await tx.skillCategory.delete({ where: { id: fx.category.id } });
      }, 'P2003');
    });
  });

  // ───────────────────────────── Safety net ─────────────────────────────

  it('leaves the database exactly as it found it', async () => {
    expect(await countAll()).toEqual(countsBefore);
  });
});
