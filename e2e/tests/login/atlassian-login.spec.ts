import { request as apiRequest } from '@playwright/test';
import { test, expect } from '../fixtures';
import { atlassianLogin, expectLoggedIn } from '../helpers';

/**
 * "Login with Atlassian" e2e against the mock-oauth-provider (deployed by the
 * ci_uat/ci_prod overlays; the ids Atlassian__* endpoints point at it there).
 * The full chain is real — frontend button, ids challenge, cookie handling,
 * token exchange, claim mapping — only the Atlassian-hosted pages are mocked.
 *
 * No self-gating: these tests always run and fail when the mock is down —
 * a broken deployment must be visible in CI instead of being silently
 * skipped. The health test runs first, so reachability problems fail fast.
 */

// Must match MOCK_USER_NICKNAME in the mock's config.
const MOCK_NICKNAME = 'MockAtlassianUser';

// The mock runs as a plain local process on this address. CI kind stack:
// override with E2E_MOCK_OAUTH_BASE_URL pointing at the ingress host
// (https://mock-oauth-provider.<frontend-host>).
const mockBaseUrl =
  process.env.E2E_MOCK_OAUTH_BASE_URL ?? 'https://localhost.balazskrizsan.com:4120';

test.describe('atlassian login flow (mock oauth provider)', () => {
  test('mock provider health endpoint is reachable', async () => {
    // Own APIRequestContext: ignoreHTTPSErrors because the kind ingress cert
    // (and the local mock cert) is self-signed.
    const mock = await apiRequest.newContext({ ignoreHTTPSErrors: true });
    try {
      const response = await mock.get(`${mockBaseUrl}/health`, { timeout: 5_000 });

      await expect(response).toBeOK();
      expect(await response.json()).toEqual({ status: 'up' });
    } finally {
      await mock.dispose();
    }
  });

  test('login with Atlassian completes the full redirect chain', async ({ page }) => {
    await atlassianLogin(page);

    // Auto-provisioned user: the ids stores the Atlassian display name as the
    // nickname claim (ExternalLogin/Callback), which the navbar renders.
    await expectLoggedIn(page, MOCK_NICKNAME);
  });
});
