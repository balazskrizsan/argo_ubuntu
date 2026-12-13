import { test, expect } from '../fixtures';
import { randomBytes } from 'crypto';
import {
  quickRegister,
  randomNickname,
  expectLoggedIn,
  openPokerConfigCreatePage,
  openMyPokerConfigs,
  submitPokerConfigForm,
  expectConfigOptionInDropdown,
} from '../helpers';

// Random 32-char strings (16 random bytes as hex -> always unique across CI
// runs, and valid >3-char config names).
const hex = () => randomBytes(16).toString('hex');

test.describe('poker config', () => {
  // One long test on purpose: create, update and delete build on each other,
  // so the FIRST failing step aborts the run (no point deleting a config that
  // was never created).
  test('create, update and delete a config via My poker configs', async ({ page }) => {
    // quickRegister + full CRUD flow needs way more than the default 30s.
    test.slow();
    // Nicknames must fit the ids 20-char limit -> randomNickname();
    // config names have no such limit -> hex().
    const nickname = randomNickname();
    const configName = hex();
    const configNameUpdated = hex();
    await quickRegister(page, nickname);
    await expectLoggedIn(page, nickname);

    // ---- CREATE: navbar Create poker -> "Create custom poker config" link
    await openPokerConfigCreatePage(page);
    await submitPokerConfigForm(page, configName);

    // Validate create: the config shows up under My poker configs.
    await openMyPokerConfigs(page);
    const createdRow = page.locator('table.forums-table tbody tr', {
      hasText: configName,
    });
    await expect(createdRow).toHaveCount(1);

    // ---- UPDATE: Edit button -> /poker/config/edit/:id, rename + save.
    await createdRow.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page).toHaveURL(/\/poker\/config\/edit\/\d+/);
    await expect(
      page.getByRole('heading', { name: 'Edit Poker Configuration' })
    ).toBeVisible();
    // The form is populated from the RECEIVE_POKER_CONFIG_GET socket reply
    // (the component calls detectChanges there) -> poll with toHaveValue.
    await expect(page.locator('#name')).toHaveValue(configName);
    await page.locator('#name').fill(configNameUpdated);
    await page.getByRole('button', { name: 'Save Configuration' }).click();

    // Validate update: new name listed, old name gone.
    await openMyPokerConfigs(page);
    const updatedRow = page.locator('table.forums-table tbody tr', {
      hasText: configNameUpdated,
    });
    await expect(updatedRow).toHaveCount(1);
    await expect(
      page.locator('table.forums-table tbody tr', { hasText: configName })
    ).toHaveCount(0);

    // ---- DELETE: Delete button removes the row once the
    // RECEIVE_POKER_CONFIG_DELETE reply arrives.
    await updatedRow.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(updatedRow).toHaveCount(0);
  });

  test('the default config is listed in the create-poker dropdown', async ({ page }) => {
    const nickname = randomNickname();
    await quickRegister(page, nickname);
    await expectLoggedIn(page, nickname);

    await page.getByRole('link', { name: 'Create poker', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Create a poker' })
    ).toBeVisible();

    // Seeded by the backend migrations (V1000002 references 'Default Config').
    await expectConfigOptionInDropdown(page, 'Default Config');
  });

  test('a freshly created config appears in the create-poker dropdown', async ({ page }) => {
    test.slow();
    const nickname = randomNickname();
    const configName = hex();
    await quickRegister(page, nickname);
    await expectLoggedIn(page, nickname);

    await openPokerConfigCreatePage(page);
    await submitPokerConfigForm(page, configName);

    // Sanity check: the create actually happened.
    await openMyPokerConfigs(page);
    await expect(
      page.locator('table.forums-table tbody tr', { hasText: configName })
    ).toHaveCount(1);

    // Navigate to the create-poker page: the dropdown must offer the new
    // config (SEND_POKER_CONFIG_LIST reply populates it).
    await page.getByRole('link', { name: 'Create poker', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Create a poker' })
    ).toBeVisible();
    await expectConfigOptionInDropdown(page, configName);
  });
});
