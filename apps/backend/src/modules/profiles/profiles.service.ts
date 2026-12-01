import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  groupListings,
  LISTING_SELECT,
  OFFERED_SKILL_WHERE,
} from '../skills/skill-listing.mapper.js';
import { isVisibleStudent } from './visibility.js';
import type {
  MyProfileDto,
  PublicProfileDto,
  UpdateProfileDto,
} from './dto/profiles.dto.js';

/** Machine-readable error codes returned in the `code` field by the profile endpoints. */
export const ProfilesErrorCode = {
  /** No such student, or their profile is hidden / not active. Deliberately one code for all cases. */
  PROFILE_NOT_FOUND: 'PROFILE_NOT_FOUND',
} as const;

const PROFILE_FIELDS = {
  fullName: true,
  firstName: true,
  lastName: true,
  displayName: true,
  headline: true,
  bio: true,
  avatarUrl: true,
  fieldOfStudy: true,
  studyLevel: true,
  yearOfStudy: true,
  timezone: true,
  languages: true,
  isDiscoverable: true,
  updatedAt: true,
} as const satisfies Prisma.ProfileSelect;

/** Everything needed for either view; the mappers below decide what each audience sees. */
function userSelect(onlyActiveSkills: boolean) {
  return {
    id: true,
    email: true,
    role: true,
    status: true,
    emailVerifiedAt: true,
    createdAt: true,
    university: { select: { id: true, name: true, shortName: true } },
    profile: { select: PROFILE_FIELDS },
    skills: {
      // Public view: only skills still offered (active skill in an active category).
      where: onlyActiveSkills ? { skill: OFFERED_SKILL_WHERE } : {},
      select: LISTING_SELECT,
    },
  } as const satisfies Prisma.UserSelect;
}

type UserRow = Prisma.UserGetPayload<{ select: ReturnType<typeof userSelect> }>;
type UserWithProfile = UserRow & { profile: NonNullable<UserRow['profile']> };

/** Fields that `PATCH /profiles/me` may write. Anything else is never copied from the request. */
const EDITABLE_FIELDS = [
  'fullName',
  'displayName',
  'firstName',
  'lastName',
  'headline',
  'bio',
  'fieldOfStudy',
  'studyLevel',
  'yearOfStudy',
  'timezone',
  'languages',
  'isDiscoverable',
] as const satisfies readonly (keyof UpdateProfileDto &
  keyof Prisma.ProfileUpdateInput)[];

@Injectable()
export class ProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyProfile(userId: string): Promise<MyProfileDto> {
    const user = await this.findUser(userId, false);
    if (!user) throw this.notFound();
    return this.toMyProfile(user);
  }

  async updateMyProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<MyProfileDto> {
    const data: Prisma.ProfileUpdateInput = {};
    for (const field of EDITABLE_FIELDS) {
      if (dto[field] !== undefined) {
        (data as Record<string, unknown>)[field] = dto[field];
      }
    }
    if (Object.keys(data).length > 0) {
      // `where` is the caller's own id from the access token: nobody can edit someone else's profile.
      const { count } = await this.prisma.profile.updateMany({
        where: { userId },
        data,
      });
      if (count === 0) throw this.notFound();
    }
    return this.getMyProfile(userId);
  }

  /**
   * Another student's public profile. Accounts that fail the shared visibility
   * rule (visibility.ts: student, active, verified, not hidden) get the same 404
   * as an unknown id, so the endpoint cannot be used to find out which accounts
   * exist. You can always view your own.
   */
  async getPublicProfile(
    viewerId: string,
    userId: string,
  ): Promise<PublicProfileDto> {
    const user = await this.findUser(userId, true);
    if (!user) throw this.notFound();
    const isSelf = viewerId === userId;
    if (!isSelf && !isVisibleStudent(user)) throw this.notFound();
    return this.toPublicProfile(user);
  }

  private async findUser(
    userId: string,
    onlyActiveSkills: boolean,
  ): Promise<UserWithProfile | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: userSelect(onlyActiveSkills),
    });
    return user?.profile ? (user as UserWithProfile) : null;
  }

  private toPublicProfile(user: UserWithProfile): PublicProfileDto {
    return publicFields(user);
  }

  private toMyProfile(user: UserWithProfile): MyProfileDto {
    const p = user.profile;
    return {
      ...publicFields(user),
      email: user.email,
      fullName: p.fullName,
      firstName: p.firstName,
      lastName: p.lastName,
      isDiscoverable: p.isDiscoverable,
      university: user.university,
      updatedAt: p.updatedAt,
    };
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      message: 'Profile not found.',
      code: ProfilesErrorCode.PROFILE_NOT_FOUND,
    });
  }
}

/** The public view, built field by field (allowlist) so a new private column can never leak by accident. */
function publicFields(user: UserWithProfile) {
  const p = user.profile;
  return {
    userId: user.id,
    displayName: p.displayName,
    headline: p.headline,
    bio: p.bio,
    avatarUrl: p.avatarUrl,
    fieldOfStudy: p.fieldOfStudy,
    studyLevel: p.studyLevel,
    yearOfStudy: p.yearOfStudy,
    timezone: p.timezone,
    languages: p.languages,
    memberSince: user.createdAt,
    university: user.university
      ? { name: user.university.name, shortName: user.university.shortName }
      : null,
    ...groupListings(user.skills),
  };
}
