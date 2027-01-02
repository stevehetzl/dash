import { test } from "node:test";
import assert from "node:assert/strict";
import { BrowserManager } from "../src/tools/browser/browser-manager.js";

// A fake page that records how it was clicked; no browser is launched.
function managerWithFakePage({ selectorFound = true } = {}) {
  const clicks = [];
  const manager = new BrowserManager();
  manager.browser = { connected: true };
  manager.page = {
    waitForSelector: async () => {
      if (!selectorFound) throw new Error("no such selector");
    },
    click: async (_selector, options) => clicks.push(options),
    evaluateHandle: async () => ({
      asElement: () => ({ click: async (options) => clicks.push(options) }),
    }),
    type: async () => {},
    waitForNetworkIdle: async () => {},
    screenshot: async () => "",
    url: () => "about:blank",
  };
  return { manager, clicks };
}

// Puppeteer 26 throws on a covered element unless checkCoverage is false.
test("clicks go through even when another element covers the target", async () => {
  const bySelector = managerWithFakePage();
  await bySelector.manager.click("#go");
  assert.deepEqual(bySelector.clicks, [{ checkCoverage: false }]);

  const byText = managerWithFakePage({ selectorFound: false });
  await byText.manager.click("go");
  assert.deepEqual(byText.clicks, [{ checkCoverage: false }]);

  const typing = managerWithFakePage();
  await typing.manager.type("#name", "x");
  assert.deepEqual(typing.clicks, [{ count: 3, checkCoverage: false }]);
});
