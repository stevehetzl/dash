// The navigation's pure parts: the pages and their icons, which tab belongs
// to which page, and turning a tab into a path and a route back into a tab.
// No DOM — test/web-nav-format.test.js covers them under node; web/js/nav.js
// passes in what it reads off the page.
import { encodePath } from "./format.js";

export const PAGE_ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  planner: '<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="16" y1="2" x2="16" y2="6"/>',
  email: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M3 7.5 12 13l9-5.5"/>',
  health: '<path d="M20.8 6.6a5 5 0 0 0-7.1 0L12 8.3l-1.7-1.7a5 5 0 1 0-7.1 7.1L12 21l8.8-8.3a5 5 0 0 0 0-6.1z"/>',
  nutrition: '<path d="M6 3v7a2 2 0 0 0 4 0V3"/><line x1="8" y1="12" x2="8" y2="21"/><path d="M17 3c-1.7 1.2-2.5 3.2-2.5 5.6S15.3 12.8 17 13.5V21"/>',
  finances: '<line x1="12" y1="2" x2="12" y2="22"/><path d="M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  library: '<path d="M4 5a2 2 0 0 1 2-2h3v18H6a2 2 0 0 1-2-2z"/><path d="M11 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3z"/><path d="m17.5 5.6 2.2-.6 2.1 15.2-2.2.6z"/>',
  jobs: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
  system: '<line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="17" r="2"/>',
};

export const PAGES = [
  { key: "home", label: "Home" },
  // Review is a tab of Planner, not a page of its own — /review still routes,
  // it just lands on the Planner page now.
  { key: "planner", label: "Planner" },
  // All three Gmail inboxes, one tab each.
  { key: "email", label: "Email" },
  { key: "nutrition", label: "Nutrition" },
  { key: "finances", label: "Finances" },
  { key: "jobs", label: "Jobs" },
  // One browser over the whole of dashbook, rather than the four fixed corners
  // of it — reports, notes, images, dash — it used to be split into. The old
  // routes still land here (see TAB_ALIASES and routeLibraryPath).
  { key: "library", label: "Library" },
  { key: "health", label: "Health" },
  { key: "system", label: "System" },
];

// Routes that have been renamed. Keeps old bookmarks landing somewhere real.
export const TAB_ALIASES = {
  log: "food-logs",
  "food-templates": "food-logs",
  "meal-plans": "food-logs",
  "meal-log": "food-logs",
  // The four tabs the Library replaced. Their file links keep working too —
  // see routeLibraryPath, which maps each old root onto its folder.
  notes: "library",
  dash: "library",
  images: "library",
  reports: "library",
};

export function pageIcon(key, size = 20) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PAGE_ICONS[key] || ""}</svg>`;
}

/**
 * Which page each tab is on, and each page's tabs in order, from the tab
 * buttons' { tab, page } (a tab without a page is a page of its own).
 */
export function buildPageMaps(tabs) {
  const pageOfTab = {};
  const tabsOfPage = {};
  for (const { tab, page: ownPage } of tabs) {
    const page = ownPage || tab;
    pageOfTab[tab] = page;
    (tabsOfPage[page] ||= []).push(tab);
  }
  return { pageOfTab, tabsOfPage };
}

/** The pages that have at least one live tab, in sidebar order. */
export function livePages(tabsOfPage, pages = PAGES) {
  return pages.filter((p) => (tabsOfPage[p.key] || []).length > 0);
}

/**
 * A tab's URL, preserving the deep-link path for the Library's open file.
 * Home is the bare "/" — the app's front door has no route of its own.
 */
export function pathForTab(tab, libraryPath = "") {
  if (tab === "library" && libraryPath) return `/library/${encodePath(libraryPath)}`;
  return tab === "home" ? "/" : `/${tab}`;
}

/**
 * Resolve a route segment to a tab: either a tab's own key (`/groups`, and the
 * `/library/some-id` form whose first segment is `library`) or a page name, which
 * lands on that page's first tab (`/nutrition` → the Food tab). `isLiveTab`
 * says whether a key is a tab that's switched on — hidden tabs don't answer, so
 * a hand-typed /groups falls through to the page's first live tab.
 */
export function resolveTabKey(key, isLiveTab, tabsOfPage) {
  if (!key) return null;
  const k = TAB_ALIASES[key] || key;
  if (isLiveTab(k)) return k;
  return (tabsOfPage[k] || [])[0] || null;
}

/**
 * The path an old hash route ("#notes/a.md") is rewritten to: the same
 * segments as a path when the first one still routes, otherwise "/".
 */
export function legacyHashPath(hash, routes) {
  const segs = hash.replace(/^#/, "").split("/").filter(Boolean);
  let key = segs[0] || "";
  try { key = decodeURIComponent(key); } catch { /* leave it as typed */ }
  return routes(key) ? `/${segs.join("/")}` : "/";
}
