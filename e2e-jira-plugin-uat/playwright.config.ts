import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * Persisted Atlassian session (see tests/helpers.ts jiraLogin). When the
 * file exists, every run starts already logged in — no repeated fresh-login
 * transactions that trip Atlassian's abuse-prevention interstitials.
 */
const STORAGE_STATE_PATH = '.auth/jira-storage-state.json';
const storageState = existsSync(STORAGE_STATE_PATH)
  ? STORAGE_STATE_PATH
  : undefined;

/**
 * Runs against the real Jira Cloud UAT site — no local dev server, no kind
 * cluster. baseURL is the Jira site origin; E2E_JIRA_SITE_BASE_URL overrides
 * it. The UAT frontend origin the plugin routes to lives in tests/helpers.ts
 * (E2E_FRONTEND_BASE_URL).
 *
 * Jira Cloud serves real certs; ignoreHTTPSErrors is only kept because the
 * UAT frontend/ids chain uses the LE Gen-Y hierarchy (see port-map.md).
 *
 * Long timeouts: the Atlassian login transaction and the backlog page are
 * slow, fully client-rendered apps.
 */
export default defineConfig({
  testDir: './tests',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL:
      process.env.E2E_JIRA_SITE_BASE_URL ??
        'https://jiratest-ssp-uat-manuallogin.atlassian.net',
    storageState,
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
