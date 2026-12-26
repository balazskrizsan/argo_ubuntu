import { request as apiRequest, type Browser } from '@playwright/test';
import { test, expect } from '../fixtures';
import {
  escapeRegExp,
  randomNickname,
} from '../helpers';
import { randomBytes } from 'crypto';

/**
 * Full quick-registration completion e2e:
 *   frontend Login -> ids quick register (nickname + email) -> the ids calls
 *   aws-services which "sends" the completion mail -> the mail is captured by
 *   the aws-services SES outbox (SES_OUTBOX_ENABLED=true; real SES is never
 *   hit) -> the test extracts the completion URL (JWT token) from the outbox
 *   -> sets the password twice on /Account/QuickRegisterFinish -> logs in with
 *   email + password in a FRESH browser context -> lands back on the frontend
 *   -> navbar shows the registered nickname.
 *
 * No self-gating: these tests always run and fail when the outbox is not
 * enabled/reachable — a misconfigured stack must be visible in CI.
 */

// Local dev: aws-services runs from the IDE with in-app TLS on :4070
// (DEV port, see port-map.md). The k8s-local ingress hostnames don't resolve
// outside the cluster. CI kind stack: override with E2E_AWS_SERVICES_BASE_URL
// pointing at the ingress host (https://api--aws-services.<frontend-host>).
const awsServicesBaseUrl =
  process.env.E2E_AWS_SERVICES_BASE_URL ?? 'https://localhost:4070';

// Meets the default ASP.NET Identity password rules (upper, lower, digit,
// non-alphanumeric, length >= 6).
const PASSWORD = 'E2eTest!12345';

test.describe('quick register completion flow (ses outbox)', () => {
  test('aws-services outbox endpoint is reachable', async () => {
    // Own APIRequestContext: ignoreHTTPSErrors because the kind ingress cert
    // (and the local in-app cert) is self-signed.
    const aws = await apiRequest.newContext({ ignoreHTTPSErrors: true });
    try {
      const response = await aws.get(`${awsServicesBaseUrl}/api/v1/outbox/latest`, {
        timeout: 5_000,
      });

      // 200 = a captured mail exists, 404 = empty outbox (errorCode 1).
      // Anything else (401/403/5xx) means the endpoint/security is broken.
      expect([200, 404]).toContain(response.status());
    } finally {
      await aws.dispose();
    }
  });

  test('quick register -> email completion -> password login lands on frontend', async ({
    page,
    browser,
  }) => {
    const nickname = randomNickname();
    const email = `e2e-${randomBytes(6).toString('hex')}@example.com`;

    // --- Step 1: frontend -> ids login page -> quick register -----------
    await page.goto('/');
    const frontendOrigin = new URL(page.url()).origin;

    // The navbar "Login" is a plain clickable div, not a <button>.
    await page.getByText('Login', { exact: true }).click();
    await expect(
      page.getByText('Multi-login', { exact: false }).first()
    ).toBeVisible();

    await page.locator('#QuickRegisterInput_Nickname').fill(nickname);
    await page.locator('#QuickRegisterInput_Email').fill(email);
    await page
      .locator('button[name="QuickRegisterInput.Button"][value="quickregister"]')
      .click();

    // Quick-reg signs the user in and the OIDC flow bounces back to the
    // frontend origin. The ids -> aws-services mail call is synchronous in
    // this POST, so the outbox entry already exists by this point; the poll
    // below is just protection against timing surprises.
    await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(frontendOrigin)}`));

    // --- Step 2: fish the completion URL out of the aws-services outbox --
    const aws = await apiRequest.newContext({ ignoreHTTPSErrors: true });
    let completionUrl: string | undefined;
    try {
      await expect(async () => {
        const response = await aws.get(`${awsServicesBaseUrl}/api/v1/outbox/latest`);
        const text = await response.text();
        // The raw status+body is the only way to tell "no capture" (404)
        // apart from security (401) or a render crash (500) in CI output.
        const diag = `status=${response.status()} body=${text.slice(0, 500)}`;
        console.log(`outbox poll: ${diag}`);
        expect(response.ok(), `outbox not ok: ${diag}`).toBeTruthy();
        const body = JSON.parse(text);

        // The template renders the recipient email; matching it protects
        // against picking up a mail from a parallel test run.
        expect(
          body.data.html,
          `captured mail missing ${email}: ${diag}`
        ).toContain(email);

        // The CTA href carries the JWT-bearing completion URL. The template
        // engine HTML-escapes it for attribute context (&#61; is '=', &amp;
        // is '&'); a real mail client decodes this while parsing, but we read
        // the raw HTML source, so decode the entities ourselves.
        const match = body.data.html.match(/href="([^"]*QuickRegisterFinish[^"]*)"/);
        expect(
          match,
          `completion URL not found in the captured mail: ${diag}`
        ).not.toBeNull();
        completionUrl = match![1]
          .replace(/&#(\d+);/g, (_: string, code: string) =>
            String.fromCharCode(Number(code))
          )
          .replace(/&amp;/g, '&');
      }).toPass({ timeout: 15_000, intervals: [500, 1_000, 2_000] });
    } finally {
      await aws.dispose();
    }

    // --- Step 3: complete registration in a FRESH browser context -------
    // The quick-reg above already signed the user into this context, so the
    // completion + password login run in a clean context: the login with
    // email/password is then a real authentication, not a session replay.
    const freshContext = await newCompletionContext(browser);
    const completionPage = await freshContext.newPage();
    try {
      await completionPage.goto(completionUrl!);

      await expect(
        completionPage.getByRole('heading', { name: 'Complete Registration' })
      ).toBeVisible();
      await completionPage.locator('#Input_Password').fill(PASSWORD);
      await completionPage.locator('#Input_ConfirmPassword').fill(PASSWORD);
      await completionPage
        .locator('button[name="Input.Button"][value="complete"]')
        .click();

      // Successful completion redirects to the login page with the
      // passwordSet banner.
      await expect(
        completionPage.getByText(
          'Your password has been set successfully',
          { exact: false }
        )
      ).toBeVisible();

      // --- Step 4: log in with the registered email + password ----------
      await completionPage.locator('#Input_Email').fill(email);
      await completionPage.locator('#Input_Password').fill(PASSWORD);
      await completionPage
        .locator('button[name="Input.Button"][value="login"]')
        .click();

      // The login page carries the encoded frontendReturnUrl from the
      // completion token, so a successful login redirects straight to the
      // frontend (not through the OIDC authorize chain).
      await expect(completionPage).toHaveURL(
        new RegExp(`^${escapeRegExp(frontendOrigin)}`),
        { timeout: 30_000 }
      );

      // --- Step 5: establish the SPA session, then check the navbar -----
      // The password login created the ids session cookie, but the frontend
      // SPA has no OIDC tokens in this fresh context and does not auto-login
      // on load. Clicking the navbar Login triggers the authorize flow, which
      // completes WITHOUT any credential prompt (the ids cookie is already
      // there) and bounces back with tokens — exactly what a real user does.
      await completionPage.getByText('Login', { exact: true }).click();

      // --- Step 6: the navbar proves we are the registered user ---------
      // Generous timeout: the silent OIDC round trip involves several
      // redirects before the navbar re-renders.
      await expect(
        completionPage.locator('a.nav-link.dropdown-toggle')
      ).toContainText(`Profile (${nickname})`, { timeout: 30_000 });
    } finally {
      await freshContext.close();
    }
  });
});

/**
 * Pages from browser.newContext() don't inherit the Playwright config's
 * baseURL/ignoreHTTPSErrors. The flow only uses absolute URLs, so baseURL is
 * not needed; ignoreHTTPSErrors is required for the self-signed ids cert.
 */
async function newCompletionContext(browser: Browser) {
  return browser.newContext({ ignoreHTTPSErrors: true });
}
