/** [slug, name, description] */
type SeedSkill = [string, string, string];

interface SeedCategory {
  slug: string;
  name: string;
  icon: string;
  description: string;
  skills: SeedSkill[];
}

/** The skills students can teach and learn, for every seed script. */
export const SKILL_CATEGORIES: SeedCategory[] = [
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
