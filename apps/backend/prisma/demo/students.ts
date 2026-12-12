import { hashPassword } from '../../src/common/security/password-hash.js';
import type {
  Prisma,
  PrismaClient,
  ProficiencyLevel,
  StudyLevel,
} from '../../src/generated/prisma/client.js';

const DAY = 86_400_000;

/** East Delta is real; its students here are made up and use another domain. */
export const UNIVERSITIES = {
  eastDelta: {
    slug: 'east-delta-university',
    name: 'East Delta University',
    shortName: 'EDU',
    city: 'Chattogram',
    websiteUrl: 'https://www.eastdelta.edu.bd',
    domains: ['eastdelta-demo.example', 'eastdelta.edu.bd'],
  },
  shapla: {
    slug: 'shapla-university',
    name: 'Shapla University (fictional)',
    shortName: 'SU',
    city: 'Dhaka',
    websiteUrl: 'https://www.shapla.example',
    domains: ['shapla.example'],
  },
  doel: {
    slug: 'doel-institute-of-technology',
    name: 'Doel Institute of Technology (fictional)',
    shortName: 'Doel Tech',
    city: 'Sylhet',
    websiteUrl: 'https://www.doel-tech.example',
    domains: ['doel-tech.example'],
  },
  krishnachura: {
    slug: 'krishnachura-college-of-arts',
    name: 'Krishnachura College of Arts (fictional)',
    shortName: 'KCA',
    city: 'Rajshahi',
    websiteUrl: 'https://www.krishnachura-arts.example',
    domains: ['krishnachura-arts.example'],
  },
};

type SkillRow = [slug: string, level: ProficiencyLevel, description?: string];

export interface DemoStudent {
  name: [first: string, last: string];
  university: keyof typeof UNIVERSITIES;
  field: string;
  study: [StudyLevel, year: number];
  languages: string[];
  headline: string;
  bio: string;
  available: string;
  teaches: SkillRow[];
  learns: SkillRow[];
}

export const STUDENTS: DemoStudent[] = [
  {
    name: ['Maliha', 'Rahman'],
    university: 'shapla',
    field: 'Computer Science',
    study: ['UNDERGRADUATE', 3],
    languages: ['bn', 'en'],
    headline: 'CS student who loves teaching Python',
    bio: 'I live in Dhaka and help my juniors with Python and Git. Looking for someone to start me off on guitar.',
    available: 'Free Sunday and Tuesday evenings, and Saturday mornings.',
    teaches: [
      ['python', 'ADVANCED', 'Python basics, automation scripts and pandas.'],
      ['git-github', 'INTERMEDIATE'],
    ],
    learns: [
      ['guitar', 'BEGINNER'],
      ['japanese', 'BEGINNER'],
    ],
  },
  {
    name: ['Rahul', 'Das'],
    university: 'shapla',
    field: 'Mathematics',
    study: ['DOCTORAL', 2],
    languages: ['bn', 'en', 'hi'],
    headline: 'Calculus made simple',
    bio: 'I explain calculus with pictures instead of formulas. I also help friends from abroad with Bengali, and would love to play the piano.',
    available: 'Free weekday afternoons.',
    teaches: [
      [
        'calculus',
        'EXPERT',
        'Limits, derivatives and integrals with pictures.',
      ],
      ['bengali', 'EXPERT', 'Reading, writing and conversation.'],
    ],
    learns: [
      ['piano', 'BEGINNER'],
      ['ui-ux-design', 'BEGINNER'],
    ],
  },
  {
    name: ['Sumaiya', 'Akter'],
    university: 'shapla',
    field: 'Psychology',
    study: ['UNDERGRADUATE', 3],
    languages: ['bn', 'en'],
    headline: 'Statistics without the fear',
    bio: 'Psychology student from Cumilla who learned to like statistics. I also run mock interviews and give honest, kind feedback.',
    available: 'Free Monday and Wednesday evenings.',
    teaches: [
      [
        'statistics',
        'ADVANCED',
        'Choosing the right test and reading results.',
      ],
      [
        'interview-preparation',
        'INTERMEDIATE',
        'Mock interviews with feedback.',
      ],
    ],
    learns: [['photography', 'BEGINNER']],
  },
  {
    name: ['Dipto', 'Barua'],
    university: 'shapla',
    field: 'Music',
    study: ['UNDERGRADUATE', 2],
    languages: ['bn', 'en'],
    headline: 'Pianist and Rabindra Sangeet singer',
    bio: 'I play piano and sing in our campus cultural club. Beginners are welcome. I want to edit videos of our concerts.',
    available: 'Free weekday mornings and Fridays.',
    teaches: [
      ['piano', 'EXPERT', 'Reading music and your first pieces.'],
      ['singing', 'ADVANCED', 'Breathing, pitch and confidence.'],
    ],
    learns: [['video-editing', 'BEGINNER']],
  },
  {
    name: ['Imran', 'Chowdhury'],
    university: 'shapla',
    field: 'Economics',
    study: ['POSTGRADUATE', 1],
    languages: ['bn', 'en'],
    headline: 'Turning messy spreadsheets into answers',
    bio: 'Economics master student. I work with survey data every day and can help you clean, understand and present yours.',
    available: 'Free Tuesday to Thursday, from noon.',
    teaches: [
      ['data-analysis', 'ADVANCED', 'From raw data to a clear chart.'],
      ['spreadsheets', 'EXPERT', 'Formulas, pivot tables and dashboards.'],
    ],
    learns: [['resume-writing', 'INTERMEDIATE']],
  },
  {
    name: ['Zahin', 'Karim'],
    university: 'doel',
    field: 'Data Science',
    study: ['POSTGRADUATE', 1],
    languages: ['bn', 'en'],
    headline: 'Machine learning and statistics tutor',
    bio: 'I tutor statistics and machine learning, from first steps to final projects. Working on my stage fright and a small Flutter app.',
    available: 'Free Monday, Wednesday and Saturday evenings.',
    teaches: [
      [
        'machine-learning',
        'ADVANCED',
        'From your first model to a final project.',
      ],
      [
        'statistics',
        'EXPERT',
        'Hypothesis testing and regression for coursework.',
      ],
    ],
    learns: [
      ['public-speaking', 'INTERMEDIATE'],
      ['flutter-development', 'BEGINNER'],
    ],
  },
  {
    name: ['Anika', 'Tabassum'],
    university: 'doel',
    field: 'Linguistics',
    study: ['UNDERGRADUATE', 4],
    languages: ['bn', 'en', 'ja'],
    headline: 'Japanese for curious beginners',
    bio: 'I learned Japanese at a language club and spent a semester in Osaka. We start speaking in the first lesson, I promise.',
    available: 'Free Monday, Friday and Saturday evenings.',
    teaches: [
      ['japanese', 'ADVANCED', 'Hiragana, pronunciation and small talk.'],
    ],
    learns: [['english-conversation', 'ADVANCED']],
  },
  {
    name: ['Tahmid', 'Alam'],
    university: 'doel',
    field: 'Mechanical Engineering',
    study: ['UNDERGRADUATE', 2],
    languages: ['bn', 'en', 'es'],
    headline: 'Guitar, Spanish and good tea',
    bio: 'Engineering student from Sylhet. I play guitar in a campus band and learned Spanish through songs and football.',
    available: 'Free Thursday evenings and weekends.',
    teaches: [
      ['guitar', 'ADVANCED', 'Chords, strumming and your first songs.'],
      ['spanish', 'INTERMEDIATE', 'First conversations, with music.'],
    ],
    learns: [['calculus', 'INTERMEDIATE']],
  },
  {
    name: ['Samia', 'Haque'],
    university: 'doel',
    field: 'Computer Science',
    study: ['UNDERGRADUATE', 3],
    languages: ['bn', 'en'],
    headline: 'Databases and web apps, step by step',
    bio: 'I build small web apps and enjoy explaining what happens behind the screen. Dreaming of a semester in Spain.',
    available: 'Free Tuesday and Friday evenings.',
    teaches: [
      ['sql-databases', 'ADVANCED', 'Queries, joins and good table design.'],
      ['javascript', 'ADVANCED', 'Your first interactive web page.'],
    ],
    learns: [['spanish', 'BEGINNER']],
  },
  {
    name: ['Farzana', 'Sultana'],
    university: 'doel',
    field: 'Artificial Intelligence',
    study: ['POSTGRADUATE', 2],
    languages: ['bn', 'en'],
    headline: 'AI researcher and beginner pianist',
    bio: 'I teach computers to read handwritten Bengali. I like small examples that you can run yourself.',
    available: 'Free Wednesday and Saturday mornings.',
    teaches: [
      ['machine-learning', 'EXPERT', 'Neural networks with small examples.'],
      ['python', 'ADVANCED', 'Python for data and research.'],
    ],
    learns: [['piano', 'BEGINNER']],
  },
  {
    name: ['Sadia', 'Afrin'],
    university: 'krishnachura',
    field: 'Graphic Design',
    study: ['UNDERGRADUATE', 2],
    languages: ['bn', 'en'],
    headline: 'Designer learning to code',
    bio: 'I design apps and take portraits. Now I want to build what I draw, starting with Python.',
    available: 'Free most afternoons, except Wednesday.',
    teaches: [
      ['ui-ux-design', 'ADVANCED', 'Figma, wireframes and usability testing.'],
      ['photography', 'INTERMEDIATE', 'Portraits in natural light.'],
    ],
    learns: [
      ['python', 'BEGINNER'],
      ['data-analysis', 'BEGINNER'],
    ],
  },
  {
    name: ['Prianka', 'Saha'],
    university: 'krishnachura',
    field: 'Film Production',
    study: ['UNDERGRADUATE', 3],
    languages: ['bn', 'en', 'hi'],
    headline: 'Short films and sharp cuts',
    bio: 'I make short documentaries about life along the Padma. Bring your own footage and we will turn it into a story.',
    available: 'Free weekday evenings.',
    teaches: [
      ['video-editing', 'ADVANCED', 'Cutting, colour and sound.'],
      ['photography', 'ADVANCED', 'Light and composition with any camera.'],
    ],
    learns: [['singing', 'BEGINNER']],
  },
  {
    name: ['Ridwan', 'Islam'],
    university: 'krishnachura',
    field: 'Animation',
    study: ['UNDERGRADUATE', 4],
    languages: ['bn', 'en'],
    headline: 'Posters, logos and moving pictures',
    bio: 'Animator who designs posters for half the campus, especially before Pohela Boishakh. I want my drawings to move on the web too.',
    available: 'Free Monday to Wednesday afternoons.',
    teaches: [['graphic-design', 'ADVANCED', 'Layout, colour and typography.']],
    learns: [['javascript', 'BEGINNER']],
  },
  {
    name: ['Tasnia', 'Hossain'],
    university: 'krishnachura',
    field: 'Arts Management',
    study: ['POSTGRADUATE', 2],
    languages: ['bn', 'en'],
    headline: 'Your CV, but better',
    bio: 'I have read hundreds of applications for our student theatre and know what makes one stand out.',
    available: 'Free Thursday and Saturday afternoons.',
    teaches: [
      ['resume-writing', 'EXPERT', 'A clear CV and cover letter.'],
      ['interview-preparation', 'ADVANCED', 'Answers that sound like you.'],
    ],
    learns: [['spreadsheets', 'BEGINNER']],
  },
  {
    name: ['Tanvir', 'Hasan'],
    university: 'eastDelta',
    field: 'Software Engineering',
    study: ['UNDERGRADUATE', 4],
    languages: ['bn', 'en'],
    headline: 'Building mobile apps with Flutter',
    bio: 'I build mobile apps and help others publish their first one. Next goal: adding machine learning to my projects.',
    available: 'Free Sunday to Tuesday evenings.',
    teaches: [
      [
        'flutter-development',
        'ADVANCED',
        'From an idea to an app on your phone.',
      ],
      ['javascript', 'INTERMEDIATE', 'Basics and small projects.'],
    ],
    learns: [['machine-learning', 'BEGINNER']],
  },
  {
    name: ['Nusrat', 'Amin'],
    university: 'eastDelta',
    field: 'English',
    study: ['UNDERGRADUATE', 3],
    languages: ['bn', 'en'],
    headline: 'Better essays and relaxed English',
    bio: 'I help with essays and everyday English. I also run a student magazine that needs a nicer layout.',
    available: 'Free weekday afternoons.',
    teaches: [
      ['academic-writing', 'ADVANCED', 'Structure, style and references.'],
      ['english-conversation', 'ADVANCED', 'Relaxed speaking practice.'],
    ],
    learns: [['graphic-design', 'BEGINNER']],
  },
  {
    name: ['Farhan', 'Kabir'],
    university: 'eastDelta',
    field: 'Electrical Engineering',
    study: ['UNDERGRADUATE', 2],
    languages: ['bn', 'en'],
    headline: 'Physics with real experiments',
    bio: 'I build small robots at home in Chattogram. Physics makes more sense when something moves or lights up.',
    available: 'Free Friday and Saturday, all day.',
    teaches: [
      ['physics', 'ADVANCED', 'Mechanics and electricity with examples.'],
      ['calculus', 'INTERMEDIATE', 'First-year problems, step by step.'],
    ],
    learns: [['python', 'BEGINNER']],
  },
  {
    name: ['Ayesha', 'Siddiqua'],
    university: 'eastDelta',
    field: 'Business Administration',
    study: ['UNDERGRADUATE', 4],
    languages: ['bn', 'en'],
    headline: 'Speak up and calculate smart',
    bio: 'Debate club president. I help people enjoy presenting, and I build budgets in Excel for fun.',
    available: 'Free Saturday to Monday evenings.',
    teaches: [
      ['public-speaking', 'ADVANCED', 'Structure, voice and calm nerves.'],
      ['spreadsheets', 'ADVANCED', 'Budgets and reports in Excel.'],
    ],
    learns: [['data-analysis', 'INTERMEDIATE']],
  },
];

/** Where the API serves the portraits (docs/DEMO_PORTRAITS.md). */
const portrait = (first: string, last: string) =>
  `/media/portraits/${first}-${last}.jpg`.toLowerCase();

const emailOf = ({ name, university }: DemoStudent) =>
  `${name.join('.')}@${UNIVERSITIES[university].domains[0]}`.toLowerCase();

/** One verified demo student with a profile and skills. Always a student, never another role. */
export function newStudent(
  student: DemoStudent,
  account: { email: string; passwordHash: string; joined: Date },
) {
  const [firstName, lastName] = student.name;
  const { email, passwordHash, joined } = account;
  const skills = (type: 'TEACH' | 'LEARN', rows: SkillRow[]) =>
    rows.map(([slug, level, description]) => ({
      type,
      level,
      description,
      skill: { connect: { slug } },
    }));
  return {
    email,
    passwordHash,
    status: 'ACTIVE',
    emailVerifiedAt: joined,
    createdAt: joined,
    university: {
      connect: { slug: UNIVERSITIES[student.university].slug },
    },
    profile: {
      create: {
        fullName: `${firstName} ${lastName}`,
        firstName,
        lastName,
        displayName: `${firstName} ${lastName[0]}.`,
        headline: student.headline,
        bio: [
          student.bio,
          student.available,
          ...(student.university === 'eastDelta'
            ? ['Demo profile, not a real student of this university.']
            : []),
        ].join('\n\n'),
        avatarUrl: portrait(firstName, lastName),
        fieldOfStudy: student.field,
        studyLevel: student.study[0],
        yearOfStudy: student.study[1],
        timezone: 'Asia/Dhaka',
        languages: student.languages,
      },
    },
    skills: {
      create: [
        ...skills('TEACH', student.teaches),
        ...skills('LEARN', student.learns),
      ],
    },
  } satisfies Prisma.UserCreateInput;
}

/** Adds the missing demo students. Existing accounts keep their changes. */
export async function seedStudents(
  db: PrismaClient,
  password: string,
): Promise<void> {
  const existing = new Set(
    (await db.user.findMany({ select: { email: true } })).map((u) => u.email),
  );
  const missing = STUDENTS.filter((s) => !existing.has(emailOf(s)));
  const hashes = await Promise.all(missing.map(() => hashPassword(password)));

  await db.$transaction(
    async (tx) => {
      // The demo only shows Bangladesh: hide what the normal seed created.
      const others = {
        slug: { notIn: Object.values(UNIVERSITIES).map((u) => u.slug) },
      };
      await tx.university.updateMany({
        where: others,
        data: { isActive: false },
      });
      await tx.profile.updateMany({
        where: { user: { university: others } },
        data: { isDiscoverable: false },
      });

      for (const { domains, ...university } of Object.values(UNIVERSITIES)) {
        await tx.university.upsert({
          where: { slug: university.slug },
          update: {},
          create: {
            ...university,
            country: 'BD',
            domains: {
              create: domains.map((domain) => ({
                domain,
                allowSubdomains: true,
              })),
            },
          },
        });
      }

      for (const [index, student] of missing.entries()) {
        await tx.user.create({
          data: newStudent(student, {
            email: emailOf(student),
            passwordHash: hashes[index],
            joined: new Date(Date.now() - (60 + index * 2) * DAY),
          }),
        });
      }
    },
    { timeout: 60_000 },
  );
  console.log(`Demo students added: ${missing.length}.`);
}
