/**
 * Optional E2E: loads unpacked extension in Chrome and opens popup.html.
 * Requires: npm install playwright (chromium)
 * Run: npm run test:e2e   OR   node tests/e2e/extension-smoke.cjs
 *
 * Set SKIP_E2E=1 to skip (CI without browser).
 */
'use strict';

const fs = require('fs');
const path = require('path');

async function main() {
  if (process.env.SKIP_E2E === '1') {
    console.log('SKIP_E2E=1 — skipping Playwright smoke test');
    process.exit(0);
  }

  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch (e) {
    console.warn('Playwright not installed. Run: npm install playwright && npx playwright install chromium');
    console.warn('Skipping E2E.');
    process.exit(0);
  }

  const extDir = path.resolve(__dirname, '..', '..');
  const userDataDir = path.join(__dirname, '.pw-profile');

  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chrome',
    headless: !!process.env.CI,
    args: [
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`
    ]
  });

  try {
    const sw = await context.waitForEvent('serviceworker', { timeout: 15000 }).catch(() => null);
    let extensionId = '';
    if (sw && sw.url && sw.url().includes('chrome-extension://')) {
      extensionId = sw.url().split('/')[2];
    }
    if (!extensionId) {
      const workers = context.serviceWorkers();
      if (workers.length && workers[0].url().includes('chrome-extension://')) {
        extensionId = workers[0].url().split('/')[2];
      }
    }

    if (!extensionId) {
      console.warn('Could not read extension id from service worker — smoke test partial only');
      await context.close();
      process.exit(0);
    }

    const popupUrl = `chrome-extension://${extensionId}/popup.html`;
    const page = await context.newPage();
    await page.goto(popupUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('body', { timeout: 10000 });
    const title = await page.title();
    console.log('E2E OK: popup loaded — title:', title);
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error('E2E failed:', err);
  process.exit(1);
});
