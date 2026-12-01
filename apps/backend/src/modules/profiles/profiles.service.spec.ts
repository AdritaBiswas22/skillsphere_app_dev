import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { UpdateProfileDto } from './dto/profiles.dto.js';
import { ProfilesErrorCode, ProfilesService } from './profiles.service.js';

const ME = '01900000-0000-7000-8000-000000000001';
const OTHER = '01900000-0000-7000-8000-000000000002';

function userRow(
  overrides: {
    id?: string;
    role?: string;
    status?: string;
    verified?: boolean;
    discoverable?: boolean;
  } = {},
) {
  return {
    id: overrides.id ?? OTHER,
    email: 'private@student.example',
    role: overrides.role ?? 'STUDENT',
    status: overrides.status ?? 'ACTIVE',
    emailVerifiedAt:
      overrides.verified === false ? null : new Date('2026-01-01'),
    createdAt: new Date('2026-01-01'),
    university: { id: 'u1', name: 'Northbridge University', shortName: 'NBU' },
    profile: {
      fullName: 'Private Legal Name',
      firstName: 'Private',
      lastName: 'Name',
      displayName: 'Pri N.',
      headline: 'Loves Python',
      bio: 'Hello',
      avatarUrl: null,
      fieldOfStudy: 'Computer Science',
      studyLevel: 'UNDERGRADUATE',
      yearOfStudy: 2,
      timezone: 'Europe/London',
      languages: ['en'],
      isDiscoverable: overrides.discoverable ?? true,
      updatedAt: new Date('2026-02-01'),
    },
    skills: [
      {
        id: 'l1',
        type: 'TEACH',
        level: 'ADVANCED',
        description: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        skill: {
          id: 's1',
          name: 'Python',
          slug: 'python',
          description: null,
          category: { id: 'c1', name: 'Tech', slug: 'tech' },
        },
      },
    ],
  };
}

function createPrismaMock() {
  return {
    user: { findUnique: vi.fn() },
    profile: { updateMany: vi.fn() },
  };
}

async function expectNotFound(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error('expected the call to fail');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(NotFoundException);
  expect((error as NotFoundException).getResponse()).toMatchObject({
    code: ProfilesErrorCode.PROFILE_NOT_FOUND,
  });
}

const PRIVATE_KEYS = [
  'email',
  'fullName',
  'firstName',
  'lastName',
  'isDiscoverable',
  'status',
  'emailVerifiedAt',
  'passwordHash',
  'updatedAt',
];

describe('ProfilesService', () => {
  let prisma: ReturnType<typeof createPrismaMock>;
  let service: ProfilesService;

  beforeEach(() => {
    prisma = createPrismaMock();
    service = new ProfilesService(prisma as unknown as PrismaService);
  });

  describe('getMyProfile', () => {
    it('returns private fields, university and listings for the caller', async () => {
      prisma.user.findUnique.mockResolvedValue(userRow({ id: ME }));

      const result = await service.getMyProfile(ME);

      expect(prisma.user.findUnique.mock.calls[0][0].where).toEqual({ id: ME });
      expect(result).toMatchObject({
        userId: ME,
        email: 'private@student.example',
        fullName: 'Private Legal Name',
        isDiscoverable: true,
        university: {
          id: 'u1',
          name: 'Northbridge University',
          shortName: 'NBU',
        },
      });
      expect(result.teaching).toHaveLength(1);
      expect(result.learning).toHaveLength(0);
    });

    it('returns 404 when the user or profile is missing', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expectNotFound(service.getMyProfile(ME));

      prisma.user.findUnique.mockResolvedValue({
        ...userRow({ id: ME }),
        profile: null,
      });
      await expectNotFound(service.getMyProfile(ME));
    });
  });

  describe('getPublicProfile', () => {
    it('returns only public fields', async () => {
      prisma.user.findUnique.mockResolvedValue(userRow());

      const result = await service.getPublicProfile(ME, OTHER);

      for (const key of PRIVATE_KEYS) expect(result).not.toHaveProperty(key);
      expect(result.university).toEqual({
        name: 'Northbridge University',
        shortName: 'NBU',
      });
      expect(result).toMatchObject({
        userId: OTHER,
        displayName: 'Pri N.',
        headline: 'Loves Python',
      });
      expect(JSON.stringify(result)).not.toContain('private@student.example');
      expect(JSON.stringify(result)).not.toContain('Private Legal Name');
    });

    it('asks the database for listings of active skills only', async () => {
      prisma.user.findUnique.mockResolvedValue(userRow());

      await service.getPublicProfile(ME, OTHER);

      expect(
        prisma.user.findUnique.mock.calls[0][0].select.skills.where,
      ).toEqual({ skill: { isActive: true, category: { isActive: true } } });
    });

    it.each([
      ['hidden', { discoverable: false }],
      ['unverified', { verified: false }],
      ['pending', { status: 'PENDING_VERIFICATION' }],
      ['suspended', { status: 'SUSPENDED' }],
      ['deactivated', { status: 'DEACTIVATED' }],
      ['admin', { role: 'ADMIN' }],
    ])('returns the same 404 for a %s profile', async (_label, overrides) => {
      prisma.user.findUnique.mockResolvedValue(userRow(overrides));
      await expectNotFound(service.getPublicProfile(ME, OTHER));
    });

    it('returns 404 for an unknown user', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expectNotFound(service.getPublicProfile(ME, OTHER));
    });

    it('lets students preview their own profile even when hidden', async () => {
      prisma.user.findUnique.mockResolvedValue(
        userRow({ id: ME, discoverable: false }),
      );

      const result = await service.getPublicProfile(ME, ME);

      expect(result.userId).toBe(ME);
      expect(result).not.toHaveProperty('email');
    });
  });

  describe('updateMyProfile', () => {
    it('writes only allow-listed fields, scoped to the caller', async () => {
      prisma.profile.updateMany.mockResolvedValue({ count: 1 });
      prisma.user.findUnique.mockResolvedValue(userRow({ id: ME }));
      const dto = {
        displayName: 'New Name',
        headline: null,
        yearOfStudy: 3,
        languages: ['en', 'bn'],
        isDiscoverable: false,
        // Not editable - must never reach the database even if validation were bypassed:
        avatarUrl: 'https://evil.example/x.png',
        userId: OTHER,
        email: 'hijack@example.com',
      } as unknown as UpdateProfileDto;

      await service.updateMyProfile(ME, dto);

      expect(prisma.profile.updateMany).toHaveBeenCalledWith({
        where: { userId: ME },
        data: {
          displayName: 'New Name',
          headline: null,
          yearOfStudy: 3,
          languages: ['en', 'bn'],
          isDiscoverable: false,
        },
      });
    });

    it('skips the write for an empty update and returns the profile', async () => {
      prisma.user.findUnique.mockResolvedValue(userRow({ id: ME }));

      const result = await service.updateMyProfile(ME, {});

      expect(prisma.profile.updateMany).not.toHaveBeenCalled();
      expect(result.userId).toBe(ME);
    });

    it('returns 404 when the caller has no profile', async () => {
      prisma.profile.updateMany.mockResolvedValue({ count: 0 });
      await expectNotFound(service.updateMyProfile(ME, { bio: 'x' }));
    });
  });
});
