// Chromium's /json/list stays ordered by last activation while Playwright 1.66 keeps every tab
// "visible" (#740): the order the supervisor falls back to when no page is focused.
// Run from browser-runtime/ with DISPLAY and AGENTHUB_TEST_BROWSER_EXECUTABLE set:
//   node ../tests/ClipboardFocusProof/active-order.mjs
// The browser runtime's client: this directory has no node_modules of its own.
const { chromium } = await import(new URL('../../browser-runtime/node_modules/playwright-core/index.mjs', import.meta.url).href);
import { launchBrowser } from '../../browser-runtime/test/launch-browser.mjs';

const cleanup = [];
try {
  const endpoint = await launchBrowser({ diagnostic: () => {} }, cleanup);
  const browser = await chromium.connectOverCDP(endpoint, { noDefaults: true });
  const context = browser.contexts()[0];
  const pages = { A: context.pages()[0], B: await context.newPage(), C: await context.newPage() };
  for (const [name, page] of Object.entries(pages)) await page.goto(`data:text/html,<title>${name}</title>`);
  const list = async () => (await (await fetch(`${endpoint}/json/list`)).json())
    .filter(target => target.type === 'page').map(target => target.title).join(' ');
  const rows = [];
  for (const name of ['A', 'C', 'B', 'A']) {
    await pages[name].bringToFront();
    const visible = await Promise.all(Object.values(pages).map(page => page.evaluate(() => document.visibilityState)));
    rows.push({ front: name, jsonList: await list(), visibility: visible.join(' ') });
  }
  console.table(rows);
  await browser.close();
} finally {
  for (const step of cleanup.reverse()) await step().catch(() => undefined);
}
