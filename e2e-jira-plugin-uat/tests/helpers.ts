import { mkdir, readFile, rm } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';

/**
 * Manual-login test account on the UAT Jira site. Dev/test-only credentials
 * baked in deliberately (user request, 2027-01-01) until SOPS takes over;
 * every value is overridable via env vars for CI.
 */
export const JIRA_EMAIL =
  process.env.E2E_JIRA_EMAIL ?? 'jiratestssp+uat@gmail.com';
export const JIRA_PASSWORD =
  process.env.E2E_JIRA_PASSWORD ?? 'qweQWE%123123';

export const BACKLOG_PATH = '/jira/software/projects/KAN/boards/2/backlog';

/** Sprint section on the KAN backlog whose actions menu hosts the plugin. */
export const SPRINT_NAME = process.env.E2E_JIRA_SPRINT_NAME ?? 'KAN Sprint 1';

/** UAT frontend origin the plugin's router.open targets (staging forge env). */
export const FRONTEND_BASE_URL =
  process.env.E2E_FRONTEND_BASE_URL ?? 'https://smartscrumpoker.balazskrizsan.com';

export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Persisted Atlassian session (gitignored). Atlassian enforces email-OTP
 * verification on new browser profiles (org security policy), which cannot
 * be automated — the bootstrap run completes the OTP manually once and the
 * session is reused afterwards. playwright.config.ts picks this up when the
 * file exists.
 */
export const STORAGE_STATE_PATH = '.auth/jira-storage-state.json';

/**
 * Bridge file for the email-OTP step (only when Atlassian decides to send
 * one for the given transaction): tools/fetch-otp.js reads the code from
 * Gmail via the Gmail API and writes it here; jiraLogin submits it.
 */
export const OTP_FILE_PATH = '.auth/otp.txt';

/**
 * Logs in to Jira Cloud with the manual test account and lands on the KAN
 * backlog.
 *
 * Fast path: a persisted storageState session (see STORAGE_STATE_PATH) lands
 * straight on the backlog, no login needed.
 *
 * Bootstrap path: email + password are filled automatically, then the
 * first-login interstitials (security-screen, join/user-access, onboarding)
 * are clicked through automatically.
 *
 * Atlassian sometimes lands on start.atlassian.com instead of the site home
 * after login, so we don't assert the intermediate URL — we navigate to the
 * backlog and validate there.
 */
export async function jiraLogin(page: Page): Promise<void> {
  await page.goto(BACKLOG_PATH);

  const usernameInput = page.locator('#username');
  const onLoginPage = await usernameInput
    .waitFor({ state: 'visible', timeout: 15_000 })
    .then(() => true)
    .catch(() => false);

  if (onLoginPage) {
    await usernameInput.fill(JIRA_EMAIL);
    await page.locator('#login-submit').click();

    await expect(page.locator('#password')).toBeVisible();
    await page.locator('#password').fill(JIRA_PASSWORD);
    await page.locator('#login-submit').click();

    await mkdir('.auth', { recursive: true });

    // Post-password state machine: handle whichever interstitial Atlassian
    // throws for this transaction — email-OTP challenge, security-screen,
    // join/user-access — until the page leaves id.atlassian.com entirely.
    const otpHeading = page.getByRole('heading', {
      name: "We've emailed you a code",
    });
    const deadline = Date.now() + 290_000;
    let otpAnnounced = false;
    while (Date.now() < deadline) {
      const url = page.url();
      if (!url.includes('id.atlassian.com')) {
        break; // login transaction finished
      }

      // (c) first-login "Security review" screen — decline 2FA/passkey setup,
      // it is optional for this account.
      if (url.includes('/login/security-screen')) {
        console.log('login: skipping security-screen (no 2FA, no passkey)');
        await page
          .getByRole('button', {
            name: 'Continue without two-step verification',
          })
          .click()
          .catch(() => {});
        await page.waitForTimeout(1_500);
        continue;
      }

      // (b) join/user-access interstitial — inspect the page, then click its
      // primary action. Full content dump: the button list was empty on the
      // first pass, so we need to see what the page actually offers.
      if (url.includes('/join/user-access')) {
        const buttons = await page
          .getByRole('button')
          .allInnerTexts()
          .catch(() => [] as string[]);
        const links = await page
          .getByRole('link')
          .allInnerTexts()
          .catch(() => [] as string[]);
        const bodyText = await page
          .locator('body')
          .innerText({ timeout: 5_000 })
          .catch(() => '(no body)');
        const joinButton = page
          .getByRole('button', { name: /join|continue|get started/i })
          .first();
        if (await joinButton.isVisible().catch(() => false)) {
          await joinButton.click().catch(() => {});
          await page.waitForTimeout(3_000);
          console.log(`after join click: ${page.url().split('?')[0]}`);
        }
        await page.waitForTimeout(1_500);
        continue;
      }

      // (a) email-OTP challenge — the Gmail fetcher bridges the code
      // through OTP_FILE_PATH; poll it and submit.
      if (await otpHeading.isVisible().catch(() => false)) {
        if (!otpAnnounced) {
          console.log(
            `EMAIL OTP REQUIRED — run tools/fetch-otp.js; it writes the code into ${OTP_FILE_PATH}.`,
          );
          otpAnnounced = true;
        }
        let code: string | undefined;
        try {
          code = (await readFile(OTP_FILE_PATH, 'utf8')).trim();
          // Consume immediately — an invalid code must not loop forever.
          await rm(OTP_FILE_PATH, { force: true });
        } catch {
          code = undefined;
        }
        if (code && /^\w{4,10}$/.test(code)) {
          try {
            for (let i = 0; i < code.length; i++) {
              await page
                .getByRole('textbox', {
                  name: `Please enter OTP character ${i + 1}`,
                })
                .fill(code[i], { timeout: 3_000 });
            }
            await page.getByRole('button', { name: 'Verify' }).click();
          } catch {
            // OTP inputs not on screen (yet) — retry on the next iteration.
          }
        }
        await page.waitForTimeout(1_500);
        continue;
      }

      await page.waitForTimeout(1_000);
    }

    await expect(page).not.toHaveURL(/id\.atlassian\.com/, { timeout: 60_000 });

    // The post-login redirect chain (join → site session handoff → site)
    // keeps hopping AFTER the URL first leaves id.atlassian.com. Navigating
    // away mid-chain aborts the cookie handoff — this is the root cause of
    // the permissionViolation bounces and the inline login modal. Wait until
    // the URL has been stable (off id.atlassian.com) for 5s before touching
    // the page.
    const settleDeadline = Date.now() + 60_000;
    let lastUrl = '';
    let stableSince = Date.now();
    while (Date.now() < settleDeadline) {
      const u = page.url();
      if (u !== lastUrl) {
        lastUrl = u;
        stableSince = Date.now();
      }
      if (Date.now() - stableSince > 5_000 && !u.includes('id.atlassian.com')) {
        break;
      }
      await page.waitForTimeout(500);
    }
  }

  // First-ever login lands on Jira's onboarding wizard ("What kind of work
  // do you do?") which blocks all navigation until completed. Click through
  // its steps once; afterwards the account never appears again.
  await completeJiraOnboarding(page);

  // Normalize the landing spot by navigating to the backlog explicitly.
  // The id.atlassian.com → site session handoff is asynchronous: navigating
  // too early makes Jira bounce to its own login (permissionViolation) or
  // show an inline login modal over a half-rendered board. Poll until the
  // backlog is genuinely logged in and rendered.
  await page.goto(BACKLOG_PATH);

  const loginModal = page.getByRole('heading', { name: 'Log in to continue' });
  const sprintText = page.getByText(SPRINT_NAME, { exact: true });
  const cookieButton = page.getByRole('button', { name: 'Only necessary' });
  const backlogDeadline = Date.now() + 90_000;
  while (Date.now() < backlogDeadline) {
    // The cookie-consent dialog re-appears after each navigation and blocks
    // the board's client-side rendering until resolved.
    if (await cookieButton.isVisible().catch(() => false)) {
      await cookieButton.click().catch(() => {});
      await page.waitForTimeout(1_000);
      continue;
    }
    if (await sprintText.isVisible().catch(() => false)) {
      // Persist the session only after the backlog is confirmed rendered —
      // a half-finished bootstrap must never poison later runs.
      await page.context().storageState({ path: STORAGE_STATE_PATH });
      return;
    }
    if (await loginModal.isVisible().catch(() => false)) {
      // The id.atlassian.com → site session handoff broke mid-chain: the
      // board renders under an inline login modal. Complete the auth in the
      // modal — reloads alone never heal it. The modal may render inside a
      // cross-origin iframe, so controls are searched across all frames.
      console.log('backlog: inline login modal — authenticating in-page');
      for (const frame of page.frames()) {
        // Password step: the email is already bound to the modal, only the
        // visible password input needs filling. Iterate matches — hidden
        // template inputs also match input[type=password], and fill() on a
        // hidden element silently fails.
        const passwordInputs = frame.locator('input[type="password"]');
        const count = await passwordInputs.count().catch(() => 0);
        for (let i = 0; i < count; i++) {
          const input = passwordInputs.nth(i);
          if (!(await input.isVisible().catch(() => false))) {
            continue;
          }
          await input.fill(JIRA_PASSWORD).catch(() => {});
          const loginButton = frame
            .getByRole('button', { name: /^log ?in$/i })
            .or(frame.locator('#login-submit'))
            .first();
          await loginButton.click({ timeout: 3_000 }).catch(() => {});
          await input.press('Enter').catch(() => {});
          console.log('backlog: modal password submitted');
          break;
        }
        if (
          (await frame
            .locator('input[type="password"]')
            .count()
            .catch(() => 0)) > 0
        ) {
          break; // password step was handled (or attempted) in this frame
        }
        // Email step: only runs when no password input exists yet.
        const emailInput = frame
          .getByPlaceholder('Enter your email')
          .or(frame.locator('#username'))
          .first();
        if ((await emailInput.count().catch(() => 0)) > 0) {
          await emailInput.fill(JIRA_EMAIL).catch(() => {});
          await frame
            .getByRole('button', { name: 'Continue' })
            .first()
            .click()
            .catch(() => {});
          console.log('backlog: modal email submitted');
          break;
        }
      }
      await page.waitForTimeout(5_000);
      continue;
    }
    await page.waitForTimeout(2_000);
  }

  // Diagnostics: dump what the main content actually shows before failing.
  const mainText = await page
    .locator('main')
    .innerText({ timeout: 5_000 })
    .catch(() => '(no main content)');
  console.log(`backlog main content:\n${mainText.slice(0, 2_000)}`);
  await expect(sprintText).toBeVisible({ timeout: 5_000 });
}

/**
 * Opens the sprint section's "..." (actions) menu. The sprint header row is
 * located by walking up from the sprint name to the closest ancestor that
 * contains a menu button (aria-haspopup), then clicking that button.
 */
export async function openSprintActionsMenu(page: Page): Promise<void> {
  // Jira renders the sprint section's actions trigger with a clean
  // accessible name: "<sprint name> actions".
  await page
    .getByRole('button', { name: `${SPRINT_NAME} actions` })
    .click();

  // The dropdown renders in a portal at the body root; wait for any menuitem.
  await expect(page.getByRole('menuitem').first()).toBeVisible();
}

/**
 * Clicks the plugin's sprint action ("Estimate in Scrum Poker") in the open
 * sprint menu, clicks through the Atlassian external-link consent dialog if
 * it appears, and returns the popup Page that router.open targeted.
 *
 * router.open uses target=_blank -> the new tab arrives as a 'page' event on
 * the browser context. The consent dialog renders inside a cross-origin
 * iframe, so the accept button is searched across all frames.
 */
export async function openEstimateInScrumPoker(page: Page): Promise<Page> {
  const popupPromise = page.context().waitForEvent('page', { timeout: 90_000 });

  await page.getByText('Estimate in Scrum Poker', { exact: true }).click();

  // Clicking the menu item opens the plugin modal ("Open Scrum Poker" +
  // copyable link) and Atlassian's external-page consent dialog. The consent
  // blocks router.open until accepted; it renders asynchronously, so both
  // dialogs are driven in a poll loop until the popup actually arrives.
  const consentPattern = /^(continue|allow|proceed)/i;
  const openPattern = /^open/i;
  const deadline = Date.now() + 60_000;
  let popup: Page | undefined;
  while (Date.now() < deadline && !popup) {
    for (const frame of page.frames()) {
      const consentButton = frame
        .getByRole('button', { name: consentPattern })
        .first();
      if ((await consentButton.count().catch(() => 0)) > 0) {
        await consentButton.click({ timeout: 5_000 }).catch(() => {});
        console.log('plugin flow: consent dialog accepted (Continue)');
        break;
      }
      const openButton = frame
        .getByRole('button', { name: openPattern })
        .first();
      if ((await openButton.count().catch(() => 0)) > 0) {
        await openButton.click({ timeout: 5_000 }).catch(() => {});
        console.log('plugin flow: modal "Open Scrum Poker" clicked');
        break;
      }
    }
    popup = await Promise.race([
      popupPromise.then((p) => p),
      page.waitForTimeout(1_000).then(() => undefined),
    ]);
  }
  if (!popup) {
    popup = await popupPromise; // surfaces the original timeout as the error
  }
  // Capture the URL the plugin actually opened. The frontend SPA redirects
  // unauthenticated visitors from /poker/create to the homepage within ~1s
  // of bootstrap (verified by tools/probe-create-url.js), so the settled URL
  // cannot be used to verify the plugin's routing — only the initial one.
  await popup.waitForLoadState('domcontentloaded');
  return { popup, initialUrl: popup.url() };
}

/**
 * Clicks through Jira's first-login onboarding wizard if it is on screen.
 * The wizard only ever appears once per account; on later logins this is a
 * no-op. Each step is answered with the most generic choice available.
 */
async function completeJiraOnboarding(page: Page): Promise<void> {
  const workKindHeading = page.getByRole('heading', {
    name: 'What kind of work do you do?',
  });

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await workKindHeading.isVisible().catch(() => false)) {
      console.log('onboarding: answering "Software development"');
      await page
        .getByRole('button', { name: /software development/i })
        .click()
        .catch(() => {});
      await page.waitForTimeout(2_000);
      continue;
    }

    // Follow-up wizard steps (team size, role, templates…) — advance with
    // whatever primary continue/skip control is visible.
    const advance = page
      .getByRole('button', {
        name: /^(next|continue|skip|done|get started|start)$/i,
      })
      .first();
    const onboardingInProgress = await page
      .getByText(/personalize your Jira|set up your (first )?project|tell us/i)
      .first()
      .isVisible()
      .catch(() => false);
    if (onboardingInProgress && (await advance.isVisible().catch(() => false))) {
      console.log('onboarding: advancing a wizard step');
      await advance.click().catch(() => {});
      await page.waitForTimeout(2_000);
      continue;
    }

    break; // no wizard on screen
  }
}
