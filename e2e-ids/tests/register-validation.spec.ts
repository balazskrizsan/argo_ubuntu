import { test, expect } from './fixtures';

/**
 * /Account/Register is the full registration page (unlike the Quick
 * Register card on the login page). No jquery-validate scripts are loaded,
 * so an invalid submit POSTs back and the server re-renders the page with
 * the `validation-summary-errors` list inside `div.alert.alert-danger`.
 */
test.describe('ids register validation', () => {
  test('empty register form shows all three required-field errors', async ({
    page,
  }) => {
    await page.goto('/Account/Register');

    await expect(
      page.getByRole('heading', { name: 'Register' })
    ).toBeVisible();

    // Submit the Create Account form completely empty.
    await page
      .locator('button[name="Input.Button"][value="register"]')
      .click();

    // No registration happens: the user stays on the register page.
    await expect(page).toHaveURL(/\/Account\/Register/);

    const errorSummary = page.locator('.alert.alert-danger .validation-summary-errors');
    await expect(errorSummary).toBeVisible();

    // Every required field produces its own <li> in the summary.
    await expect(errorSummary.locator('li')).toHaveText([
      'The Nickname field is required.',
      'The Email field is required.',
      'The Password field is required.',
    ]);
  });
});
