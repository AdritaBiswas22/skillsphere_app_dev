import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashToken } from '../src/common/security/tokens.js';
import {
  type MailMessage,
  MailService,
} from '../src/modules/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Authentication end-to-end tests: the real app, real HTTP requests and the
 * real local database.
 *
 * Isolation: every run creates its own fictional university with random
 * domains (e2e-<random>.example). All test accounts live there and are deleted
 * afterwards; the last test checks that row counts are back to what they were.
 * Emails are captured in memory (MAIL_TRANSPORT=memory), nothing is sent.
 */

const run = randomUUID().slice(0, 8);
const DOMAIN = `e2e-${run}.example`; // accepts sub-domains
const EXACT_DOMAIN = `exact-${run}.example`; // exact match only
const OLD_DOMAIN = `old-${run}.example`; // inactive
const PASSWORD = 'blue-river-lantern-42';
const NEW_PASSWORD = 'green-harbour-sunset-77';

interface LoginBody {
  tokenType: string;
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: Record<string, unknown>;
}

describe('Auth API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mail: MailService;
  let jwt: JwtService;
  let universityId: string;
  let countsBefore: Record<string, number>;
  let counter = 0;

  const api = () => request(app.getHttpServer());
  const newEmail = (label = 'student') => `${label}${++counter}@cs.${DOMAIN}`;

  const countAll = async () => ({
    universities: await prisma.university.count(),
    universityDomains: await prisma.universityDomain.count(),
    users: await prisma.user.count(),
    profiles: await prisma.profile.count(),
    refreshTokens: await prisma.refreshToken.count(),
    oneTimeTokens: await prisma.oneTimeToken.count(),
  });

  const register = (
    email: string,
    password = PASSWORD,
    fullName = 'Test Student',
  ) =>
    api()
      .post('/api/v1/auth/register')
      .send({ fullName, email, password, confirmPassword: password });

  function latestMail(to: string, subjectPart: string): MailMessage {
    const found = [...mail.outbox]
      .reverse()
      .find((m) => m.to === to && m.subject.includes(subjectPart));
    if (!found) throw new Error(`No "${subjectPart}" email to ${to}`);
    return found;
  }
  const mailsTo = (to: string) => mail.outbox.filter((m) => m.to === to);

  function tokenFrom(message: MailMessage): string {
    const match = /code in the app: ([A-Za-z0-9_-]{20,})/.exec(message.text);
    if (!match) throw new Error('No token in email');
    return match[1];
  }

  async function registerAndVerify(
    label?: string,
    password = PASSWORD,
  ): Promise<string> {
    const email = newEmail(label);
    await register(email, password).expect(202);
    const token = tokenFrom(latestMail(email, 'Verify'));
    await api().post('/api/v1/auth/verify-email').send({ token }).expect(200);
    return email;
  }

  async function login(email: string, password = PASSWORD): Promise<LoginBody> {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    return res.body as LoginBody;
  }

  const me = (accessToken: string) =>
    api().get('/api/v1/auth/me').set('Authorization', `Bearer ${accessToken}`);
  const refresh = (refreshToken: string) =>
    api().post('/api/v1/auth/refresh').send({ refreshToken });

  /** Body without the timestamp, so two responses can be compared exactly. */
  const comparable = (res: request.Response) => {
    const { timestamp: _ignored, ...rest } = res.body as Record<
      string,
      unknown
    >;
    return { status: res.status, body: rest };
  };

  beforeAll(async () => {
    // Test settings must be set before the app module (and its config) loads.
    Object.assign(process.env, {
      MAIL_TRANSPORT: 'memory',
      THROTTLE_LIMIT: '100000',
      AUTH_THROTTLE_LIMIT: '100000',
      ACCOUNT_THROTTLE_LIMIT: '100000',
      AUTH_EMAIL_COOLDOWN_SECONDS: '60',
    });
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    mail = app.get(MailService);
    jwt = app.get(JwtService);

    countsBefore = await countAll();
    const university = await prisma.university.create({
      data: {
        name: `E2E Test University ${run}`,
        slug: `e2e-test-university-${run}`,
        country: 'GB',
        domains: {
          create: [
            { domain: DOMAIN, allowSubdomains: true },
            { domain: EXACT_DOMAIN, allowSubdomains: false },
            { domain: OLD_DOMAIN, isActive: false },
          ],
        },
      },
    });
    universityId = university.id;
  });

  afterAll(async () => {
    if (prisma && universityId) {
      // Only this run's data: its users (cascades to profiles and tokens) and its university.
      await prisma.user.deleteMany({ where: { universityId } });
      await prisma.university.delete({ where: { id: universityId } });
    }
    await app?.close();
  });

  // ───────────────────────────── Registration ─────────────────────────────

  describe('registration', () => {
    it('registers a student, matches the university by email domain and emails a verification link', async () => {
      const email = newEmail();
      const res = await register(email, PASSWORD, 'Ana  Maria   Silva').expect(
        202,
      );
      expect(res.body.message).toMatch(/check your university email/i);

      const user = await prisma.user.findUniqueOrThrow({
        where: { email },
        include: { profile: true },
      });
      expect(user.universityId).toBe(universityId);
      expect(user.status).toBe('PENDING_VERIFICATION');
      expect(user.emailVerifiedAt).toBeNull();
      expect(user.passwordHash.startsWith('$argon2id$')).toBe(true);
      expect(user.passwordHash).not.toContain(PASSWORD);
      expect(user.profile).toMatchObject({
        fullName: 'Ana Maria Silva',
        displayName: 'Ana Maria Silva',
      });

      // The email holds the raw token; the database only its SHA-256 hash.
      const token = tokenFrom(
        latestMail(email, 'Verify your SkillSphere email'),
      );
      const stored = await prisma.oneTimeToken.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(stored.tokenHash).toBe(hashToken(token));
      expect(stored.tokenHash).not.toContain(token);
      expect(stored.purpose).toBe('EMAIL_VERIFICATION');
    });

    it('normalises the email to lower case', async () => {
      const email = newEmail('MixedCase');
      await register(`  ${email.toUpperCase()}  `).expect(202);

      expect(
        await prisma.user.count({ where: { email: email.toLowerCase() } }),
      ).toBe(1);
    });

    it('matches an exact-only university domain', async () => {
      const email = `exact${++counter}@${EXACT_DOMAIN}`;
      await register(email).expect(202);

      expect(
        (await prisma.user.findUniqueOrThrow({ where: { email } }))
          .universityId,
      ).toBe(universityId);
    });

    it('rejects an invalid email', async () => {
      const res = await register('not-an-email').expect(400);

      expect(res.body.message).toContain('email must be a valid email address');
    });

    it.each([
      ['an unrelated domain', 'someone@gmail.com'],
      ['a look-alike domain', `someone@${DOMAIN}.evil`],
      ['a domain with a similar name', `someone@not${DOMAIN}`],
      ['a sub-domain of an exact-only domain', `someone@sub.${EXACT_DOMAIN}`],
      ['an inactive domain', `someone@${OLD_DOMAIN}`],
    ])('rejects %s', async (_label, email) => {
      const res = await register(email).expect(400);

      expect(res.body.code).toBe('UNIVERSITY_DOMAIN_NOT_ALLOWED');
      expect(await prisma.user.count({ where: { email } })).toBe(0);
    });

    it('rejects a weak password and a mismatched confirmation, without echoing the password', async () => {
      const email = newEmail();
      const res = await api()
        .post('/api/v1/auth/register')
        .send({
          fullName: 'Weak Pw',
          email,
          password: 'short1',
          confirmPassword: 'different1',
        })
        .expect(400);

      const messages = res.body.message as string[];
      expect(messages.some((m) => m.includes('at least 12 characters'))).toBe(
        true,
      );
      expect(messages).toContain('confirmPassword must match password');
      expect(JSON.stringify(res.body)).not.toContain('short1');
      expect(await prisma.user.count({ where: { email } })).toBe(0);
    });

    it('rejects a password that contains the email name', async () => {
      const email = newEmail('lantern');
      const res = await register(
        email,
        `${email.split('@')[0]}-is-me-42`,
      ).expect(400);

      expect(JSON.stringify(res.body.message)).toContain(
        'must not contain your email name',
      );
    });

    it('does not create a second account for a registered email, and answers exactly like a new registration', async () => {
      const email = await registerAndVerify();
      const newcomer = await register(newEmail());
      const duplicate = await register(email, 'another-password-99');

      expect(comparable(duplicate).status).toBe(202);
      expect(comparable(duplicate).body.message).toBe(
        comparable(newcomer).body.message,
      );
      expect(await prisma.user.count({ where: { email } })).toBe(1);
      expect(
        latestMail(email, 'You already have a SkillSphere account'),
      ).toBeDefined();
      // The existing password still works; the duplicate's password does not.
      await login(email);
      await api()
        .post('/api/v1/auth/login')
        .send({ email, password: 'another-password-99' })
        .expect(401);
    });

    it('re-registering a never-verified account replaces its password and only the newest link works', async () => {
      const email = newEmail();
      await register(email, 'first-password-11').expect(202);
      const firstToken = tokenFrom(latestMail(email, 'Verify'));
      await register(email, 'second-password-22').expect(202);
      const secondToken = tokenFrom(latestMail(email, 'Verify'));

      await api()
        .post('/api/v1/auth/verify-email')
        .send({ token: firstToken })
        .expect(400);
      await api()
        .post('/api/v1/auth/verify-email')
        .send({ token: secondToken })
        .expect(200);
      await api()
        .post('/api/v1/auth/login')
        .send({ email, password: 'first-password-11' })
        .expect(401);
      await login(email, 'second-password-22');
    });
  });

  // ───────────────────────────── Email verification ─────────────────────────────

  describe('email verification', () => {
    it('activates the account with the emailed token', async () => {
      const email = newEmail();
      await register(email).expect(202);
      const token = tokenFrom(latestMail(email, 'Verify'));

      const res = await api()
        .post('/api/v1/auth/verify-email')
        .send({ token })
        .expect(200);

      expect(res.body.message).toMatch(/verified/i);
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      expect(user.status).toBe('ACTIVE');
      expect(user.emailVerifiedAt).not.toBeNull();
    });

    it('rejects a token that was already used', async () => {
      const email = newEmail();
      await register(email).expect(202);
      const token = tokenFrom(latestMail(email, 'Verify'));
      await api().post('/api/v1/auth/verify-email').send({ token }).expect(200);

      const res = await api()
        .post('/api/v1/auth/verify-email')
        .send({ token })
        .expect(400);

      expect(res.body.code).toBe('INVALID_OR_EXPIRED_TOKEN');
    });

    it('rejects an expired token', async () => {
      const email = newEmail();
      await register(email).expect(202);
      const token = tokenFrom(latestMail(email, 'Verify'));
      await prisma.oneTimeToken.update({
        where: { tokenHash: hashToken(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const res = await api()
        .post('/api/v1/auth/verify-email')
        .send({ token })
        .expect(400);

      expect(res.body.code).toBe('INVALID_OR_EXPIRED_TOKEN');
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { email } })).status,
      ).toBe('PENDING_VERIFICATION');
    });

    it('rejects unknown and malformed tokens', async () => {
      const unknown = await api()
        .post('/api/v1/auth/verify-email')
        .send({ token: 'A'.repeat(43) })
        .expect(400);
      expect(unknown.body.code).toBe('INVALID_OR_EXPIRED_TOKEN');

      await api()
        .post('/api/v1/auth/verify-email')
        .send({ token: 'bad token!' })
        .expect(400);
    });

    it('resend-verification respects the cooldown, then sends a fresh link that replaces the old one', async () => {
      const email = newEmail();
      await register(email).expect(202);
      const firstToken = tokenFrom(latestMail(email, 'Verify'));
      const before = mailsTo(email).length;

      // Within the cooldown: same answer, but no extra email.
      await api()
        .post('/api/v1/auth/resend-verification')
        .send({ email })
        .expect(202);
      expect(mailsTo(email)).toHaveLength(before);

      // Pretend the first email was sent 2 minutes ago.
      await prisma.oneTimeToken.update({
        where: { tokenHash: hashToken(firstToken) },
        data: { createdAt: new Date(Date.now() - 120_000) },
      });
      await api()
        .post('/api/v1/auth/resend-verification')
        .send({ email })
        .expect(202);
      const secondToken = tokenFrom(latestMail(email, 'Verify'));

      expect(secondToken).not.toBe(firstToken);
      await api()
        .post('/api/v1/auth/verify-email')
        .send({ token: firstToken })
        .expect(400);
      await api()
        .post('/api/v1/auth/verify-email')
        .send({ token: secondToken })
        .expect(200);
    });
  });

  // ───────────────────────────── Login ─────────────────────────────

  describe('login', () => {
    it('logs in a verified student and returns tokens without sensitive data', async () => {
      const email = await registerAndVerify();
      const res = await api()
        .post('/api/v1/auth/login')
        .set('User-Agent', 'SkillSphereTest/1.0 (e2e)')
        .send({ email, password: PASSWORD })
        .expect(200);
      const body = res.body as LoginBody;

      expect(body.tokenType).toBe('Bearer');
      expect(body.accessTokenExpiresIn).toBe(900);
      expect(body.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(body.user).toMatchObject({ email, status: 'ACTIVE' });
      expect(JSON.stringify(body.user)).not.toMatch(/passwordHash|argon2/);

      // The JWT carries only ids, never personal data or secrets.
      const payload = JSON.parse(
        Buffer.from(body.accessToken.split('.')[1], 'base64url').toString(),
      ) as Record<string, unknown>;
      expect(Object.keys(payload).sort()).toEqual([
        'aud',
        'exp',
        'iat',
        'iss',
        'sid',
        'sub',
        'typ',
      ]);
      expect(JSON.stringify(payload)).not.toContain(email);

      // Only the SHA-256 hash of the refresh token is stored, with device info.
      const stored = await prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(body.refreshToken) },
      });
      expect(stored.familyId).toBe(payload.sid);
      expect(stored.userAgent).toBe('SkillSphereTest/1.0 (e2e)');
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { email } })).lastLoginAt,
      ).not.toBeNull();
    });

    it('answers a wrong password exactly like an unknown email', async () => {
      const email = await registerAndVerify();
      const wrongPassword = await api()
        .post('/api/v1/auth/login')
        .send({ email, password: 'wrong-password-1' });
      const unknownEmail = await api()
        .post('/api/v1/auth/login')
        .send({
          email: `nobody-${run}@cs.${DOMAIN}`,
          password: 'wrong-password-1',
        });

      expect(wrongPassword.status).toBe(401);
      expect(wrongPassword.body.code).toBe('INVALID_CREDENTIALS');
      expect(wrongPassword.body.error).toBe('Unauthorized');
      expect({
        ...comparable(unknownEmail),
        body: { ...comparable(unknownEmail).body, path: '' },
      }).toEqual({
        ...comparable(wrongPassword),
        body: { ...comparable(wrongPassword).body, path: '' },
      });
    });

    it('refuses an unverified account only after the correct password', async () => {
      const email = newEmail();
      await register(email).expect(202);

      const right = await api()
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(403);
      expect(right.body.code).toBe('EMAIL_NOT_VERIFIED');

      const wrong = await api()
        .post('/api/v1/auth/login')
        .send({ email, password: 'wrong-password-1' })
        .expect(401);
      expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
    });

    it('refuses a suspended account', async () => {
      const email = await registerAndVerify();
      await prisma.user.update({
        where: { email },
        data: { status: 'SUSPENDED' },
      });

      const res = await api()
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(403);

      expect(res.body.code).toBe('ACCOUNT_SUSPENDED');
    });
  });

  // ───────────────────────────── Access tokens ─────────────────────────────

  describe('access tokens and GET /auth/me', () => {
    it('returns the current user without sensitive fields', async () => {
      const email = await registerAndVerify();
      const { accessToken } = await login(email);

      const res = await me(accessToken).expect(200);

      expect(res.body).toMatchObject({
        email,
        role: 'STUDENT',
        status: 'ACTIVE',
        university: { id: universityId },
        profile: { fullName: 'Test Student' },
      });
      expect(JSON.stringify(res.body)).not.toMatch(
        /passwordHash|argon2|tokenHash/,
      );
    });

    it('requires a token', async () => {
      const res = await api().get('/api/v1/auth/me').expect(401);

      expect(res.body.code).toBe('AUTH_REQUIRED');
    });

    it('rejects an expired access token', async () => {
      const email = await registerAndVerify();
      const { accessToken } = await login(email);
      const { sub, sid } = JSON.parse(
        Buffer.from(accessToken.split('.')[1], 'base64url').toString(),
      ) as {
        sub: string;
        sid: string;
      };
      const expired = await jwt.signAsync(
        { sub, sid, typ: 'access' },
        { expiresIn: -60 },
      );

      const res = await me(expired).expect(401);

      expect(res.body.code).toBe('ACCESS_TOKEN_EXPIRED');
    });

    it('rejects tokens with a wrong signature or the "none" algorithm', async () => {
      const email = await registerAndVerify();
      const { accessToken } = await login(email);
      const [header, payload] = accessToken.split('.');
      const { sub, sid } = JSON.parse(
        Buffer.from(payload, 'base64url').toString(),
      ) as {
        sub: string;
        sid: string;
      };

      const foreign = await jwt.signAsync(
        { sub, sid, typ: 'access' },
        { secret: 'a-completely-different-secret-value-123456' },
      );
      const unsigned = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${payload}.`;

      for (const token of [
        foreign,
        unsigned,
        `${header}.${payload}.tampered`,
      ]) {
        const res = await me(token).expect(401);
        expect(res.body.code).toBe('INVALID_ACCESS_TOKEN');
      }
    });
  });

  // ───────────────────────────── Refresh tokens ─────────────────────────────

  describe('refresh tokens', () => {
    it('exchanges a valid refresh token for new tokens and rotates it', async () => {
      const email = await registerAndVerify();
      const first = await login(email);

      const res = await refresh(first.refreshToken).expect(200);
      const second = res.body as LoginBody;

      // (The access token may be byte-identical if issued in the same second:
      // same user, session and timestamp. Rotation concerns the refresh token.)
      expect(second.refreshToken).not.toBe(first.refreshToken);
      const oldRow = await prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(first.refreshToken) },
      });
      const newRow = await prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(second.refreshToken) },
      });
      expect(oldRow.revokedReason).toBe('ROTATED');
      expect(newRow.revokedAt).toBeNull();
      expect(newRow.familyId).toBe(oldRow.familyId); // same session
      await me(second.accessToken).expect(200);
    });

    it('detects reuse of a rotated refresh token and ends the whole session', async () => {
      const email = await registerAndVerify();
      const first = await login(email);
      const second = (await refresh(first.refreshToken).expect(200))
        .body as LoginBody;

      // An attacker replays the old token.
      const reuse = await refresh(first.refreshToken).expect(401);
      expect(reuse.body.code).toBe('REFRESH_TOKEN_REUSED');

      // The legitimate newer token and its access token stop working too.
      expect((await refresh(second.refreshToken).expect(401)).body.code).toBe(
        'INVALID_REFRESH_TOKEN',
      );
      expect((await me(second.accessToken).expect(401)).body.code).toBe(
        'SESSION_REVOKED',
      );
      const row = await prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(second.refreshToken) },
      });
      expect(row.revokedReason).toBe('REUSE_DETECTED');
    });

    it('rejects an expired refresh token', async () => {
      const email = await registerAndVerify();
      const { refreshToken } = await login(email);
      await prisma.refreshToken.update({
        where: { tokenHash: hashToken(refreshToken) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      expect((await refresh(refreshToken).expect(401)).body.code).toBe(
        'INVALID_REFRESH_TOKEN',
      );
    });
  });

  // ───────────────────────────── Logout ─────────────────────────────

  describe('logout', () => {
    it('logout ends only the current device session', async () => {
      const email = await registerAndVerify();
      const phone = await login(email);
      const laptop = await login(email);

      await api()
        .post('/api/v1/auth/logout')
        .send({ refreshToken: phone.refreshToken })
        .expect(204);

      expect((await refresh(phone.refreshToken).expect(401)).body.code).toBe(
        'INVALID_REFRESH_TOKEN',
      );
      expect((await me(phone.accessToken).expect(401)).body.code).toBe(
        'SESSION_REVOKED',
      );
      await me(laptop.accessToken).expect(200);
      await refresh(laptop.refreshToken).expect(200);
    });

    it('logout-all ends every session of the user', async () => {
      const email = await registerAndVerify();
      const phone = await login(email);
      const laptop = await login(email);

      await api()
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${phone.accessToken}`)
        .expect(204);

      for (const session of [phone, laptop]) {
        await refresh(session.refreshToken).expect(401);
        await me(session.accessToken).expect(401);
      }
      const reasons = await prisma.refreshToken.findMany({
        where: { user: { email } },
        select: { revokedReason: true },
      });
      expect(reasons.every((r) => r.revokedReason === 'LOGOUT_ALL')).toBe(true);
    });

    it('logout-all requires authentication and logout ignores unknown tokens', async () => {
      await api().post('/api/v1/auth/logout-all').expect(401);
      await api()
        .post('/api/v1/auth/logout')
        .send({ refreshToken: 'B'.repeat(43) })
        .expect(204);
    });
  });

  // ───────────────────────────── Password reset ─────────────────────────────

  describe('password reset', () => {
    it('resets the password with the emailed token and logs out every device', async () => {
      const email = await registerAndVerify();
      const session = await login(email);

      await api()
        .post('/api/v1/auth/forgot-password')
        .send({ email })
        .expect(202);
      const token = tokenFrom(
        latestMail(email, 'Reset your SkillSphere password'),
      );
      await api()
        .post('/api/v1/auth/reset-password')
        .send({
          token,
          newPassword: NEW_PASSWORD,
          confirmPassword: NEW_PASSWORD,
        })
        .expect(200);

      await api()
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(401);
      await login(email, NEW_PASSWORD);
      await refresh(session.refreshToken).expect(401);
      await me(session.accessToken).expect(401);
      expect(latestMail(email, 'password was changed')).toBeDefined();
    });

    it('rejects a reset token that was already used', async () => {
      const email = await registerAndVerify();
      await api()
        .post('/api/v1/auth/forgot-password')
        .send({ email })
        .expect(202);
      const token = tokenFrom(latestMail(email, 'Reset'));
      const body = {
        token,
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      };
      await api().post('/api/v1/auth/reset-password').send(body).expect(200);

      const res = await api()
        .post('/api/v1/auth/reset-password')
        .send(body)
        .expect(400);

      expect(res.body.code).toBe('INVALID_OR_EXPIRED_TOKEN');
    });

    it('rejects an expired reset token', async () => {
      const email = await registerAndVerify();
      await api()
        .post('/api/v1/auth/forgot-password')
        .send({ email })
        .expect(202);
      const token = tokenFrom(latestMail(email, 'Reset'));
      await prisma.oneTimeToken.update({
        where: { tokenHash: hashToken(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const res = await api()
        .post('/api/v1/auth/reset-password')
        .send({
          token,
          newPassword: NEW_PASSWORD,
          confirmPassword: NEW_PASSWORD,
        })
        .expect(400);

      expect(res.body.code).toBe('INVALID_OR_EXPIRED_TOKEN');
      await login(email); // old password still works
    });

    it('rejects a weak new password, including one containing the email name', async () => {
      const email = await registerAndVerify('harbour');
      await api()
        .post('/api/v1/auth/forgot-password')
        .send({ email })
        .expect(202);
      const token = tokenFrom(latestMail(email, 'Reset'));

      await api()
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'short1', confirmPassword: 'short1' })
        .expect(400);
      const withName = `${email.split('@')[0]}-secret-9`;
      const res = await api()
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: withName, confirmPassword: withName })
        .expect(400);
      expect(res.body.code).toBe('WEAK_PASSWORD');
    });
  });

  // ───────────────────────────── Account enumeration ─────────────────────────────

  describe('account enumeration protection', () => {
    it('forgot-password and resend-verification answer identically for unknown, unverified and verified emails', async () => {
      const verified = await registerAndVerify();
      const unverified = newEmail();
      await register(unverified).expect(202);
      const unknown = `ghost-${run}@cs.${DOMAIN}`;

      for (const path of [
        '/api/v1/auth/forgot-password',
        '/api/v1/auth/resend-verification',
      ]) {
        const answers = [];
        for (const email of [unknown, unverified, verified]) {
          answers.push(comparable(await api().post(path).send({ email })));
        }
        expect(answers[0].status).toBe(202);
        expect(answers[1]).toEqual(answers[0]);
        expect(answers[2]).toEqual(answers[0]);
      }
      expect(mailsTo(unknown)).toHaveLength(0);
    });
  });

  it('cleans up after itself (row counts match the start of the run)', async () => {
    await prisma.user.deleteMany({ where: { universityId } });
    await prisma.university.delete({ where: { id: universityId } });
    universityId = '';

    expect(await countAll()).toEqual(countsBefore);
  });
});
