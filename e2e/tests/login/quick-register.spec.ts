import { test, expect } from '../fixtures';
import { quickRegister, randomNickname } from '../helpers';

test.describe('frontend login flow', () => {
  test('quick-register, login and logout', async ({ page }) => {
    // Random nickname within the ids 20-char limit, then the full login
    // flow via the shared helper.
    const nickname = randomNickname();
    await quickRegister(page, nickname);

    // Logged in: the navbar profile dropdown shows the registered nickname.
    // The `_ngcontent-ng-c…` attribute is Angular build-generated -> select by
    // class instead.
    await expect(page.locator('a.nav-link.dropdown-toggle')).toContainText(
      `Profile (${nickname})`
    );

    // Hover opens the navbar dropdown (data-hover="dropdown"), then Logout
    // triggers the OIDC logout redirect back to the identity server.
    await page.locator('a.nav-link.dropdown-toggle').hover();
    await page.locator('a.nav-link', { hasText: 'Logout' }).click();

    // await expect(page).toHaveURL(IDS_HOST_PATTERN);
    await expect(
      page.getByRole('heading', { name: 'Logged out' })
    ).toBeVisible();
  });
});
