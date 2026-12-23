// noDefaults keeps Playwright from overriding the browser's settings for every tab. Since
// playwright-core 1.66 it no longer keeps focus emulation off; the supervisor switches that off
// itself before it targets the clipboard (docs/browser-reliability.md).
export function connectBrowser(engine, endpoint) {
  return engine.connectOverCDP(endpoint, { timeout: 30_000, noDefaults: true });
}
