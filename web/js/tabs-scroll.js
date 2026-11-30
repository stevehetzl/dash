// The tab bar's overflow arrows: shown when the tabs run off either edge,
// clicked to scroll by most of a bar's width. The tab set changes with the
// page, so web/js/nav.js calls refreshTabsScroll after repopulating the bar.
const tabsEl = document.querySelector(".tabs");
const hintEl = document.getElementById("tabs-scroll-hint");
const backEl = document.getElementById("tabs-scroll-hint-back");

function update() {
  const overflow = tabsEl.scrollWidth - tabsEl.clientWidth;
  const atEnd = tabsEl.scrollLeft >= overflow - 2;
  const atStart = tabsEl.scrollLeft <= 2;
  hintEl.hidden = overflow <= 2 || atEnd;
  if (backEl) backEl.hidden = overflow <= 2 || atStart;
}

const enabled = !!(tabsEl && hintEl);

/** Re-evaluate which arrows to show. A no-op when the page has no tab bar. */
export function refreshTabsScroll() {
  if (enabled) update();
}

if (enabled) {
  const step = () => Math.max(120, tabsEl.clientWidth * 0.6);
  hintEl.addEventListener("click", () => {
    tabsEl.scrollBy({ left: step(), behavior: "smooth" });
  });
  if (backEl) backEl.addEventListener("click", () => {
    tabsEl.scrollBy({ left: -step(), behavior: "smooth" });
  });
  tabsEl.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  // Run after layout settles and when fonts load
  setTimeout(update, 50);
  setTimeout(update, 300);
}
