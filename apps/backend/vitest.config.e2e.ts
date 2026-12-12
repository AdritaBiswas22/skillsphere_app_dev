import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // No background jobs, pushes, video rooms or online pictures unless a test asks for them.
    env: {
      REDIS_URL: '',
      FIREBASE_SERVICE_ACCOUNT_FILE: '',
      LIVEKIT_URL: '',
      LIVEKIT_API_KEY: '',
      LIVEKIT_API_SECRET: '',
      CLOUDINARY_CLOUD_NAME: '',
      CLOUDINARY_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
      // Lost-notification catch-up: only dispute-catch-up.e2e-spec.ts turns it
      // on, so it never adds notifications during other files' checks.
      NOTIFICATION_CATCH_UP: 'false',
    },
    // E2E files share one real database; running them one at a time keeps
    // their "database left unchanged" checks reliable.
    fileParallelism: false,
    // Argon2id hashing is deliberately slow; give API flows room.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
