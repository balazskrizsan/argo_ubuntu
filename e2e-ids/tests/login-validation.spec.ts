import { test, expect } from './fixtures';

/**
 * The Local Account card on /Account/Login: submitting it empty must be
 * rejected by server-side validation. Note the message format here differs
 * from /Account/Register — "Email is required" vs "The Email field is
 * required." (different InputModels / validation attributes).
 */
test.describe('ids local login validation', () => {
  test('empty local account form shows "Email is required" and "Password is required"', async ({
    page,
  }) => {
    await page.goto('/Account/Login');

    await expect(
      page.getByRole('heading', { name: 'Multi-login' })
    ).toBeVisible();

    // Submit the Local Account form completely empty.
    await page
      .locator('button[name="Input.Button"][value="login"]')
      .click();

    // No login attempt succeeds: the user stays on the login page.
    await expect(page).toHaveURL(/\/Account\/Login/);

    const errorSummary = page.locator('.alert.alert-danger .validation-summary-errors');
    await expect(errorSummary).toBeVisible();

    await expect(errorSummary.locator('li')).toHaveText([
      'Email is required',
      'Password is required',
    ]);
  });
});
