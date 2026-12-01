import { BadRequestException } from '@nestjs/common';
import { UuidParamPipe } from './uuid-param.pipe.js';

describe('UuidParamPipe', () => {
  const pipe = new UuidParamPipe();

  it('accepts UUIDs (including v7) and lower-cases them', () => {
    expect(pipe.transform('0193A1B2-C3D4-7E5F-8A6B-7C8D9E0F1A2B')).toBe(
      '0193a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
    );
  });

  it.each([
    '',
    'abc',
    '123',
    '0193a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2',
    "1' OR '1'='1",
    '0193a1b2c3d47e5f8a6b7c8d9e0f1a2b',
  ])('rejects %j with 400 INVALID_ID', (value) => {
    try {
      pipe.transform(value);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'INVALID_ID',
      });
    }
  });
});
