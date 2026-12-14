import { defineConfig } from '@trigger.dev/sdk';

// Standalone personal/marketing Trigger.dev project (2nd project under setova-notify account).
export default defineConfig({
  project: process.env.X_GROWTH_TRIGGER_PROJECT_REF ?? 'proj_jbgmudfvaaylaxwmdxcn',
  dirs: ['./src/trigger'],
  maxDuration: 180,
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 2,
      minTimeoutInMs: 2_000,
      maxTimeoutInMs: 10_000,
      factor: 2,
      randomize: true,
    },
  },
});
