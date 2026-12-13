import { test, expect } from './fixtures';

/**
 * The Quick Register card lives on the ids login page (/Account/Login).
 * The login page loads NO jquery-validate scripts, so all validation is
 * server-side: an invalid submit POSTs back and the page re-renders with a
 * `div.alert.alert-danger` summary (`validation-summary-errors`).
 */
test.describe('ids quick-register validation', () => {
  test('empty quick-register form shows "Nick is required" and does not register', async ({
    page,
  }) => {
    await page.goto('/Account/Login');

    await expect(
      page.getByRole('heading', { name: 'Multi-login' })
    ).toBeVisible();

    // Submit the Quick Register form completely empty.
    await page
      .locator('button[name="QuickRegisterInput.Button"][value="quickregister"]')
      .click();

    // The user stays on the login page — the registration must not start
    // any OIDC flow or redirect.
    await expect(page).toHaveURL(/\/Account\/Login/);

    // Server-side validation rejects the empty Nick in the error summary.
    const errorSummary = page.locator('.alert.alert-danger .validation-summary-errors');
    await expect(errorSummary).toBeVisible();
    await expect(errorSummary).toContainText('Nick is required');

    // The nickname was not consumed: the input stays empty, ready to retry.
    await expect(page.locator('#QuickRegisterInput_Nickname')).toHaveValue('');
  });
});
