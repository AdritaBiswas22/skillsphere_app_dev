/**
 * SkillSphere development seed data.
 * Run with: npm run db:seed   (configured in prisma.config.ts)
 *
 * Safety:
 *  - Only creates rows that are missing; it never updates or deletes existing rows,
 *    so it is safe to run repeatedly and never overwrites your changes.
 *  - Everything runs in one transaction: on any error nothing is written.
 *  - Refuses to run when NODE_ENV=production.
 *
 * All data is fictional. Domains use the reserved ".example" top-level domain
 * (RFC 2606 / RFC 6761), so they can never belong to a real university or person.
 */
import { randomBytes } from 'node:crypto';
import { config } from 'dotenv';
import { hashPassword } from '../src/common/security/password-hash.js';
import { createPgAdapter } from '../src/prisma/pg-adapter.js';
import {
  type Prisma,
  PrismaClient,
  type ProficiencyLevel,
  type UserRole,
  type UserSkillType,
  type UserStatus,
} from '../src/generated/prisma/client.js';
import {
  domainCandidates,
  extractEmailDomain,
  findMatchingDomain,
} from '../src/modules/universities/email-domain.js';

config({ quiet: true });

// ─────────────────────────────────────────────────────────────────────────────
// Seed data
// ─────────────────────────────────────────────────────────────────────────────

interface SeedUniversity {
  slug: string;
  name: string;
  shortName: string;
  country: string;
  city: string;
  websiteUrl: string;
  isActive: boolean;
  domains: { domain: string; allowSubdomains: boolean; isActive?: boolean }[];
}

const universities: SeedUniversity[] = [
  {
    slug: 'northbridge-university',
    name: 'Northbridge University',
    shortName: 'NBU',
    country: 'GB',
    city: 'Northbridge',
    websiteUrl: 'https://www.northbridge.example',
    isActive: true,
    // Every department sub-domain (student., maths., cs. ...) is accepted.
    domains: [{ domain: 'northbridge.example', allowSubdomains: true }],
  },
  {
    slug: 'eastlake-institute-of-technology',
    name: 'Eastlake Institute of Technology',
    shortName: 'EIT',
    country: 'US',
    city: 'Eastlake',
    websiteUrl: 'https://www.eastlake-tech.example',
    isActive: true,
    domains: [
      { domain: 'students.eastlake-tech.example', allowSubdomains: false },
      // A retired domain: kept for history but no longer accepted.
      { domain: 'eit-legacy.example', allowSubdomains: false, isActive: false },
    ],
  },
  {
    slug: 'riverside-college-of-arts',
    name: 'Riverside College of Arts',
    shortName: 'RCA',
    country: 'IN',
    city: 'Riverside',
    websiteUrl: 'https://www.riverside-arts.example',
    isActive: true,
    domains: [{ domain: 'riverside-arts.example', allowSubdomains: false }],
  },
  {
    slug: 'summit-polytechnic-institute',
    name: 'Summit Polytechnic Institute',
    shortName: 'SPI',
    country: 'AU',
    city: 'Summit',
    websiteUrl: 'https://www.summit-poly.example',
    // Onboarding not finished: registrations are closed.
    isActive: false,
    domains: [{ domain: 'summit-poly.example', allowSubdomains: false }],
  },
];

/** [slug, name, description] */
type SeedSkill = [string, string, string];

interface SeedCategory {
  slug: string;
  name: string;
  icon: string;
  description: string;
  skills: SeedSkill[];
}

const categories: SeedCategory[] = [
  {
    slug: 'programming-tech',
    name: 'Programming & Tech',
    icon: 'code',
    description: 'Software development, tools and computer science.',
    skills: [
      [
        'python',
        'Python',
        'General-purpose programming, scripting and automation.',
      ],
      ['javascript', 'JavaScript', 'Programming for web browsers and Node.js.'],
      [
        'flutter-development',
        'Flutter Development',
        'Cross-platform mobile apps with Flutter and Dart.',
      ],
      [
        'sql-databases',
        'SQL & Databases',
        'Designing and querying relational databases.',
      ],
      [
        'git-github',
        'Git & GitHub',
        'Version control and collaborating on code.',
      ],
    ],
  },
  {
    slug: 'data-ai',
    name: 'Data & AI',
    icon: 'analytics',
    description: 'Working with data, statistics tools and machine learning.',
    skills: [
      [
        'data-analysis',
        'Data Analysis',
        'Cleaning, exploring and visualising data.',
      ],
      [
        'machine-learning',
        'Machine Learning',
        'Building and evaluating predictive models.',
      ],
      [
        'spreadsheets',
        'Excel & Spreadsheets',
        'Formulas, pivot tables and charts.',
      ],
    ],
  },
  {
    slug: 'languages',
    name: 'Languages',
    icon: 'translate',
    description: 'Speaking, reading and writing in other languages.',
    skills: [
      [
        'english-conversation',
        'English Conversation',
        'Speaking practice and everyday fluency.',
      ],
      ['spanish', 'Spanish', 'Spanish for beginners to advanced speakers.'],
      ['bengali', 'Bengali', 'Reading, writing and conversation in Bengali.'],
      [
        'japanese',
        'Japanese',
        'Hiragana, katakana and conversational Japanese.',
      ],
    ],
  },
  {
    slug: 'design-creative',
    name: 'Design & Creative',
    icon: 'palette',
    description: 'Visual design, media production and creative tools.',
    skills: [
      [
        'ui-ux-design',
        'UI/UX Design',
        'User research, wireframes and app interface design.',
      ],
      [
        'graphic-design',
        'Graphic Design',
        'Layouts, typography and visual identity.',
      ],
      [
        'photography',
        'Photography',
        'Composition, lighting and photo editing.',
      ],
      [
        'video-editing',
        'Video Editing',
        'Cutting, colour and sound for video.',
      ],
    ],
  },
  {
    slug: 'music',
    name: 'Music',
    icon: 'music_note',
    description: 'Instruments, singing and music theory.',
    skills: [
      ['guitar', 'Guitar', 'Chords, strumming and fingerstyle guitar.'],
      ['piano', 'Piano', 'Reading music and playing piano.'],
      ['singing', 'Singing', 'Breathing, pitch and vocal technique.'],
    ],
  },
  {
    slug: 'academics',
    name: 'Academics',
    icon: 'school',
    description: 'Help with university subjects and study skills.',
    skills: [
      ['calculus', 'Calculus', 'Limits, derivatives and integrals.'],
      [
        'statistics',
        'Statistics',
        'Probability, distributions and hypothesis testing.',
      ],
      ['physics', 'Physics', 'Mechanics, electricity and modern physics.'],
      [
        'academic-writing',
        'Academic Writing',
        'Essays, reports and referencing.',
      ],
    ],
  },
  {
    slug: 'career-soft-skills',
    name: 'Career & Soft Skills',
    icon: 'work',
    description: 'Communication and career preparation.',
    skills: [
      ['public-speaking', 'Public Speaking', 'Presenting with confidence.'],
      [
        'resume-writing',
        'Resume Writing',
        'CVs and cover letters that stand out.',
      ],
      [
        'interview-preparation',
        'Interview Preparation',
        'Practice for job and internship interviews.',
      ],
    ],
  },
];

interface SeedUser {
  email: string;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  /** University slug, or null for platform admins. */
  university: string | null;
  profile: Prisma.ProfileCreateWithoutUserInput;
  skills: {
    skill: string;
    type: UserSkillType;
    level: ProficiencyLevel;
    description?: string;
  }[];
}

const users: SeedUser[] = [
  {
    email: 'admin@skillsphere.example',
    role: 'ADMIN',
    status: 'ACTIVE',
    emailVerified: true,
    university: null,
    profile: {
      fullName: 'Platform Admin',
      firstName: 'Platform',
      lastName: 'Admin',
      displayName: 'SkillSphere Admin',
      timezone: 'UTC',
      languages: ['en'],
      isDiscoverable: false,
    },
    skills: [],
  },
  {
    email: 'maya.fernandes@student.northbridge.example',
    role: 'STUDENT',
    status: 'ACTIVE',
    emailVerified: true,
    university: 'northbridge-university',
    profile: {
      fullName: 'Maya Fernandes',
      firstName: 'Maya',
      lastName: 'Fernandes',
      displayName: 'Maya F.',
      headline: 'CS student who loves teaching Python',
      bio: 'Third-year computer science student. Happy to help with Python and Git; looking for someone to start me off on guitar.',
      fieldOfStudy: 'Computer Science',
      studyLevel: 'UNDERGRADUATE',
      yearOfStudy: 3,
      timezone: 'Europe/London',
      languages: ['en', 'pt'],
    },
    skills: [
      {
        skill: 'python',
        type: 'TEACH',
        level: 'ADVANCED',
        description: 'Python basics, automation scripts and pandas.',
      },
      { skill: 'git-github', type: 'TEACH', level: 'INTERMEDIATE' },
      { skill: 'guitar', type: 'LEARN', level: 'BEGINNER' },
      { skill: 'japanese', type: 'LEARN', level: 'BEGINNER' },
    ],
  },
  {
    email: 'leo.okafor@students.eastlake-tech.example',
    role: 'STUDENT',
    status: 'ACTIVE',
    emailVerified: true,
    university: 'eastlake-institute-of-technology',
    profile: {
      fullName: 'Leo Okafor',
      firstName: 'Leo',
      lastName: 'Okafor',
      displayName: 'Leo O.',
      headline: 'Data science postgrad - ML and stats tutor',
      fieldOfStudy: 'Data Science',
      studyLevel: 'POSTGRADUATE',
      yearOfStudy: 1,
      timezone: 'America/New_York',
      languages: ['en'],
    },
    skills: [
      { skill: 'machine-learning', type: 'TEACH', level: 'ADVANCED' },
      {
        skill: 'statistics',
        type: 'TEACH',
        level: 'EXPERT',
        description: 'Hypothesis testing and regression for coursework.',
      },
      { skill: 'public-speaking', type: 'LEARN', level: 'INTERMEDIATE' },
      { skill: 'flutter-development', type: 'LEARN', level: 'BEGINNER' },
    ],
  },
  {
    email: 'sara.lindqvist@riverside-arts.example',
    role: 'STUDENT',
    status: 'ACTIVE',
    emailVerified: true,
    university: 'riverside-college-of-arts',
    profile: {
      fullName: 'Sara Lindqvist',
      firstName: 'Sara',
      lastName: 'Lindqvist',
      displayName: 'Sara L.',
      headline: 'Designer learning to code',
      fieldOfStudy: 'Graphic Design',
      studyLevel: 'UNDERGRADUATE',
      yearOfStudy: 2,
      timezone: 'Asia/Kolkata',
      languages: ['en', 'sv'],
    },
    skills: [
      {
        skill: 'ui-ux-design',
        type: 'TEACH',
        level: 'ADVANCED',
        description: 'Figma, wireframes and usability testing.',
      },
      { skill: 'photography', type: 'TEACH', level: 'INTERMEDIATE' },
      { skill: 'python', type: 'LEARN', level: 'BEGINNER' },
      { skill: 'data-analysis', type: 'LEARN', level: 'BEGINNER' },
    ],
  },
  {
    email: 'rahul.banerjee@maths.northbridge.example',
    role: 'STUDENT',
    status: 'ACTIVE',
    emailVerified: true,
    university: 'northbridge-university',
    profile: {
      fullName: 'Rahul Banerjee',
      firstName: 'Rahul',
      lastName: 'Banerjee',
      displayName: 'Rahul B.',
      headline: 'Maths PhD student - calculus made simple',
      fieldOfStudy: 'Mathematics',
      studyLevel: 'DOCTORAL',
      yearOfStudy: 2,
      timezone: 'Europe/London',
      languages: ['en', 'bn', 'hi'],
    },
    skills: [
      { skill: 'calculus', type: 'TEACH', level: 'EXPERT' },
      { skill: 'bengali', type: 'TEACH', level: 'EXPERT' },
      { skill: 'piano', type: 'LEARN', level: 'BEGINNER' },
      { skill: 'ui-ux-design', type: 'LEARN', level: 'BEGINNER' },
    ],
  },
  {
    email: 'nadia.rahman@students.eastlake-tech.example',
    role: 'STUDENT',
    // Registered but has not verified her university email yet.
    status: 'PENDING_VERIFICATION',
    emailVerified: false,
    university: 'eastlake-institute-of-technology',
    profile: {
      fullName: 'Nadia Rahman',
      firstName: 'Nadia',
      lastName: 'Rahman',
      displayName: 'Nadia R.',
      fieldOfStudy: 'Business Administration',
      studyLevel: 'UNDERGRADUATE',
      yearOfStudy: 1,
      timezone: 'America/Chicago',
      languages: ['en'],
    },
    skills: [{ skill: 'spreadsheets', type: 'LEARN', level: 'BEGINNER' }],
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Seeding logic
// ─────────────────────────────────────────────────────────────────────────────

function must<K, V>(map: Map<K, V>, key: K, what: string): V {
  const value = map.get(key);
  if (value === undefined)
    throw new Error(`Seed data error: unknown ${what} "${String(key)}"`);
  return value;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed: NODE_ENV is "production".');
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new Error('DATABASE_URL is not set (see .env.example).');

  const seedPassword = process.env.SEED_USER_PASSWORD?.trim() || undefined;
  if (seedPassword !== undefined && seedPassword.length < 12) {
    throw new Error('SEED_USER_PASSWORD must be at least 12 characters.');
  }

  const prisma = new PrismaClient({
    // UTC session, like every connection of the app (src/prisma/pg-adapter.ts).
    adapter: createPgAdapter(connectionString),
  });
  try {
    // Argon2id is deliberately slow, so hash only for accounts that don't exist yet.
    const existing = new Set(
      (
        await prisma.user.findMany({
          where: { email: { in: users.map((u) => u.email) } },
          select: { email: true },
        })
      ).map((u) => u.email),
    );
    const newPasswordHashes = new Map<string, string>();
    for (const u of users.filter((user) => !existing.has(user.email))) {
      newPasswordHashes.set(
        u.email,
        await hashPassword(
          seedPassword ?? randomBytes(32).toString('base64url'),
        ),
      );
    }

    await prisma.$transaction(
      async (tx) => {
        // 1. Universities and their email domains
        const universityIds = new Map<string, string>();
        for (const { domains, ...university } of universities) {
          const row = await tx.university.upsert({
            where: { slug: university.slug },
            update: {},
            create: university,
            select: { id: true },
          });
          universityIds.set(university.slug, row.id);
          for (const domain of domains) {
            await tx.universityDomain.upsert({
              where: { domain: domain.domain },
              update: {},
              create: { ...domain, universityId: row.id },
            });
          }
        }

        // 2. Skill categories and skills
        const skillIds = new Map<string, string>();
        for (const [index, { skills, ...category }] of categories.entries()) {
          const row = await tx.skillCategory.upsert({
            where: { slug: category.slug },
            update: {},
            create: { ...category, sortOrder: (index + 1) * 10 },
            select: { id: true },
          });
          for (const [slug, name, description] of skills) {
            const skill = await tx.skill.upsert({
              where: { slug },
              update: {},
              create: { slug, name, description, categoryId: row.id },
              select: { id: true },
            });
            skillIds.set(slug, skill.id);
          }
        }

        // 3. Users, profiles and their teach/learn skills
        for (const u of users) {
          const universityId = u.university
            ? must(universityIds, u.university, 'university')
            : null;

          let user = await tx.user.findUnique({
            where: { email: u.email },
            select: { id: true },
          });
          if (!user) {
            user = await tx.user.create({
              data: {
                email: u.email,
                passwordHash: must(
                  newPasswordHashes,
                  u.email,
                  'password hash for',
                ),
                role: u.role,
                status: u.status,
                emailVerifiedAt: u.emailVerified ? new Date() : null,
                universityId,
              },
              select: { id: true },
            });
          }

          await tx.profile.upsert({
            where: { userId: user.id },
            update: {},
            create: { ...u.profile, userId: user.id },
          });

          for (const s of u.skills) {
            const skillId = must(skillIds, s.skill, 'skill');
            await tx.userSkill.upsert({
              where: {
                userId_skillId_type: { userId: user.id, skillId, type: s.type },
              },
              update: {},
              create: {
                userId: user.id,
                skillId,
                type: s.type,
                level: s.level,
                description: s.description,
              },
            });
          }
        }

        // 4. Self-check: every student's email domain must resolve to their university.
        for (const u of users.filter((user) => user.university)) {
          const domain = extractEmailDomain(u.email);
          if (!domain)
            throw new Error(`Seed data error: invalid email ${u.email}`);
          const rules = await tx.universityDomain.findMany({
            where: { domain: { in: domainCandidates(domain) }, isActive: true },
          });
          const match = findMatchingDomain(domain, rules);
          const expected = must(
            universityIds,
            u.university as string,
            'university',
          );
          if (match?.universityId !== expected) {
            throw new Error(
              `Seed data error: ${u.email} does not resolve to ${u.university}`,
            );
          }
        }
      },
      { timeout: 60_000 },
    );

    // Summary (no secrets)
    const counts = {
      universities: await prisma.university.count(),
      universityDomains: await prisma.universityDomain.count(),
      skillCategories: await prisma.skillCategory.count(),
      skills: await prisma.skill.count(),
      users: await prisma.user.count(),
      profiles: await prisma.profile.count(),
      userSkills: await prisma.userSkill.count(),
    };
    console.log('Seed complete. Rows now in the database:');
    console.table(counts);
    console.log(
      newPasswordHashes.size === 0
        ? 'All demo accounts already existed - nothing was changed.'
        : seedPassword
          ? `Created ${newPasswordHashes.size} demo account(s); they use SEED_USER_PASSWORD from .env.`
          : `Created ${newPasswordHashes.size} demo account(s) with random, unusable passwords (SEED_USER_PASSWORD not set).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
