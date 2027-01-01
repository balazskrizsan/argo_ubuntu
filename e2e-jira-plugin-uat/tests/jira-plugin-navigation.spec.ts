import { test, expect } from './fixtures';
import {
  BACKLOG_PATH,
  FRONTEND_BASE_URL,
  escapeRegExp,
  jiraLogin,
  openEstimateInScrumPoker,
  openSprintActionsMenu,
  SPRINT_NAME,
} from './helpers';

/**
 * First milestone of the jira-plugin UAT suite: from the KAN backlog open the
 * sprint actions menu of `SPRINT_NAME`, invoke the installed Forge app's
 * "Estimate in Scrum Poker" action, and verify that the user lands on the UAT
 * frontend's /poker/create page with the minimal context ids in the query
 * string (cloudId, boardId, sprintId). The two backlog tickets (tesk 1,
 * task2) are pulled through board_services in a later step — out of scope here.
 */
test.describe('jira plugin navigation (UAT)', () => {
  test('sprint action routes to the UAT frontend create page', async ({ page }) => {
    // First run includes a manual email-OTP step (up to 5 min); later runs
    // reuse the persisted session and finish in well under a minute.
    test.setTimeout(600_000);

    await jiraLogin(page);
    await expect(page).toHaveURL(new RegExp(escapeRegExp(BACKLOG_PATH)));
    await expect(page.getByText(SPRINT_NAME, { exact: true })).toBeVisible();

    await openSprintActionsMenu(page);
    const { popup, initialUrl } = await openEstimateInScrumPoker(page);

    // The plugin must OPEN the UAT frontend create page with the Jira
    // context ids (the SPA then redirects unauthenticated visitors to the
    // homepage — frontend behavior, out of scope here).
    console.log(`plugin popup initial URL: ${initialUrl}`);
    const url = new URL(initialUrl);
    expect(url.origin).toBe(FRONTEND_BASE_URL);
    expect(url.pathname).toBe('/poker/create');
    expect(url.searchParams.get('cloudId')).toBeTruthy();
    expect(url.searchParams.get('boardId')).toBe('2');
    expect(url.searchParams.get('sprintId')).toBeTruthy();

    // Green condition: the frontend app itself visibly rendered in the
    // popup. The brand text is an h6 in the app's navbar (no h1 exists on
    // the landing page), so the heading is matched by name without level.
    await expect(
      popup.getByRole('heading', { name: 'Smart Scrum Poker' }).first(),
    ).toBeVisible({ timeout: 30_000 });
  });
});
