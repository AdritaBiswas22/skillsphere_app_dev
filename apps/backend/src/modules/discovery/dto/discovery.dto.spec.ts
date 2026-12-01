import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MatchQueryDto, StudentSearchQueryDto } from './discovery.dto.js';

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

const UUID = '01900000-0000-7000-8000-0000000000bb';

describe('StudentSearchQueryDto', () => {
  it('applies defaults and converts query strings', async () => {
    const { instance, failed } = await check(StudentSearchQueryDto, {
      page: '2',
      pageSize: '10',
      q: '  maya ',
    });
    expect(failed).toEqual([]);
    expect(instance).toMatchObject({
      page: 2,
      pageSize: 10,
      q: 'maya',
      sort: 'name',
    });
    expect(
      (await check(StudentSearchQueryDto, { q: '   ' })).instance.q,
    ).toBeUndefined();
  });

  it('accepts every filter together', async () => {
    const { failed } = await check(StudentSearchQueryDto, {
      q: 'py',
      skillId: UUID,
      categoryId: UUID,
      type: 'TEACH',
      minLevel: 'ADVANCED',
      universityId: UUID,
      sort: 'newest',
    });
    expect(failed).toEqual([]);
  });

  it.each([
    ['q', 'x'.repeat(101)],
    ['skillId', "1' OR '1'='1"],
    ['categoryId', 'abc'],
    ['universityId', '123'],
    ['type', 'MENTOR'],
    ['minLevel', 'GURU'],
    ['sort', 'score; DROP TABLE users'],
    ['page', '0'],
    ['page', '1001'],
    ['pageSize', '51'],
    ['email', 'a@b.c'],
  ])('rejects %s = %j', async (field, value) => {
    expect(
      (await check(StudentSearchQueryDto, { [field]: value })).failed,
    ).toEqual([field]);
  });
});

describe('MatchQueryDto', () => {
  it('defaults to ALL directions', async () => {
    const { instance, failed } = await check(MatchQueryDto, {});
    expect(failed).toEqual([]);
    expect(instance).toMatchObject({ direction: 'ALL', page: 1, pageSize: 20 });
  });

  it('rejects unknown directions and extra fields', async () => {
    expect(
      (await check(MatchQueryDto, { direction: 'EVERYONE' })).failed,
    ).toEqual(['direction']);
    expect((await check(MatchQueryDto, { userId: UUID })).failed).toEqual([
      'userId',
    ]);
  });
});
