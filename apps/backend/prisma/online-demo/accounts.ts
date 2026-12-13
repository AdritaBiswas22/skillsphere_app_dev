import { hashPassword } from '../../src/common/security/password-hash.js';
import { generateSecureToken } from '../../src/common/security/tokens.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import {
  type DemoStudent,
  newStudent,
  STUDENTS,
  UNIVERSITIES,
} from '../demo/students.js';
import { SKILL_CATEGORIES } from '../skill-catalogue.js';
import { Refusal } from './target.js';

const DAY = 86_400_000;
export const MIN_PASSWORD_LENGTH = 16;

/** The tables this script uses, with only the calls it needs: none of them can change or delete. */
export interface Database {
  user: Pick<Prisma.TransactionClient['user'], 'findMany' | 'create'>;
  university: Pick<
    Prisma.TransactionClient['university'],
    'findMany' | 'create'
  >;
  skillCategory: Pick<
    Prisma.TransactionClient['skillCategory'],
    'findMany' | 'create'
  >;
  skill: Pick<Prisma.TransactionClient['skill'], 'findMany' | 'create'>;
}

/** `.invalid` is reserved (RFC 2606): these addresses can never belong to anyone. */
const domainOf = (university: keyof typeof UNIVERSITIES) =>
  `${UNIVERSITIES[university].slug}.example.invalid`;

const emailOf = ({ name, university }: DemoStudent) =>
  `${name.join('.')}@${domainOf(university)}`.toLowerCase();

/** What is missing. Only reads. */
async function findMissing(db: Database) {
  const emails = new Set(
    (
      await db.user.findMany({
        where: { email: { in: STUDENTS.map(emailOf) } },
        select: { email: true },
      })
    ).map(({ email }) => email),
  );
  const slugs = async (
    rows: Promise<{ slug: string }[]>,
  ): Promise<Set<string>> => new Set((await rows).map(({ slug }) => slug));
  const select = { slug: true } as const;
  const universities = await slugs(db.university.findMany({ select }));
  const categories = await slugs(db.skillCategory.findMany({ select }));
  const skills = await slugs(db.skill.findMany({ select }));
  return {
    universities: Object.entries(UNIVERSITIES)
      .filter(([, { slug }]) => !universities.has(slug))
      .map(([key]) => key as keyof typeof UNIVERSITIES),
    categories: SKILL_CATEGORIES.filter(({ slug }) => !categories.has(slug)),
    skills: SKILL_CATEGORIES.flatMap((category) =>
      category.skills
        .filter(([slug]) => !skills.has(slug))
        .map((skill) => ({ category: category.slug, skill })),
    ),
    students: STUDENTS.filter((student) => !emails.has(emailOf(student))),
  };
}

export interface AddOptions {
  /** false = dry run: read and report only. */
  apply: boolean;
  /** For all new accounts. Without it, they get random passwords nobody knows. */
  password?: string;
  log: (line: string) => void;
}

/**
 * Adds the missing synthetic students, with the universities and skills they
 * need. Existing rows are never changed, so it can run again at any time.
 * Creates no administrators.
 */
export async function addAccounts(
  db: Database,
  { apply, password, log }: AddOptions,
): Promise<number> {
  if (password !== undefined && password.length < MIN_PASSWORD_LENGTH) {
    throw new Refusal(
      `The password needs at least ${MIN_PASSWORD_LENGTH} characters.`,
    );
  }
  const missing = await findMissing(db);
  const verb = apply ? 'added' : 'would be added';
  const now = Date.now();

  for (const key of missing.universities) {
    const { domains: _, ...university } = UNIVERSITIES[key];
    if (apply) {
      await db.university.create({
        data: {
          ...university,
          country: 'BD',
          // Only the reserved domain: nobody can register with it.
          domains: { create: [{ domain: domainOf(key) }] },
        },
      });
    }
    log(`University ${verb}: ${university.slug}`);
  }
  for (const { skills: _, ...category } of missing.categories) {
    if (apply) {
      const sortOrder =
        (SKILL_CATEGORIES.findIndex(({ slug }) => slug === category.slug) + 1) *
        10;
      await db.skillCategory.create({ data: { ...category, sortOrder } });
    }
    log(`Skill category ${verb}: ${category.slug}`);
  }
  for (const { category, skill } of missing.skills) {
    const [slug, name, description] = skill;
    if (apply) {
      await db.skill.create({
        data: {
          slug,
          name,
          description,
          category: { connect: { slug: category } },
        },
      });
    }
    log(`Skill ${verb}: ${slug}`);
  }
  for (const student of missing.students) {
    const email = emailOf(student);
    if (apply) {
      const joined = new Date(now - (60 + STUDENTS.indexOf(student) * 2) * DAY);
      await db.user.create({
        data: {
          ...newStudent(student, {
            email,
            // One salt each, so equal passwords don't look equal.
            passwordHash: await hashPassword(password ?? generateSecureToken()),
            joined,
          }),
          role: 'STUDENT',
        },
      });
    }
    log(`Student ${verb}: ${email}`);
  }
  const existing = STUDENTS.length - missing.students.length;
  if (existing > 0) log(`Students already there, not changed: ${existing}`);
  return missing.students.length;
}
