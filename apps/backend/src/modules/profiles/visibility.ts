import { Prisma } from '../../generated/prisma/client.js';
import type { UserRole, UserStatus } from '../../generated/prisma/client.js';

/**
 * THE rule for who other students may see - used by public profiles,
 * discovery and matching, so they can never disagree:
 *
 *   a STUDENT account, ACTIVE, with a verified email, whose profile is
 *   discoverable (the student did not hide it).
 *
 * Admins, unverified, suspended, deactivated and hidden accounts are never
 * shown to other students.
 */
export const VISIBLE_STUDENT_WHERE = {
  role: 'STUDENT',
  status: 'ACTIVE',
  emailVerifiedAt: { not: null },
  profile: { is: { isDiscoverable: true } },
} as const satisfies Prisma.UserWhereInput;

/** The same rule for raw SQL, with `users` aliased as `u` and `profiles` as `p`. */
export const VISIBLE_STUDENT_SQL = Prisma.sql`u.role = 'STUDENT'
  AND u.status = 'ACTIVE'
  AND u.email_verified_at IS NOT NULL
  AND p.is_discoverable = true`;

/** The same rule for a row that was already loaded. */
export function isVisibleStudent(user: {
  role: UserRole;
  status: UserStatus;
  emailVerifiedAt: Date | null;
  profile: { isDiscoverable: boolean } | null;
}): boolean {
  return (
    user.role === 'STUDENT' &&
    user.status === 'ACTIVE' &&
    user.emailVerifiedAt !== null &&
    user.profile?.isDiscoverable === true
  );
}
