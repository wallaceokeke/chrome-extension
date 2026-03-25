/**
 * Browser E2E: real Chrome + unpacked extension (no mock fetch).
 * Verifies popup loads and critical DOM from popup.html is present.
 *
 * Requires: npm install playwright && npx playwright install chromium
 * Run: npm run test:e2e:browser
 *
 * Set SKIP_E2E=1 to skip (CI without Chrome).
 */
'use strict';

const path = require('path');
const assert = require('node:assert');

const extDir = path.resolve(__dirname, '..', '..');

async function main() {
  if (process.env.SKIP_E2E === '1') {
    console.log('SKIP_E2E=1 — skipping browser E2E');
    process.exit(0);
  }

  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    console.error('Install Playwright: npm install playwright && npx playwright install chromium');
    process.exit(1);
  }

  const userDataDir = path.join(__dirname, '.pw-profile-full');
  const headless = process.env.CI === 'true' || process.env.HEADLESS_E2E === '1';

  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chrome',
    headless,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`]
  });

  let extensionId = '';
  try {
    await context.waitForEvent('serviceworker', { timeout: 20000 }).catch(() => null);
    const workers = context.serviceWorkers();
    for (const w of workers) {
      const u = w.url();
      if (u.includes('chrome-extension://')) {
        extensionId = u.split('/')[2];
        break;
      }
    }
    if (!extensionId) {
      throw new Error('Could not resolve Chrome extension id from service worker');
    }

    const popupUrl = `chrome-extension://${extensionId}/popup.html`;
    const page = await context.newPage();
    await page.goto(popupUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });

    const title = await page.title();
    assert.strictEqual(title, 'Profie', `Expected title "Profie", got "${title}"`);

    await page.waitForSelector('#authContainer', { timeout: 15000 });
    await page.waitForSelector('#appContainer', { timeout: 5000 });

    const visible = await page.evaluate(() => {
      const auth = document.getElementById('authContainer');
      const app = document.getElementById('appContainer');
      const authOn = auth && !auth.classList.contains('hidden');
      const appOn = app && !app.classList.contains('hidden');
      return { authOn, appOn };
    });
    assert.ok(
      visible.authOn || visible.appOn,
      'Expected either auth screen or main app to be visible (one of #authContainer / #appContainer without .hidden)'
    );

    const tradeTabExists = await page.locator('#tradeTab').count();
    assert.ok(tradeTabExists >= 1, 'Trade tab panel #tradeTab should exist in DOM');

    const tradeTabBtn = page.locator('.tab-btn[data-tab="trade"]');
    await tradeTabBtn.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    const marketType = await page.locator('#marketType').getAttribute('value');
    assert.ok(marketType && marketType.length > 0, '#marketType should have a default value');

    const symbolVal = await page.locator('#symbol').inputValue();
    assert.ok(symbolVal.length > 0, '#symbol should have a default');

    console.log('E2E browser OK: Profie popup loaded; auth/app visible:', visible, 'marketType=', marketType, 'symbol=', symbolVal);
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error('E2E browser failed:', err);
  process.exit(1);
});
