import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation.js';
import { WebRequestGuard } from './web-request.guard.js';

const DASHBOARD = 'http://localhost:3001';

const guard = new WebRequestGuard({
  get: () => [DASHBOARD, 'https://admin.example.org'],
} as unknown as ConfigService<Env, true>);

function check(headers: Record<string, string | undefined>) {
  const context = {
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as unknown as ExecutionContext;
  try {
    return guard.canActivate(context);
  } catch (error) {
    return (error as { response?: { code?: string } }).response?.code;
  }
}

const fromDashboard = { origin: DASHBOARD, 'x-skillsphere-web': '1' };

describe('WebRequestGuard (decision N1)', () => {
  it('lets the dashboard through', () => {
    expect(check(fromDashboard)).toBe(true);
    expect(
      check({ ...fromDashboard, origin: 'https://admin.example.org' }),
    ).toBe(true);
    expect(check({ ...fromDashboard, 'sec-fetch-site': 'same-site' })).toBe(
      true,
    );
    expect(check({ ...fromDashboard, 'sec-fetch-site': 'same-origin' })).toBe(
      true,
    );
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['null (sandboxed pages, file://)', 'null'],
    ['another site', 'https://evil.example'],
    ['a lookalike', 'http://localhost:3001.evil.test'],
    ['another port', 'http://localhost:3002'],
    ['another scheme', 'https://localhost:3001'],
    ['a trailing slash', 'http://localhost:3001/'],
    ['two joined values', `${DASHBOARD}, https://evil.example`],
  ])('refuses an Origin that is %s', (_, origin) => {
    expect(check({ ...fromDashboard, origin })).toBe('ORIGIN_NOT_ALLOWED');
  });

  it.each(['cross-site', 'none'])(
    'refuses Sec-Fetch-Site %s even with an allowed Origin',
    (site) => {
      expect(check({ ...fromDashboard, 'sec-fetch-site': site })).toBe(
        'ORIGIN_NOT_ALLOWED',
      );
    },
  );

  it.each([
    ['missing', undefined],
    ['0', '0'],
    ['true', 'true'],
    ['repeated', '1, 1'],
  ])('refuses the custom header when it is %s', (_, value) => {
    expect(check({ ...fromDashboard, 'x-skillsphere-web': value })).toBe(
      'WEB_HEADER_REQUIRED',
    );
  });
});
