import { defineConfig, devices } from '@playwright/test';

/**
 * Runs against the identity server directly — no frontend, no OIDC round
 * trip. Locally the ids dev server listens on
 * https://localhost.balazskrizsan.com:4040 (IDS DEV port, see port-map.md);
 * E2E_IDS_BASE_URL overrides it.
 *
 * TLS is a self-signed/dev cert -> ignoreHTTPSErrors.
 */
export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL:
      process.env.E2E_IDS_BASE_URL ??
        'https://ids--smartscrumpoker.localhost.balazskrizsan.com',
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
    launchOptions: {
      // Open DevTools in every tab locally. Chromium-only; it forces headed
      // mode, so it must stay off in CI where browsers run headless.
      devtools: !process.env.CI,
    },
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});
