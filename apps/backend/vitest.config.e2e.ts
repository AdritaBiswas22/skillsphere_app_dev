import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // E2E files share one real database; running them one at a time keeps
    // their "database left unchanged" checks reliable.
    fileParallelism: false,
    // Argon2id hashing is deliberately slow; give API flows room.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
