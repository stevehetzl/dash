// Pages and tabs: the sidebar (primary nav), the home grid, the secondary tab
// bar within a page, setTab — which swaps panels and lazy-loads each tab — and
// routing between tabs and URL paths. web/app.js calls initRoute at start-up.
import { escapeHtml } from "./format.js";
import { todayLocalISO } from "./time.js";
import { currentTab, setCurrentTab } from "./current-tab.js";
import { routeSegments } from "./route.js";
import {
  PAGES, pageIcon, buildPageMaps, livePages, pathForTab, resolveTabKey, legacyHashPath,
} from "./nav-format.js";
import { refreshTabsScroll } from "./tabs-scroll.js";
import { chatFeed, messagesFeed } from "./chat.js";
import { systemLoaded, loadSystemConfig } from "./system-config.js";
import { loadCalendar } from "./calendar.js";
import { loadFinances } from "./finances.js";
import { loadApiUsage } from "./api-usage.js";
import { fitTableToViewport } from "./nutrient-table.js";
import { groupsLoaded, loadGroups } from "./food-groups.js";
import { SAVED_GROUPS_ENABLED, loadLogs, logsLoaded } from "./meal-log.js";
import { loadTimeline, timelineLoadedDate } from "./planner.js";
import { loadReview, reviewDate } from "./planner-review.js";
import { loadEmailTab } from "./email.js";
import { startRemindersPolling, stopRemindersPolling } from "./reminders.js";
import { currentLibraryPath, loadLibraryItems, updateMdFooterVisible } from "./library.js";
import { loadHealth } from "./health.js";
import { loadNutrition } from "./nutrition.js";

// ── Tabs ───────────────────────────────────────────────
// Saved groups are switched off for now (see SAVED_GROUPS_ENABLED in meal-log.js).
if (!SAVED_GROUPS_ENABLED) document.querySelector('.tab[data-tab="groups"]')?.setAttribute("hidden", "");
// `hidden` on a tab button means switched off, not merely not drawn — a tab left
// out here is out of the page maps, the sidebar, the home grid and path routing.
// A tab that simply has no place in the bar (Home, the only tab on its page)
// must not carry it.
export const tabBtns = document.querySelectorAll(".tab:not([hidden])");
export const tabPanels = {
  telegram: document.getElementById("tab-telegram"),
  jobs: document.getElementById("tab-jobs"),
  system: document.getElementById("tab-system"),
  reminders: document.getElementById("tab-reminders"),
  "email-personal": document.getElementById("tab-email-personal"),
  "email-professional": document.getElementById("tab-email-professional"),
  "email-dashbot": document.getElementById("tab-email-dashbot"),
  calendar: document.getElementById("tab-calendar"),
  finances: document.getElementById("tab-finances"),
  planner: document.getElementById("tab-timeline"),
  review: document.getElementById("tab-review"),
  library: document.getElementById("tab-library"),
  health: document.getElementById("tab-health"),
  nutrition: document.getElementById("tab-nutrition"),
  groups: document.getElementById("tab-groups"),
  "food-logs": document.getElementById("tab-food-logs"),
  "api-usage": document.getElementById("tab-api-usage"),
  chat: document.getElementById("tab-chat"),
  home: document.getElementById("tab-home"),
};

// ── Pages (primary nav) ────────────────────────────────
// The sidebar is the primary nav; tabs are secondary nav *within* a page.
// A page's sub-tabs are the `.tab` buttons in index.html carrying a matching
// data-page — DOM order there is both the tab order and the swipe order.
const sideNavEl = document.getElementById("side-nav");
const homeGridEl = document.getElementById("home-grid");
const pageTitleEl = document.getElementById("page-title");
const tabsWrapEl = document.querySelector(".tabs-wrap");
const navToggleBtn = document.getElementById("nav-toggle");
const navBackdropEl = document.getElementById("nav-backdrop");

const { pageOfTab, tabsOfPage } = buildPageMaps(
  Array.from(tabBtns, (btn) => ({ tab: btn.dataset.tab, page: btn.dataset.page })),
);
// Where you left off on each page, so coming back lands on the same sub-tab.
const lastTabOfPage = {};
// Live binding: the mobile swipe reads it to stay within the page.
export let currentPage = null;

function tabLabel(tab) {
  return document.querySelector(`.tab[data-tab="${CSS.escape(tab)}"]`)?.textContent.trim() || tab;
}

function renderSideNav() {
  sideNavEl.innerHTML = livePages(tabsOfPage).map((p) => `
    <button class="side-nav-item" data-page="${p.key}" type="button">
      ${pageIcon(p.key)}<span>${escapeHtml(p.label)}</span>
    </button>`).join("");
  syncNavTitles();
}

// Collapsed to the icon rail the labels are off screen, so the only thing left
// naming a row is its tooltip. Expanded, the label is right there — a tooltip
// repeating it would just be noise, so the attribute comes back off.
function syncNavTitles() {
  const rail = navCollapsed && window.matchMedia(DESKTOP_NAV).matches;
  for (const btn of sideNavEl.querySelectorAll(".side-nav-item")) {
    if (rail) btn.title = btn.querySelector("span")?.textContent || "";
    else btn.removeAttribute("title");
  }
}

function renderHomeGrid() {
  homeGridEl.innerHTML = livePages(tabsOfPage).filter((p) => p.key !== "home").map((p) => {
    // Only list sub-tabs when there's more than one — otherwise the card would
    // just repeat its own title.
    const tabs = tabsOfPage[p.key];
    const subs = tabs.length > 1
      ? `<span class="home-card-subs">${escapeHtml(tabs.map(tabLabel).join(" · "))}</span>`
      : "";
    return `
      <button class="home-card" data-page="${p.key}" type="button">
        <span class="home-card-icon">${pageIcon(p.key, 24)}</span>
        <span class="home-card-label">${escapeHtml(p.label)}</span>
        ${subs}
      </button>`;
  }).join("");
}

// Reflect the active page in the sidebar, the header title, and which tab
// buttons the secondary bar shows. Single-tab pages hide the bar entirely.
function applyPage(page) {
  const from = currentPage;
  currentPage = page;
  // Nutrition's tables are the widest thing in the app, so it arrives with the
  // sidebar already down to the rail. It's a loan, not a setting: step off the
  // page and the saved choice comes back (setNavCollapsed's `remember: false`).
  if (page === "nutrition") setNavCollapsed(true, { remember: false });
  else if (from === "nutrition") setNavCollapsed(navCollapsedPref, { remember: false });
  document.body.dataset.page = page;
  pageTitleEl.textContent = PAGES.find((p) => p.key === page)?.label || "Dash";
  for (const btn of sideNavEl.querySelectorAll(".side-nav-item")) {
    const active = btn.dataset.page === page;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  for (const btn of tabBtns) {
    btn.classList.toggle("tab-off-page", (btn.dataset.page || btn.dataset.tab) !== page);
  }
  tabsWrapEl.hidden = (tabsOfPage[page] || []).length < 2;
  requestAnimationFrame(refreshTabsScroll);
}

function goToPage(page) {
  const tab = lastTabOfPage[page] || (tabsOfPage[page] || [])[0];
  if (!tab) return;
  setTab(tab);
  setNavOpen(false);
}

function setNavOpen(open) {
  document.body.classList.toggle("nav-open", open);
  navToggleBtn.setAttribute("aria-expanded", String(open));
}

// At desktop widths the sidebar is permanent rather than a drawer, so the same
// button narrows it to an icon rail instead — most of the width back for the
// wide nutrient tables, without losing the nav. The choice sticks between
// visits.
// The key is read twice: here, and by the inline script at the top of the body
// that puts the class on before the first paint — keep the two in step.
const DESKTOP_NAV = "(min-width: 900px)";
const navCollapsedKey = "dash-nav-collapsed";
let navCollapsed = false;
try { navCollapsed = localStorage.getItem(navCollapsedKey) === "1"; } catch {}
// What the saved choice was, kept apart from what's on screen: Nutrition
// collapses the rail on arrival whatever the choice, and leaving it hands the
// choice back rather than making that one visit stick.
let navCollapsedPref = navCollapsed;

function applyNavCollapsed() {
  document.body.classList.toggle("nav-collapsed", navCollapsed);
  syncNavTitles();
  if (!window.matchMedia(DESKTOP_NAV).matches) return;
  navToggleBtn.setAttribute("aria-expanded", String(!navCollapsed));
  navToggleBtn.setAttribute("aria-label", navCollapsed ? "Expand navigation" : "Collapse navigation");
}

function setNavCollapsed(collapsed, { remember = true } = {}) {
  if (collapsed === navCollapsed && !remember) return;
  navCollapsed = collapsed;
  if (remember) {
    navCollapsedPref = collapsed;
    try { localStorage.setItem(navCollapsedKey, collapsed ? "1" : "0"); } catch {}
  }
  applyNavCollapsed();
  // A table sized to the old width would keep the page scrolling sideways.
  for (const wrap of document.querySelectorAll(".ntable-wrap")) {
    if (wrap.offsetParent) fitTableToViewport(wrap);
  }
}

applyNavCollapsed();
// Crossing the breakpoint swaps which control the button is, so relabel it.
window.matchMedia(DESKTOP_NAV).addEventListener("change", applyNavCollapsed);

renderSideNav();
renderHomeGrid();
sideNavEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".side-nav-item");
  if (btn) goToPage(btn.dataset.page);
});
homeGridEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".home-card");
  if (btn) goToPage(btn.dataset.page);
});
// Either logo — the sidebar's or the header's — is the way back to Home.
for (const el of [document.getElementById("sidebar-brand"), document.getElementById("header-brand")]) {
  el?.addEventListener("click", () => goToPage("home"));
}
navToggleBtn.addEventListener("click", () => {
  // Drawer below the breakpoint, collapse above it — same button, and at each
  // width it does the only thing the sidebar can do there.
  if (window.matchMedia(DESKTOP_NAV).matches) setNavCollapsed(!navCollapsed);
  else setNavOpen(!document.body.classList.contains("nav-open"));
});
navBackdropEl.addEventListener("click", () => setNavOpen(false));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("nav-open")) setNavOpen(false);
});

export const mainEl = document.querySelector("main");

// Track <main>'s visible height so sticky desktop sidebars (notes/dash/reports/images)
// can cap themselves correctly — the dash panel above is collapsible.
function updateMainHeightVar() {
  document.documentElement.style.setProperty("--main-h", mainEl.clientHeight + "px");
}
if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(updateMainHeightVar).observe(mainEl);
}
updateMainHeightVar();

// `updatePath: false` is for routing that came *from* the URL (initial load,
// Back/Forward) — rewriting the path there would clobber the deep-linked file
// in `/library/notes/foo.md`, which the Library only reads once its tree data
// arrives.
export function setTab(tab, { updatePath = true } = {}) {
  setCurrentTab(tab);
  document.body.dataset.tab = tab;
  if (updatePath) updatePathForTab(tab);
  applyPage(pageOfTab[tab] || tab);
  lastTabOfPage[currentPage] = tab;
  updateMdFooterVisible();
  for (const btn of tabBtns) {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  for (const [key, el] of Object.entries(tabPanels)) {
    el.hidden = key !== tab;
  }
  // <main> is the app's single scroll container. Reset its scrollTop to 0 for
  // every tab except chat/messages, which scroll to their bottom below. This
  // happens synchronously after the panel swap so the first painted frame is
  // already at the correct scroll — no flash.
  if (tab === "chat" || tab === "telegram") {
    mainEl.scrollTop = mainEl.scrollHeight;
  } else {
    mainEl.scrollTop = 0;
  }
  // The Library, Health and Food loaders each fetch only the first time.
  if (tab === "library") loadLibraryItems();
  if (tab === "system" && !systemLoaded) loadSystemConfig();
  if (tab === "health") loadHealth();
  if (tab === "nutrition") loadNutrition();
  if (tab === "groups" && !groupsLoaded) loadGroups();
  if (tab === "food-logs" && !logsLoaded) loadLogs();
  if (tab === "chat") {
    if (!chatFeed.isLoaded()) chatFeed.load();
    chatFeed.scheduleScrollToBottom();
  } else if (tab === "telegram") {
    if (!messagesFeed.isLoaded()) messagesFeed.load();
    // Always jump to newest when navigating to the tab. If messages aren't
    // loaded yet, rendering them will trigger another scroll once content
    // arrives.
    messagesFeed.scheduleScrollToBottom();
  }
  if (tab === "finances") loadFinances();
  if (tab === "api-usage") loadApiUsage();
  if (tab === "calendar") loadCalendar();
  // Its own TTL, so coming back inside two minutes shows what's already there.
  loadEmailTab(tab);
  if (tab === "planner" && !timelineLoadedDate) loadTimeline(todayLocalISO());
  // Always refresh: the day shown is sticky, but its data (spend, weather) isn't.
  if (tab === "review") loadReview(reviewDate || todayLocalISO());
  if (tab === "reminders") startRemindersPolling();
  else stopRemindersPolling();
}

// ── Routing ────────────────────────────────────────────
// Keep the URL in sync with the active tab. Called from tab clicks and from
// sidebar/home nav — each of which is a real navigation, so it gets pushed:
// Back then walks back through the tabs you visited instead of leaving the app
// on the first press. Landing on the tab you're already on changes no URL and
// records nothing, so repeat clicks can't stack identical entries.
function updatePathForTab(tab) {
  const path = pathForTab(tab, currentLibraryPath);
  if (path === location.pathname) return;
  history.pushState({ tab }, "", path);
}

tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => setTab(btn.dataset.tab));
});

function isLiveTab(key) {
  return !!document.querySelector(`.tab[data-tab="${CSS.escape(key)}"]:not([hidden])`);
}

function tabForKey(key) {
  return resolveTabKey(key, isLiveTab, tabsOfPage);
}

// Routes are real paths, read off the pathname (see js/route.js; the Library
// reads its deep-linked file from there too).
function tabFromPath() {
  return tabForKey(routeSegments(location.pathname)[0] || "home");
}

// Route without rewriting the path we just read — and without pushing a fresh
// entry for a tab the user got to by walking the history.
function routeFromPath() {
  const tab = tabFromPath();
  if (tab && tab !== currentTab) setTab(tab, { updatePath: false });
}

// Back/forward through the pushed entries. A hand-edited path is a real
// navigation, so it reloads the page and comes back through initRoute.
window.addEventListener("popstate", routeFromPath);

// Initial route: a deep link in the path wins, otherwise every fresh load
// starts at home. Nothing is restored from the previous visit — opening the app
// in a new tab, or after closing the browser, should land somewhere predictable.
export function initRoute() {
  // Routes used to live in the hash. Old bookmarks, and the URL an installed
  // PWA saved back then, get rewritten to the path form before anything reads
  // them; an unrecognized one falls back to home.
  if (location.hash.replace(/^#/, "")) {
    history.replaceState(null, "", legacyHashPath(location.hash, tabForKey));
  }

  const fromPath = tabFromPath();
  if (fromPath) {
    setTab(fromPath, { updatePath: false });
    // A route that resolved to a tab of another name — an old one like
    // /food-templates, or a page name — settles onto the tab's own path, so the
    // URL says where you actually are. Only for a bare route: the longer form
    // carries a file the tab hasn't loaded yet, and rewriting would drop it.
    const segs = routeSegments(location.pathname);
    if (segs.length === 1 && segs[0] !== fromPath) {
      history.replaceState({ tab: fromPath }, "", `/${fromPath}`);
    }
    return;
  }
  const tab = "home";
  setTab(tab, { updatePath: false });
  // Replace, not push: this is the entry Back should leave the app from, and a
  // second one stacked on it would turn the first Back press into a no-op.
  history.replaceState({ tab }, "", pathForTab(tab, currentLibraryPath));
}
