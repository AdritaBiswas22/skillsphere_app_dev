import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  type OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import {
  hashPassword,
  verifyPassword,
} from '../../common/security/password-hash.js';
import { generateSecureToken } from '../../common/security/tokens.js';
import type { UserRole } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import { UniversitiesService } from '../universities/universities.service.js';
import {
  accountExistsEmail,
  passwordChangedEmail,
  passwordResetEmail,
  verificationEmail,
} from './auth-emails.js';
import { AuthErrorCode, type ClientInfo } from './auth.types.js';
import type {
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
} from './dto/auth-requests.dto.js';
import type {
  AuthUserDto,
  LoginResponseDto,
  MessageResponseDto,
} from './dto/auth-responses.dto.js';
import { OneTimeTokenService } from './one-time-token.service.js';
import { passwordProblems } from './password-policy.js';
import { type IssuedTokens, SessionService } from './session.service.js';

/** Identical responses whether or not an account exists (prevents account enumeration). */
export const AuthMessages = {
  REGISTERED:
    'Registration received. Please check your university email for a link to verify your account.',
  VERIFICATION_RESENT:
    'If an unverified account exists for this email, a new verification link has been sent.',
  RESET_REQUESTED:
    'If an account exists for this email, a password reset link has been sent.',
  EMAIL_VERIFIED: 'Your email address is verified. You can now log in.',
  PASSWORD_CHANGED:
    'Your password has been changed and all devices were logged out. Please log in again.',
} as const;

const USER_SUMMARY_SELECT = {
  id: true,
  email: true,
  role: true,
  status: true,
  emailVerifiedAt: true,
  createdAt: true,
  university: { select: { id: true, name: true, shortName: true } },
  profile: { select: { fullName: true, displayName: true, avatarUrl: true } },
} as const;

/** Profile display names are limited to 60 characters (counted by real characters, not bytes). */
function displayNameFrom(fullName: string): string {
  const chars = Array.from(fullName);
  return chars.length <= 60 ? fullName : chars.slice(0, 60).join('').trim();
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly verificationTtlHours: number;
  private readonly resetTtlMinutes: number;
  private readonly emailCooldownMs: number;
  private readonly linkBaseUrl: string;
  /** Hash of a random password; checked when an email is unknown so login takes the same time. */
  private dummyPasswordHash = '';

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly oneTimeTokens: OneTimeTokenService,
    private readonly universities: UniversitiesService,
    private readonly mail: MailService,
    config: ConfigService<Env, true>,
  ) {
    this.verificationTtlHours = config.get('EMAIL_VERIFICATION_TTL_HOURS', {
      infer: true,
    });
    this.resetTtlMinutes = config.get('PASSWORD_RESET_TTL_MINUTES', {
      infer: true,
    });
    this.emailCooldownMs =
      config.get('AUTH_EMAIL_COOLDOWN_SECONDS', { infer: true }) * 1000;
    this.linkBaseUrl = config
      .get('EMAIL_LINK_BASE_URL', { infer: true })
      .replace(/\/+$/, '');
  }

  async onModuleInit(): Promise<void> {
    this.dummyPasswordHash = await hashPassword(generateSecureToken());
  }

  // ─────────────────────────────── Registration ───────────────────────────────

  async register(dto: RegisterDto): Promise<MessageResponseDto> {
    const university = await this.universities.findUniversityForEmail(
      dto.email,
    );
    if (!university) {
      throw new BadRequestException({
        message:
          'Please use your university email address. This email domain does not belong to a participating university.',
        code: AuthErrorCode.UNIVERSITY_DOMAIN_NOT_ALLOWED,
      });
    }

    // Hash before checking for an existing account, so both paths take similar time.
    const passwordHash = await hashPassword(dto.password);
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: {
        id: true,
        status: true,
        emailVerifiedAt: true,
        profile: { select: { fullName: true } },
      },
    });

    if (existing) {
      if (
        existing.status === 'PENDING_VERIFICATION' &&
        !existing.emailVerifiedAt
      ) {
        // Never-verified account: the newest registration wins. This defeats
        // "pre-registration" attacks where someone signs up with another
        // student's email first; the real owner's password replaces theirs and
        // only the newest emailed link works.
        await this.prisma.user.update({
          where: { id: existing.id },
          data: {
            passwordHash,
            universityId: university.universityId,
            profile: {
              upsert: {
                create: {
                  fullName: dto.fullName,
                  displayName: displayNameFrom(dto.fullName),
                },
                update: {
                  fullName: dto.fullName,
                  displayName: displayNameFrom(dto.fullName),
                },
              },
            },
          },
        });
        await this.sendVerification(existing.id, dto.email, dto.fullName);
      } else {
        void this.mail.send(
          accountExistsEmail({
            to: dto.email,
            name: existing.profile?.fullName ?? dto.fullName,
          }),
        );
      }
      return { message: AuthMessages.REGISTERED };
    }

    let userId: string;
    try {
      const user = await this.prisma.user.create({
        data: {
          email: dto.email,
          passwordHash,
          universityId: university.universityId,
          profile: {
            create: {
              fullName: dto.fullName,
              displayName: displayNameFrom(dto.fullName),
            },
          },
        },
        select: { id: true },
      });
      userId = user.id;
    } catch (error) {
      // Two registrations for the same email at the same moment: the database
      // allows only one. The other gets the same generic answer.
      if (isUniqueViolation(error)) return { message: AuthMessages.REGISTERED };
      throw error;
    }

    await this.sendVerification(userId, dto.email, dto.fullName);
    return { message: AuthMessages.REGISTERED };
  }

  // ─────────────────────────────── Email verification ───────────────────────────────

  async verifyEmail(rawToken: string): Promise<MessageResponseDto> {
    const record = await this.oneTimeTokens.findValid(
      rawToken,
      'EMAIL_VERIFICATION',
    );
    if (!record) throw this.invalidLink('verification');

    await this.prisma.$transaction(async (tx) => {
      if (!(await this.oneTimeTokens.consume(record.id, tx)))
        throw this.invalidLink('verification');
      const now = new Date();
      await tx.user.update({
        where: { id: record.userId },
        data: { emailVerifiedAt: now },
      });
      // Only a pending account becomes active; a suspended one stays suspended.
      await tx.user.updateMany({
        where: { id: record.userId, status: 'PENDING_VERIFICATION' },
        data: { status: 'ACTIVE' },
      });
      await this.oneTimeTokens.invalidateAll(
        record.userId,
        'EMAIL_VERIFICATION',
        tx,
      );
    });
    return { message: AuthMessages.EMAIL_VERIFIED };
  }

  async resendVerification(email: string): Promise<MessageResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        status: true,
        emailVerifiedAt: true,
        profile: { select: { fullName: true } },
      },
    });
    if (
      user &&
      user.status === 'PENDING_VERIFICATION' &&
      !user.emailVerifiedAt &&
      !(await this.oneTimeTokens.issuedWithin(
        user.id,
        'EMAIL_VERIFICATION',
        this.emailCooldownMs,
      ))
    ) {
      await this.sendVerification(
        user.id,
        email,
        user.profile?.fullName ?? 'there',
      );
    }
    return { message: AuthMessages.VERIFICATION_RESENT };
  }

  // ─────────────────────────────── Login & sessions ───────────────────────────────

  async login(dto: LoginDto, client: ClientInfo): Promise<LoginResponseDto> {
    return this.startSessionFor(await this.checkCredentials(dto), client);
  }

  /**
   * Admin web sign-in (decision N1): the same checks as login, then only an
   * administrator gets a session. Anyone else is refused before a session
   * exists, so no refresh token is ever created for them. (The refusal tells a
   * caller who knows the password nothing the phone login wouldn't.)
   */
  async webLogin(dto: LoginDto, client: ClientInfo): Promise<LoginResponseDto> {
    const user = await this.checkCredentials(dto);
    if (user.role !== 'ADMIN') {
      throw new ForbiddenException({
        message: 'This account can’t use the admin dashboard.',
        code: AuthErrorCode.ROLE_NOT_ALLOWED,
      });
    }
    return this.startSessionFor(user, client);
  }

  /** The password, account status and verification checks of every login. */
  private async checkCredentials(
    dto: LoginDto,
  ): Promise<{ id: string; role: UserRole }> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: {
        id: true,
        role: true,
        passwordHash: true,
        status: true,
        emailVerifiedAt: true,
      },
    });
    // Always run Argon2id, even for unknown emails, so timing reveals nothing.
    const passwordOk = await verifyPassword(
      user?.passwordHash ?? this.dummyPasswordHash,
      dto.password,
    );
    if (!user || !passwordOk) {
      throw new UnauthorizedException({
        message: 'Invalid email or password.',
        code: AuthErrorCode.INVALID_CREDENTIALS,
      });
    }

    // The password is correct, so it is safe to explain why login is refused.
    if (user.status === 'SUSPENDED') {
      throw new ForbiddenException({
        message: 'This account has been suspended. Please contact support.',
        code: AuthErrorCode.ACCOUNT_SUSPENDED,
      });
    }
    if (user.status === 'DEACTIVATED') {
      throw new ForbiddenException({
        message: 'This account has been deactivated.',
        code: AuthErrorCode.ACCOUNT_DEACTIVATED,
      });
    }
    if (user.status !== 'ACTIVE' || !user.emailVerifiedAt) {
      throw new ForbiddenException({
        message:
          'Please verify your university email address before logging in.',
        code: AuthErrorCode.EMAIL_NOT_VERIFIED,
      });
    }

    return { id: user.id, role: user.role };
  }

  private async startSessionFor(
    user: { id: string; role: UserRole },
    client: ClientInfo,
  ): Promise<LoginResponseDto> {
    const tokens = await this.sessions.startSession(user.id, user.role, client);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    return { ...tokens, user: await this.getCurrentUser(user.id) };
  }

  refresh(rawRefreshToken: string, client: ClientInfo): Promise<IssuedTokens> {
    return this.sessions.rotate(rawRefreshToken, client);
  }

  /** Admin web refresh: like refresh, but ends the session of a former administrator. */
  webRefresh(
    rawRefreshToken: string,
    client: ClientInfo,
  ): Promise<IssuedTokens> {
    return this.sessions.rotate(rawRefreshToken, client, { adminOnly: true });
  }

  logout(rawRefreshToken: string): Promise<void> {
    return this.sessions.logout(rawRefreshToken);
  }

  async logoutAll(userId: string): Promise<void> {
    await this.sessions.revokeAllForUser(userId, 'LOGOUT_ALL');
  }

  async getCurrentUser(userId: string): Promise<AuthUserDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: USER_SUMMARY_SELECT,
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  // ─────────────────────────────── Password reset ───────────────────────────────

  async forgotPassword(email: string): Promise<MessageResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        status: true,
        profile: { select: { fullName: true } },
      },
    });
    if (
      user &&
      (user.status === 'ACTIVE' || user.status === 'PENDING_VERIFICATION') &&
      !(await this.oneTimeTokens.issuedWithin(
        user.id,
        'PASSWORD_RESET',
        this.emailCooldownMs,
      ))
    ) {
      const { token } = await this.oneTimeTokens.issue(
        user.id,
        'PASSWORD_RESET',
        this.resetTtlMinutes * 60_000,
      );
      void this.mail.send(
        passwordResetEmail({
          to: email,
          name: user.profile?.fullName ?? 'there',
          link: `${this.linkBaseUrl}/reset-password?token=${token}`,
          token,
          expiresInMinutes: this.resetTtlMinutes,
        }),
      );
    }
    return { message: AuthMessages.RESET_REQUESTED };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<MessageResponseDto> {
    const record = await this.oneTimeTokens.findValid(
      dto.token,
      'PASSWORD_RESET',
    );
    if (!record) throw this.invalidLink('password reset');

    // The general rules were checked by the DTO; this rule needs the account's email.
    const problems = passwordProblems(dto.newPassword, {
      email: record.user.email,
    });
    if (problems.length > 0) {
      throw new BadRequestException({
        message: problems.map((p) => `newPassword ${p}`),
        code: AuthErrorCode.WEAK_PASSWORD,
      });
    }

    const passwordHash = await hashPassword(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      if (!(await this.oneTimeTokens.consume(record.id, tx)))
        throw this.invalidLink('password reset');
      await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash },
      });
      await this.oneTimeTokens.invalidateAll(
        record.userId,
        'PASSWORD_RESET',
        tx,
      );
      // Whoever knew the old password is logged out everywhere.
      await this.sessions.revokeAllForUser(record.userId, 'PASSWORD_RESET', tx);
    });

    void this.mail.send(
      passwordChangedEmail({
        to: record.user.email,
        name: record.user.profile?.fullName ?? 'there',
      }),
    );
    return { message: AuthMessages.PASSWORD_CHANGED };
  }

  // ─────────────────────────────── Helpers ───────────────────────────────

  private async sendVerification(
    userId: string,
    email: string,
    name: string,
  ): Promise<void> {
    const { token } = await this.oneTimeTokens.issue(
      userId,
      'EMAIL_VERIFICATION',
      this.verificationTtlHours * 3_600_000,
    );
    void this.mail.send(
      verificationEmail({
        to: email,
        name,
        link: `${this.linkBaseUrl}/verify-email?token=${token}`,
        token,
        expiresInHours: this.verificationTtlHours,
      }),
    );
  }

  private invalidLink(
    kind: 'verification' | 'password reset',
  ): BadRequestException {
    return new BadRequestException({
      message: `This ${kind} link is invalid, has expired or was already used. Please request a new one.`,
      code: AuthErrorCode.INVALID_OR_EXPIRED_TOKEN,
    });
  }
}
