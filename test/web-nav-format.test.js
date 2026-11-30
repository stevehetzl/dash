import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PAGES, pageIcon, buildPageMaps, livePages, pathForTab, resolveTabKey, legacyHashPath,
} from "../web/js/nav-format.js";

const tabs = [
  { tab: "home" },
  { tab: "planner", page: "planner" },
  { tab: "review", page: "planner" },
  { tab: "nutrition", page: "nutrition" },
  { tab: "food-logs", page: "nutrition" },
  { tab: "library" },
];

test("buildPageMaps groups tabs by page in order; a tab without one is its own page", () => {
  const { pageOfTab, tabsOfPage } = buildPageMaps(tabs);
  assert.equal(pageOfTab.review, "planner");
  assert.equal(pageOfTab.home, "home");
  assert.deepEqual(tabsOfPage.planner, ["planner", "review"]);
  assert.deepEqual(tabsOfPage.nutrition, ["nutrition", "food-logs"]);
});

test("livePages keeps sidebar order and drops pages with no tabs", () => {
  const { tabsOfPage } = buildPageMaps(tabs);
  assert.deepEqual(livePages(tabsOfPage).map((p) => p.key), ["home", "planner", "nutrition", "library"]);
  assert.equal(PAGES[0].key, "home");
});

test("pageIcon draws the page's icon at the size asked", () => {
  assert.match(pageIcon("home"), /width="20" height="20"/);
  assert.match(pageIcon("home", 24), /width="24"/);
  assert.match(pageIcon("home"), /<path d="M3 10\.5/);
  assert.match(pageIcon("nope"), /aria-hidden="true"><\/svg>/);
});

test("pathForTab: home is /, the library keeps its open file", () => {
  assert.equal(pathForTab("home"), "/");
  assert.equal(pathForTab("food-logs"), "/food-logs");
  assert.equal(pathForTab("library"), "/library");
  assert.equal(pathForTab("library", "notes/a b.md"), "/library/notes/a%20b.md");
  assert.equal(pathForTab("planner", "notes/a.md"), "/planner");
});

test("resolveTabKey: a live tab, an alias, or a page's first tab", () => {
  const { tabsOfPage } = buildPageMaps(tabs);
  const live = new Set(tabs.map((t) => t.tab));
  const isLive = (k) => live.has(k);
  assert.equal(resolveTabKey("review", isLive, tabsOfPage), "review");
  assert.equal(resolveTabKey("meal-log", isLive, tabsOfPage), "food-logs");
  assert.equal(resolveTabKey("notes", isLive, tabsOfPage), "library");
  assert.equal(resolveTabKey("nowhere", isLive, tabsOfPage), null);
  assert.equal(resolveTabKey("", isLive, tabsOfPage), null);
});

test("resolveTabKey: a hidden tab falls through to its page's first live tab", () => {
  const { tabsOfPage } = buildPageMaps([{ tab: "nutrition" }]);
  tabsOfPage.groups = ["nutrition"];
  assert.equal(resolveTabKey("groups", () => false, tabsOfPage), "nutrition");
});

test("legacyHashPath turns a routable hash into a path, anything else into /", () => {
  const routes = (k) => k === "notes" || k === "a b";
  assert.equal(legacyHashPath("#notes/x.md", routes), "/notes/x.md");
  assert.equal(legacyHashPath("#a%20b", routes), "/a%20b");
  assert.equal(legacyHashPath("#bogus", routes), "/");
  assert.equal(legacyHashPath("#%E0%A4%A", routes), "/");
});
