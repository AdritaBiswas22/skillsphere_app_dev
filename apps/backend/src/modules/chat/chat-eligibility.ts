import type { Prisma } from '../../generated/prisma/client.js';

/**
 * THE chat rule: two students may exchange NEW messages while they are linked by
 *   - a learning request that is PENDING or ACCEPTED (either direction), or
 *   - a learning session that is SCHEDULED or COMPLETED (either role),
 * and both accounts can still take part (STUDENT, ACTIVE, verified email).
 *
 * When the link ends (request rejected/cancelled, session cancelled) the
 * conversation becomes read-only: history stays visible, sending is refused.
 * Hiding your profile from discovery does not affect chat with linked students.
 */
export const CHAT_REQUEST_STATUSES = ['PENDING', 'ACCEPTED'] as const;
export const CHAT_SESSION_STATUSES = ['SCHEDULED', 'COMPLETED'] as const;

/** Accounts that can chat at all. */
export const CHAT_CAPABLE_USER_WHERE = {
  role: 'STUDENT',
  status: 'ACTIVE',
  emailVerifiedAt: { not: null },
} as const satisfies Prisma.UserWhereInput;

/** The few query methods the rule needs (a PrismaService or a transaction client). */
export interface ChatEligibilityDb {
  learningRequest: Pick<
    Prisma.TransactionClient['learningRequest'],
    'findMany'
  >;
  learningSession: Pick<
    Prisma.TransactionClient['learningSession'],
    'findMany'
  >;
  user: Pick<Prisma.TransactionClient['user'], 'findMany'>;
}

interface RequestLink {
  requesterId: string;
  recipientId: string;
}
interface SessionLink {
  teacherId: string;
  learnerId: string;
}

/** Pure part of the rule: which of the other students are linked to `me`? */
export function linkedStudentIds(
  me: string,
  requests: RequestLink[],
  sessions: SessionLink[],
): Set<string> {
  const linked = new Set<string>();
  for (const r of requests) {
    if (r.requesterId === me) linked.add(r.recipientId);
    else if (r.recipientId === me) linked.add(r.requesterId);
  }
  for (const s of sessions) {
    if (s.teacherId === me) linked.add(s.learnerId);
    else if (s.learnerId === me) linked.add(s.teacherId);
  }
  linked.delete(me);
  return linked;
}

/**
 * Of `others`, the students `me` may send messages to right now.
 * Three small indexed queries, whatever the number of students asked about.
 */
export async function chatPartners(
  db: ChatEligibilityDb,
  me: string,
  others: string[],
): Promise<Set<string>> {
  const candidates = [...new Set(others)].filter((id) => id !== me);
  if (candidates.length === 0) return new Set();

  const [requests, sessions, capable] = await Promise.all([
    db.learningRequest.findMany({
      where: {
        status: { in: [...CHAT_REQUEST_STATUSES] },
        OR: [
          { requesterId: me, recipientId: { in: candidates } },
          { recipientId: me, requesterId: { in: candidates } },
        ],
      },
      select: { requesterId: true, recipientId: true },
    }),
    db.learningSession.findMany({
      where: {
        status: { in: [...CHAT_SESSION_STATUSES] },
        OR: [
          { teacherId: me, learnerId: { in: candidates } },
          { learnerId: me, teacherId: { in: candidates } },
        ],
      },
      select: { teacherId: true, learnerId: true },
    }),
    db.user.findMany({
      where: { id: { in: [me, ...candidates] }, ...CHAT_CAPABLE_USER_WHERE },
      select: { id: true },
    }),
  ]);

  const capableIds = new Set(capable.map((u) => u.id));
  if (!capableIds.has(me)) return new Set();
  const linked = linkedStudentIds(me, requests, sessions);
  return new Set([...linked].filter((id) => capableIds.has(id)));
}
