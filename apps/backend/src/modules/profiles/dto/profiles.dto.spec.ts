import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateSkillListingDto,
  SkillSearchQueryDto,
  UpdateSkillListingDto,
} from '../../skills/dto/skills.dto.js';
import { canonicalTimeZone, UpdateProfileDto } from './profiles.dto.js';

/** Runs the same transform + validation as the global ValidationPipe. */
async function check<T extends object>(
  cls: new () => T,
  plain: Record<string, unknown>,
) {
  const instance = plainToInstance(cls, plain);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instance, failed: errors.map((e) => e.property) };
}

describe('UpdateProfileDto', () => {
  it('accepts an empty update', async () => {
    expect((await check(UpdateProfileDto, {})).failed).toEqual([]);
  });

  it('normalises names and keeps valid values', async () => {
    const { instance, failed } = await check(UpdateProfileDto, {
      fullName: "  Ana   María  O'Neil ",
      displayName: ' ana_m-2 ',
      timezone: 'europe/london',
      languages: [' EN ', 'bn', 'en'],
    });
    expect(failed).toEqual([]);
    expect(instance).toMatchObject({
      fullName: "Ana María O'Neil",
      displayName: 'ana_m-2',
      timezone: 'Europe/London',
      languages: ['en', 'bn'],
    });
  });

  it.each([
    'fullName',
    'displayName',
    'timezone',
    'languages',
    'isDiscoverable',
  ])('rejects null for the required field %s', async (field) => {
    expect((await check(UpdateProfileDto, { [field]: null })).failed).toEqual([
      field,
    ]);
  });

  it('turns empty optional text into null (clears it)', async () => {
    const { instance, failed } = await check(UpdateProfileDto, {
      headline: '   ',
      bio: '',
      firstName: ' ',
    });
    expect(failed).toEqual([]);
    expect(instance).toMatchObject({
      headline: null,
      bio: null,
      firstName: null,
    });
  });

  it('keeps line breaks in the bio but limits blank lines', async () => {
    const { instance } = await check(UpdateProfileDto, {
      bio: '  Line 1\r\n\r\n\r\n\r\nLine 2\t!  ',
    });
    expect(instance.bio).toBe('Line 1\n\nLine 2 !');
  });

  it.each([
    ['fullName', 'A'],
    ['fullName', 'x'.repeat(101)],
    ['fullName', 'Robert<script>'],
    ['displayName', '_starts-with-symbol'],
    ['displayName', 'emoji 😀'],
    ['headline', 'x'.repeat(121)],
    ['bio', 'x'.repeat(1001)],
    ['bio', 'bell\u0007'],
    ['fieldOfStudy', 'x'.repeat(121)],
    ['studyLevel', 'MASTERS'],
    ['yearOfStudy', 0],
    ['yearOfStudy', 11],
    ['yearOfStudy', 2.5],
    ['yearOfStudy', '2'],
    ['timezone', 'Mars/Olympus_Mons'],
    ['timezone', '+05:30'],
    ['languages', ['english']],
    ['languages', 'en'],
    [
      'languages',
      Array.from({ length: 11 }, (_, i) => `l${String.fromCharCode(97 + i)}`),
    ],
    ['isDiscoverable', 'yes'],
  ])('rejects %s = %j', async (field, value) => {
    expect((await check(UpdateProfileDto, { [field]: value })).failed).toEqual([
      field,
    ]);
  });

  it.each(['email', 'avatarUrl', 'universityId', 'userId', 'role', 'status'])(
    'rejects the non-editable field %s',
    async (field) => {
      expect((await check(UpdateProfileDto, { [field]: 'x' })).failed).toEqual([
        field,
      ]);
    },
  );
});

describe('canonicalTimeZone', () => {
  it('canonicalises known zones and rejects unknown ones', () => {
    expect(canonicalTimeZone('UTC')).toBe('UTC');
    expect(canonicalTimeZone('asia/dhaka')).toBe('Asia/Dhaka');
    // Modern names are kept even though the runtime resolves them to legacy aliases.
    expect(canonicalTimeZone('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(canonicalTimeZone('Europe/Kyiv')).toBe('Europe/Kyiv');
    expect(canonicalTimeZone('Nowhere/City')).toBeNull();
    expect(canonicalTimeZone('x'.repeat(65))).toBeNull();
  });
});

describe('skills DTOs', () => {
  const SKILL_ID = '01900000-0000-7000-8000-0000000000bb';

  it('converts and defaults search query parameters', async () => {
    const { instance, failed } = await check(SkillSearchQueryDto, {
      page: '2',
      pageSize: '5',
      search: '  py ',
    });
    expect(failed).toEqual([]);
    expect(instance).toMatchObject({ page: 2, pageSize: 5, search: 'py' });

    const defaults = await check(SkillSearchQueryDto, { search: '   ' });
    expect(defaults.instance).toMatchObject({
      page: 1,
      pageSize: 20,
      search: undefined,
    });
  });

  it.each([
    ['page', '0'],
    ['page', 'abc'],
    ['pageSize', '51'],
    ['categoryId', 'not-a-uuid'],
    ['search', 'x'.repeat(101)],
  ])('rejects query %s = %j', async (field, value) => {
    expect(
      (await check(SkillSearchQueryDto, { [field]: value })).failed,
    ).toEqual([field]);
  });

  it('validates a new listing', async () => {
    expect(
      (
        await check(CreateSkillListingDto, {
          skillId: SKILL_ID,
          type: 'TEACH',
          level: 'EXPERT',
        })
      ).failed,
    ).toEqual([]);
    expect(
      (
        await check(CreateSkillListingDto, {
          skillId: 'x',
          type: 'MENTOR',
          level: 'GURU',
        })
      ).failed.sort(),
    ).toEqual(['level', 'skillId', 'type']);
    expect(
      (
        await check(CreateSkillListingDto, {
          skillId: SKILL_ID,
          type: 'LEARN',
          level: 'BEGINNER',
          userId: SKILL_ID,
        })
      ).failed,
    ).toEqual(['userId']);
  });

  it('allows only level and description when updating a listing', async () => {
    expect(
      (
        await check(UpdateSkillListingDto, {
          level: 'ADVANCED',
          description: '',
        })
      ).instance.description,
    ).toBeNull();
    expect(
      (await check(UpdateSkillListingDto, { description: 'x'.repeat(501) }))
        .failed,
    ).toEqual(['description']);
    expect(
      (await check(UpdateSkillListingDto, { skillId: SKILL_ID })).failed,
    ).toEqual(['skillId']);
    expect(
      (await check(UpdateSkillListingDto, { type: 'LEARN' })).failed,
    ).toEqual(['type']);
  });
});
