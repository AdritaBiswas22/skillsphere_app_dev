import { randomUUID } from 'node:crypto';
import type {
  Prisma,
  PrismaClient,
} from '../../src/generated/prisma/client.js';
import type { ChatNotifier } from '../../src/modules/chat/chat-notifier.js';
import { CreditsService } from '../../src/modules/credits/credits.service.js';
import { ifLaunched } from '../../src/modules/credits/launch.js';
import {
  REQUEST_SELECT,
  toRequestDto,
} from '../../src/modules/learning-requests/learning-request.mapper.js';
import { NotificationEvents } from '../../src/modules/notifications/notification-events.js';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service.js';
import type { SessionReminders } from '../../src/modules/notifications/session-reminders.js';
import {
  SESSION_SELECT,
  toSessionDto,
} from '../../src/modules/sessions/session.mapper.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The first booking's id: when it exists, the history was added before. */
const FIRST_REQUEST_ID = '01980000-0000-7000-8000-000000000001';

interface Booking {
  learner: string;
  teacher: string;
  skill: string;
  message: string;
  /** Start, in days from today and hours UTC. */
  at: [day: number, hour: number];
  /** How many hours ago the request was sent and answered (or withdrawn). */
  sent: number;
  answered?: number;
  state:
    | 'PENDING'
    | 'DECLINED'
    | 'WITHDRAWN'
    | 'UPCOMING'
    | 'COMPLETED'
    | 'CANCELLED';
  /** Why it was declined, or why the teacher cancelled the session. */
  reason?: string;
  /** Another time the learner proposes. */
  newTime?: [day: number, hour: number];
}

const BOOKINGS: Booking[] = [
  {
    learner: 'Sadia',
    teacher: 'Maliha',
    skill: 'python',
    message: 'I design apps and would love to write my first script.',
    at: [-12, 14],
    sent: 400,
    answered: 390,
    state: 'COMPLETED',
  },
  {
    learner: 'Maliha',
    teacher: 'Tahmid',
    skill: 'guitar',
    message: 'Complete beginner here. I have a guitar and a lot of patience!',
    at: [-8, 13],
    sent: 300,
    answered: 290,
    state: 'COMPLETED',
  },
  {
    learner: 'Tanvir',
    teacher: 'Zahin',
    skill: 'machine-learning',
    message: 'I want to add image recognition to my Flutter app.',
    at: [-5, 15],
    sent: 220,
    answered: 200,
    state: 'COMPLETED',
  },
  {
    learner: 'Imran',
    teacher: 'Tasnia',
    skill: 'resume-writing',
    message: 'Could you look at my CV before internship season?',
    at: [-2, 9],
    sent: 150,
    answered: 140,
    state: 'CANCELLED',
    reason: 'I am ill this week. Please book again soon!',
  },
  {
    learner: 'Maliha',
    teacher: 'Anika',
    skill: 'japanese',
    message: 'I am visiting Osaka next year and want to order food properly.',
    at: [1, 13],
    sent: 72,
    answered: 60,
    state: 'UPCOMING',
  },
  {
    learner: 'Rahul',
    teacher: 'Sadia',
    skill: 'ui-ux-design',
    message: 'My maths website works, but nobody can find the buttons.',
    at: [2, 12],
    sent: 70,
    answered: 50,
    state: 'UPCOMING',
  },
  {
    learner: 'Farhan',
    teacher: 'Maliha',
    skill: 'python',
    message: 'I would like to control my robot with Python.',
    at: [3, 11],
    sent: 48,
    answered: 30,
    state: 'UPCOMING',
    newTime: [4, 10],
  },
  {
    learner: 'Nusrat',
    teacher: 'Ridwan',
    skill: 'graphic-design',
    message: 'Our student magazine needs a nicer cover.',
    at: [5, 10],
    sent: 40,
    answered: 20,
    state: 'UPCOMING',
  },
  {
    learner: 'Sadia',
    teacher: 'Maliha',
    skill: 'python',
    message: 'The first session was great. Can we do loops and files next?',
    at: [6, 14],
    sent: 5,
    state: 'PENDING',
  },
  {
    learner: 'Ayesha',
    teacher: 'Imran',
    skill: 'data-analysis',
    message: 'I have survey results and no idea where to start.',
    at: [4, 13],
    sent: 8,
    state: 'PENDING',
  },
  {
    learner: 'Sumaiya',
    teacher: 'Prianka',
    skill: 'photography',
    message: 'I would like to take better portraits with my phone.',
    at: [5, 14],
    sent: 12,
    state: 'PENDING',
  },
  {
    learner: 'Maliha',
    teacher: 'Tahmid',
    skill: 'guitar',
    message: 'Ready for lesson two. My fingers have recovered!',
    at: [7, 14],
    sent: 20,
    state: 'PENDING',
  },
  {
    learner: 'Tahmid',
    teacher: 'Rahul',
    skill: 'calculus',
    message: 'I need help with integrals before my exam.',
    at: [1, 15],
    sent: 90,
    answered: 80,
    state: 'DECLINED',
    reason: 'I am at a conference this week. Next week works!',
  },
  {
    learner: 'Ridwan',
    teacher: 'Tanvir',
    skill: 'javascript',
    message: 'Can you show me how to animate a web page?',
    at: [2, 14],
    sent: 65,
    answered: 45,
    state: 'DECLINED',
    reason: 'Sorry, I have project deadlines until the end of the month.',
  },
  {
    learner: 'Dipto',
    teacher: 'Prianka',
    skill: 'video-editing',
    message: 'I have three hours of concert video to cut.',
    at: [3, 14],
    sent: 60,
    answered: 55,
    state: 'WITHDRAWN',
  },
  {
    learner: 'Zahin',
    teacher: 'Ayesha',
    skill: 'public-speaking',
    message: 'I have to present my thesis and I am nervous.',
    at: [4, 15],
    sent: 35,
    answered: 33,
    state: 'WITHDRAWN',
  },
];

interface Chat {
  students: [string, string];
  /** [sender, hours ago, text], oldest first. */
  messages: [string, number, string][];
  /** The last messages the other student hasn't read yet. */
  unread?: number;
}

const CHATS: Chat[] = [
  {
    students: ['Maliha', 'Sadia'],
    messages: [
      [
        'Sadia',
        389,
        'Hi Maliha! Thanks for accepting. Do I need to install anything?',
      ],
      [
        'Maliha',
        388,
        'Hi Sadia! Just Python from python.org. I will send a link.',
      ],
      ['Sadia', 387, 'Done, that was easier than expected.'],
      ['Maliha', 250, 'You did really well in our first session!'],
      [
        'Sadia',
        5,
        'I finished the exercise! I just sent you a request for part two.',
      ],
      ['Sadia', 4, 'Could we look at reading files as well?'],
    ],
    unread: 2,
  },
  {
    students: ['Maliha', 'Tahmid'],
    messages: [
      ['Tahmid', 289, 'Hi Maliha! Please tune your guitar before we start.'],
      ['Maliha', 288, 'I will try. Is there an app for that?'],
      ['Tahmid', 287, 'Yes, any free tuner app works fine.'],
      ['Maliha', 160, 'My neighbours now know three chords too.'],
      ['Tahmid', 159, 'Haha, perfect. Practise the G chord for next time.'],
    ],
  },
  {
    students: ['Maliha', 'Anika'],
    messages: [
      ['Anika', 59, 'Konnichiwa! Do you already know any hiragana?'],
      ['Maliha', 58, 'Only a few letters from a game.'],
      ['Anika', 57, 'That is a great start. We will practise greetings first.'],
      ['Maliha', 56, 'Looking forward to it!'],
    ],
  },
  {
    students: ['Maliha', 'Farhan'],
    messages: [
      ['Farhan', 29, 'Thank you for accepting! My robot has a Raspberry Pi.'],
      ['Maliha', 28, 'Nice, Python runs on it out of the box.'],
      [
        'Farhan',
        3,
        'I have a lab that day, so I proposed another time. Is that okay?',
      ],
    ],
    unread: 1,
  },
  {
    students: ['Tanvir', 'Zahin'],
    messages: [
      ['Zahin', 199, 'Which pictures should your app recognise?'],
      ['Tanvir', 198, 'Leaves of different plants.'],
      ['Zahin', 197, 'Good choice. Collect about 50 photos of each plant.'],
      ['Tanvir', 90, 'The model from our session is right 8 times out of 10!'],
      ['Zahin', 89, 'Excellent! More photos will help even further.'],
    ],
  },
  {
    students: ['Rahul', 'Sadia'],
    messages: [
      ['Sadia', 49, 'Hi Rahul, can you send me a screenshot of your website?'],
      ['Rahul', 48, 'Sure. Please be gentle, I am a mathematician.'],
      ['Sadia', 47, 'I have seen worse. We start with the menu.'],
    ],
  },
];

/** Adds the bookings, chats and their notifications once. */
export async function seedActivity(db: PrismaClient): Promise<void> {
  const added = await db.$transaction(addActivity, { timeout: 60_000 });
  console.log(
    added ? 'Demo history added.' : 'The demo history already exists.',
  );
}

const credits = new CreditsService();

async function addActivity(tx: Prisma.TransactionClient): Promise<boolean> {
  const first = { where: { id: FIRST_REQUEST_ID } };
  if (await tx.learningRequest.findUnique(first)) return false;

  const now = Date.now();
  const ago = (hours: number) => new Date(now - hours * HOUR);
  const today = Math.floor(now / DAY) * DAY;
  const oneHourFrom = ([day, hour]: [number, number]) => {
    const start = today + day * DAY + hour * HOUR;
    return [new Date(start), new Date(start + HOUR)] as const;
  };

  const profiles = await tx.profile.findMany({
    where: { avatarUrl: { startsWith: '/media/portraits/' } },
  });
  const student = (name: string) => {
    const profile = profiles.find((p) => p.firstName === name);
    if (!profile) throw new Error(`Demo student ${name} is missing.`);
    return profile;
  };

  // The app's own notification texts, stored with the time they "happened".
  const notifications = new Map<string, Prisma.NotificationCreateManyInput>();
  let happenedAt = new Date(now);
  let isRead = false;
  const happened = (hours: number, read = hours > 24) => {
    happenedAt = ago(hours);
    isRead = read;
  };
  const notify: NotificationsService['notify'] = async (input) => {
    notifications.set(`${input.userId} ${input.dedupeKey}`, {
      ...input,
      createdAt: happenedAt,
      readAt: isRead ? happenedAt : null,
    });
  };
  const events = new NotificationEvents(
    tx as PrismaService,
    { notify } as NotificationsService,
    { schedule: () => {} } as unknown as SessionReminders,
    { toUser: () => {} } as unknown as ChatNotifier,
  );

  for (const [index, booking] of BOOKINGS.entries()) {
    const { state, sent, answered = 0, reason } = booking;
    const learner = student(booking.learner);
    const teacher = student(booking.teacher);
    const [startsAt, endsAt] = oneHourFrom(booking.at);
    const accepted = ['UPCOMING', 'COMPLETED', 'CANCELLED'].includes(state);
    const withdrawn = state === 'WITHDRAWN';

    const row = await tx.learningRequest.create({
      data: {
        id: index === 0 ? FIRST_REQUEST_ID : undefined,
        requester: { connect: { id: learner.userId } },
        recipient: { connect: { id: teacher.userId } },
        skill: { connect: { slug: booking.skill } },
        message: booking.message,
        proposedStartsAt: startsAt,
        proposedEndsAt: endsAt,
        timezone: learner.timezone,
        location: 'Online (video call)',
        status: accepted
          ? 'ACCEPTED'
          : withdrawn
            ? 'CANCELLED'
            : state === 'DECLINED'
              ? 'REJECTED'
              : 'PENDING',
        respondedAt: accepted || state === 'DECLINED' ? ago(answered) : null,
        responseMessage: state === 'DECLINED' ? reason : null,
        cancelledAt: withdrawn ? ago(answered) : null,
        createdAt: ago(sent),
      },
      select: { ...REQUEST_SELECT, skillId: true },
    });
    const request = toRequestDto(row, teacher.userId);
    happened(sent);
    await events.requestReceived(request);
    happened(answered);
    if (state === 'DECLINED') await events.requestDeclined(request);
    if (!accepted) continue;

    const newTime = booking.newTime && oneHourFrom(booking.newTime);
    const cost = await credits.sessionCost(tx, row.id, { startsAt, endsAt });
    const completedAt = new Date(endsAt.getTime() + HOUR / 4);
    const session = await tx.learningSession.create({
      data: {
        requestId: row.id,
        learnerId: learner.userId,
        teacherId: teacher.userId,
        skillId: row.skillId,
        startsAt,
        endsAt,
        timezone: learner.timezone,
        location: row.location,
        createdAt: ago(answered),
        status:
          state === 'COMPLETED' || state === 'CANCELLED' ? state : 'SCHEDULED',
        ...(state === 'COMPLETED' && {
          completedAt,
          completedById: teacher.userId,
          ...ifLaunched({
            learnerConfirmedAt: completedAt,
            teacherConfirmedAt: completedAt,
          }),
        }),
        ...(state === 'CANCELLED' && {
          cancelledAt: ago(answered - 60),
          cancelledById: teacher.userId,
          cancellationReason: reason,
        }),
        ...(newTime && {
          proposedStartsAt: newTime[0],
          proposedEndsAt: newTime[1],
          proposedTimezone: learner.timezone,
          proposedById: learner.userId,
          proposedAt: ago(3),
        }),
        ...ifLaunched({ creditCost: cost }),
      },
      select: SESSION_SELECT,
    });
    await credits.hold(tx, session, cost, `book:${session.id}`);
    if (state === 'COMPLETED') await credits.settle(tx, session, 1, 'complete');
    // Teachers cancelled the cancelled ones.
    if (state === 'CANCELLED') await credits.settle(tx, session, 0, 'cancel');
    await events.requestAccepted(
      request,
      toSessionDto(session, teacher.userId),
    );
    if (state === 'CANCELLED') {
      happened(answered - 60);
      await events.sessionCancelled(toSessionDto(session, teacher.userId));
    }
    if (newTime) {
      happened(3);
      await events.rescheduleProposed(toSessionDto(session, learner.userId));
    }
  }

  for (const { students, messages, unread = 0 } of CHATS) {
    const [userLowId, userHighId] = students
      .map((name) => student(name).userId)
      .sort();
    const conversation = await tx.conversation.create({
      data: { userLowId, userHighId, createdAt: ago(messages[0][1]) },
    });
    for (const [index, [sender, hours, body]] of messages.entries()) {
      const senderId = student(sender).userId;
      const seq = index + 1;
      const createdAt = ago(hours);
      const seen = seq <= messages.length - unread;
      const recipientId = senderId === userLowId ? userHighId : userLowId;
      // Same order as ChatService: take the next number, then store the message.
      await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          lastSeq: seq,
          lastMessageAt: createdAt,
          ...((seen || senderId === userLowId) && { lowLastReadSeq: seq }),
          ...((seen || senderId === userHighId) && { highLastReadSeq: seq }),
        },
      });
      await tx.message.create({
        data: {
          conversationId: conversation.id,
          senderId,
          seq,
          body,
          clientMessageId: randomUUID(),
          createdAt,
        },
      });
      happened(hours, seen);
      await events.chatMessage({
        conversationId: conversation.id,
        senderId,
        recipientId,
        body,
        createdAt,
      });
    }
  }

  await tx.notification.createMany({ data: [...notifications.values()] });
  return true;
}
