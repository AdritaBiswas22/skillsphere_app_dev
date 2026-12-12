import {
  ADMIN_ACCESS_TTL_SECONDS,
  ADMIN_SESSION_MAX_MS,
  adminSessionEnd,
  sessionLifetimes,
} from './session-policy.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = new Date('2026-12-11T10:00:00.000Z');
const configured = { accessTtlSeconds: 900, refreshTtlMs: 30 * DAY };

describe('sessionLifetimes (decision N2)', () => {
  it('keeps students exactly as configured: 15 minutes and a sliding 30 days', () => {
    // However old the session is: students have no fixed end.
    for (const startedHoursAgo of [0, 9, 24 * 40]) {
      expect(
        sessionLifetimes({
          role: 'STUDENT',
          now,
          sessionStartedAt: new Date(now.getTime() - startedHoursAgo * HOUR),
          ...configured,
        }),
      ).toEqual({
        accessTtlSeconds: 900,
        refreshExpiresAt: new Date(now.getTime() + 30 * DAY),
      });
    }
  });

  it('gives administrators 10-minute access tokens and an end 8 hours after the start', () => {
    expect(ADMIN_ACCESS_TTL_SECONDS).toBe(600);
    expect(ADMIN_SESSION_MAX_MS).toBe(8 * HOUR);
    expect(
      sessionLifetimes({
        role: 'ADMIN',
        now,
        sessionStartedAt: now,
        ...configured,
      }),
    ).toEqual({
      accessTtlSeconds: 600,
      refreshExpiresAt: new Date(now.getTime() + 8 * HOUR),
    });
  });

  it('never moves an administrator’s end when refreshing later', () => {
    const startedAt = new Date(now.getTime() - 7 * HOUR);
    const lifetimes = sessionLifetimes({
      role: 'ADMIN',
      now,
      sessionStartedAt: startedAt,
      ...configured,
    });
    expect(lifetimes.refreshExpiresAt).toEqual(adminSessionEnd(startedAt));
    expect(lifetimes.refreshExpiresAt).toEqual(new Date(now.getTime() + HOUR));
    expect(lifetimes.accessTtlSeconds).toBe(600);
  });

  it('shortens the last access token so it doesn’t outlive the session', () => {
    const fiveMinutesLeft = new Date(now.getTime() - 8 * HOUR + 5 * 60_000);
    expect(
      sessionLifetimes({
        role: 'ADMIN',
        now,
        sessionStartedAt: fiveMinutesLeft,
        ...configured,
      }).accessTtlSeconds,
    ).toBe(300);
    const halfASecondLeft = new Date(now.getTime() - 8 * HOUR + 500);
    expect(
      sessionLifetimes({
        role: 'ADMIN',
        now,
        sessionStartedAt: halfASecondLeft,
        ...configured,
      }).accessTtlSeconds,
    ).toBe(1);
  });

  it('keeps stricter configured lifetimes for administrators too', () => {
    expect(
      sessionLifetimes({
        role: 'ADMIN',
        now,
        sessionStartedAt: now,
        accessTtlSeconds: 300,
        refreshTtlMs: 2 * HOUR,
      }),
    ).toEqual({
      accessTtlSeconds: 300,
      refreshExpiresAt: new Date(now.getTime() + 2 * HOUR),
    });
  });
});
