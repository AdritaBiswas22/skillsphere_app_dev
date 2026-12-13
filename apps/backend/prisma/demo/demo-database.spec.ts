import { assertDemoDatabase, demoDatabaseUrl } from './demo-database.js';

describe('demo database safety', () => {
  const env = (DATABASE_URL: string, NODE_ENV = 'development') => ({
    DATABASE_URL,
    NODE_ENV,
  });

  it('always targets skillsphere_demo, whatever DATABASE_URL names', () => {
    for (const name of ['skillsphere_dev', 'skillsphere_test', 'other']) {
      const url = demoDatabaseUrl(
        env(`postgresql://u:p@localhost:5432/${name}?host=evil.example#x`),
      );
      expect(url).toBe('postgresql://u:p@localhost:5432/skillsphere_demo');
    }
  });

  it('refuses other computers and production', () => {
    for (const host of ['db.example.com', '10.0.0.5', 'localhost.evil.com']) {
      expect(() => demoDatabaseUrl(env(`postgresql://u:p@${host}/x`))).toThrow(
        'on this computer',
      );
    }
    expect(() =>
      demoDatabaseUrl(env('postgresql://u:p@localhost/x', 'production')),
    ).toThrow('production');
    expect(() => demoDatabaseUrl({})).toThrow('DATABASE_URL');
  });

  it('only accepts the marked demo database on this computer', () => {
    const demo = {
      name: 'skillsphere_demo',
      marker: 'SkillSphere demo environment (npm run demo:seed)',
      address: '127.0.0.1',
    };
    expect(() => assertDemoDatabase(demo)).not.toThrow();
    for (const change of [
      { name: 'skillsphere_dev' },
      { name: 'skillsphere_test' },
      { marker: null },
      { marker: 'something else' },
      { address: '10.0.0.5' },
    ]) {
      expect(() => assertDemoDatabase({ ...demo, ...change })).toThrow(
        'Safety check failed',
      );
    }
  });
});
