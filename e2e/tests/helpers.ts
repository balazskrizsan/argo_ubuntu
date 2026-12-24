import { expect, type Page } from '@playwright/test';
import { randomBytes } from 'crypto';

export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Random nickname that fits the identity server's 20-character limit
 * (the quick-register form rejects longer values). 10 random bytes as
 * hex = exactly 20 chars, unique across CI runs.
 */
export function randomNickname(): string {
  return randomBytes(10).toString('hex');
}

/**
 * Identity service hostnames per environment (see port-map.md):
 *   local: ids--smartscrumpoker.localhost.balazskrizsan.com
 *   UAT/prod: identity-service.smartscrumpoker....
 */
// const IDS_HOST_PATTERN = /ids--smartscrumpoker\.|identity-service\.smartscrumpoker\./i;

/**
 * Quick-registers a brand-new user on the identity server and completes the
 * OIDC login flow. Call it at the start of any test that needs a logged-in
 * user — returns with `page` back on the frontend, logged in as `username`.
 *
 *   await quickRegister(page, 'my-test-user');
 */
export async function quickRegister(
  page: Page,
  username: string
): Promise<void> {
  await page.goto('/');

  // The frontend origin is needed later to detect the post-login redirect,
  // so capture it before the flow navigates away to the identity server.
  const frontendOrigin = new URL(page.url()).origin;

  // The navbar "Login" is a plain clickable div (authService.login() in
  // app.component.ts), not a <button> -> role selectors won't match it.
  await page.getByText('Login', { exact: true }).click();

  // authService.login() performs an async OIDC redirect (metadata fetch,
  // then window.location to /connect/authorize -> /Account/Login), so the
  // browser may sit on the frontend URL for a moment: poll with toHaveURL
  // instead of waitForURL.
  // await expect(page).toHaveURL(IDS_HOST_PATTERN);

  // The identity server's login page renders the "Multi-login" heading.
  await expect(
    page.getByText('Multi-login', { exact: false }).first()
  ).toBeVisible();

  await page.locator('#QuickRegisterInput_Nickname').fill(username);
  await page
    .locator('button[name="QuickRegisterInput.Button"][value="quickregister"]')
    .click();

  // The OIDC flow runs (ids -> frontend signin callback -> landing page),
  // so the URL bounces back to the frontend origin: poll with toHaveURL.
  // await expect(page).not.toHaveURL(IDS_HOST_PATTERN);
  await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(frontendOrigin)}`));
}

/**
 * Full "Login with Atlassian" flow against the CI-only mock-oauth-provider
 * (frontend -> ids login page -> mock /authorize -> /signin-atlassian ->
 * external callback -> frontend auth-callback). The mock auto-approves the
 * authorization, so no interaction is needed mid-chain. Returns with `page`
 * back on the frontend, logged in as the mock user.
 */
export async function atlassianLogin(page: Page): Promise<void> {
  await page.goto('/');

  const frontendOrigin = new URL(page.url()).origin;

  // Same navbar entry point as quickRegister: plain clickable div.
  await page.getByText('Login', { exact: true }).click();

  await expect(
    page.getByText('Multi-login', { exact: false }).first()
  ).toBeVisible();

  // External provider link rendered by the ids login page
  // (Pages/Account/Login/Index.cshtml -> /ExternalLogin/Challenge).
  await page
    .getByRole('link', { name: 'Login with Atlassian', exact: true })
    .click();

  // The redirect chain (ids challenge -> mock authorize -> signin-atlassian
  // -> external callback -> OIDC authorize -> auth-callback) ends back on the
  // frontend origin: poll with toHaveURL like quickRegister does. Generous
  // timeout: the FIRST Atlassian login auto-provisions the local user in the
  // ids (ExternalLogin/Callback), which is slow on a cold debug build.
  await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(frontendOrigin)}`), {
    timeout: 30_000,
  });
}

/**
 * Waits until the navbar renders the Profile dropdown, which only happens
 * once `isAuthenticated$` is true. AuthGuard-protected navigations are only
 * safe after this point (see create-poker.spec.ts for the details).
 */
export async function expectLoggedIn(page: Page, nickname: string): Promise<void> {
  await expect(
    page.locator('a.nav-link.dropdown-toggle')
  ).toContainText(`Profile (${nickname})`);
}

/**
 * Navbar "Create poker" -> create-poker page -> "Create custom poker config"
 * link -> /poker/config (the config create form).
 */
export async function openPokerConfigCreatePage(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Create poker', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Create a poker' })
  ).toBeVisible();
  await page.getByRole('link', { name: 'Create custom poker config' }).click();
  await expect(page).toHaveURL(/\/poker\/config$/);
  await expect(
    page.getByRole('heading', { name: 'Create Poker Configuration' })
  ).toBeVisible();
}

/**
 * Navbar Profile dropdown -> "My poker configs" -> /poker/my-configs.
 */
export async function openMyPokerConfigs(page: Page): Promise<void> {
  // The template's sticky header slides out of the viewport when the page is
  // scrolled down (the config form is long), and scrolling back via
  // scrollIntoView doesn't bring the fixed header in -> the navbar click
  // retries forever with "element is outside of the viewport". Scrolling the
  // window to the top makes the header slide back in.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('a.nav-link.dropdown-toggle').click();
  await page.getByRole('link', { name: 'My poker configs', exact: true }).click();
  await expect(page).toHaveURL(/\/poker\/my-configs/);
  await expect(
    page.getByRole('heading', { name: 'My poker configs' })
  ).toBeVisible();
}

/**
 * Fills and submits the poker config form on /poker/config with a minimal
 * valid config (1 size, 1 dimension, 1 points mapping). A dimension must be
 * added AFTER the size so its size-value row is generated. The save reply
 * does not navigate anywhere — validate the result on /poker/my-configs.
 */
export async function submitPokerConfigForm(page: Page, configName: string): Promise<void> {
  await page.locator('#name').fill(configName);
  await page.getByRole('button', { name: 'Add Size', exact: true }).click();
  await page.getByPlaceholder('Size name (e.g., S, M, L)').fill('S');
  await page.getByRole('button', { name: 'Add Dimension', exact: true }).click();
  await page
    .getByPlaceholder('Dimension name (e.g., uncertainty, complexity)')
    .fill('complexity');
  await page.getByRole('button', { name: 'Add Points Mapping', exact: true }).click();
  await page.getByPlaceholder('Min', { exact: true }).fill('1');
  await page.getByPlaceholder('Max', { exact: true }).fill('100');
  await page.getByPlaceholder('Points', { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Save Configuration' }).click();
}

/**
 * Asserts that the story-point-config dropdown on the create-poker page
 * contains `configName`.
 *
 * CreateActionComponent sets `storyPointConfigs` from the socket reply
 * WITHOUT calling ChangeDetectorRef.detectChanges() (unlike the config
 * pages), and the RxStompService callbacks don't trigger Angular change
 * detection — so the options only render after the next DOM event. Typing a
 * junk char into #name on every poll iteration forces a CD cycle.
 */
export async function expectConfigOptionInDropdown(
  page: Page,
  configName: string
): Promise<void> {
  const option = page
    .locator('#storyPointConfigId')
    .locator('option', { hasText: configName });
  await expect(async () => {
    await page.locator('#name').pressSequentially('x');
    await expect(option).toHaveCount(1, { timeout: 1_000 });
  }).toPass();
}

/**
 * Picks the first real story-point config in the create form's dropdown.
 * The select renders a disabled "Select a config" placeholder at index 0,
 * and the actual configs arrive async over STOMP.
 *
 * The socket callback assigning storyPointConfigs runs outside Angular's
 * change detection, so the options never render while the page is idle —
 * ANY DOM event (typing, clicking) is needed to trigger CD. Each poll
 * iteration types a junk char into #name to force a render; callers fill
 * #name AFTER this helper, so the junk is overwritten.
 */
export async function selectFirstStoryPointConfig(page: Page): Promise<void> {
  const configSelect = page.getByRole('combobox', {
    name: 'Story point config',
  });
  await expect(async () => {
    await page.locator('#name').pressSequentially('x');
    await expect(
      configSelect.locator('option:not([disabled])').first()
    ).toBeAttached({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });

  await configSelect.selectOption({ index: 1 });
}
