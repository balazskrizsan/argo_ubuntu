// Isolates frontend behavior: does /poker/create?cloudId=... stay or redirect?
const { chromium } = require('@playwright/test');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const target =
    'https://smartscrumpoker.balazskrizsan.com/poker/create?cloudId=5d8fb796-c18c-4e18-98d6-62ff1122a393&boardId=2&sprintId=1';
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  console.log('initial URL:', page.url());
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(1_000);
    console.log(`+${i + 1}s:`, page.url());
  }
  await browser.close();
})();
