// Mobile: swipe sideways on <main> to move between the current page's tabs.
// The neighbors are pinned beside the active panel and follow the finger; the
// arithmetic lives in tab-swipe-format.js. web/app.js imports this module for
// its listeners alone.
import { currentTab } from "./current-tab.js";
import { tabBtns, tabPanels, currentPage, mainEl } from "./nav.js";
import { swipeAxis, dragOffset, swipeOutcome } from "./tab-swipe-format.js";

const mobileMQ = window.matchMedia("(max-width: 768px)");
const ANIM_MS = 240;

// States: 'idle' (no touch), 'detecting' (touch down, axis undecided),
// 'dragging' (horizontal axis locked), 'animating' (release in progress).
let state = "idle";
let startX = 0, startY = 0;
let lastX = 0, lastT = 0, vx = 0;
let activePanel = null, prevPanel = null, nextPanel = null;
let prevBtn = null, nextBtn = null;

function isInteractive(el) {
  return !!(el && el.closest && el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

function hasHorizontalScroll(target) {
  let el = target;
  while (el && el !== mainEl && el.nodeType === 1) {
    const cs = getComputedStyle(el);
    if ((cs.overflowX === "auto" || cs.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1) return true;
    el = el.parentElement;
  }
  return false;
}

function pinAdjacent(panel, side) {
  // Pin an adjacent panel as a fixed overlay on top of mainEl, sized to its
  // visible rect so vertical scroll on the underlying panel is irrelevant.
  // Inherit main's padding so content aligns with the in-flow active panel
  // (avoids a visible jump when the swipe completes and styles are cleared).
  const rect = mainEl.getBoundingClientRect();
  const cs = getComputedStyle(mainEl);
  panel.style.position = "fixed";
  panel.style.top = rect.top + "px";
  panel.style.left = rect.left + "px";
  panel.style.width = rect.width + "px";
  panel.style.height = rect.height + "px";
  panel.style.boxSizing = "border-box";
  panel.style.paddingTop = cs.paddingTop;
  panel.style.paddingRight = cs.paddingRight;
  panel.style.paddingBottom = cs.paddingBottom;
  panel.style.paddingLeft = cs.paddingLeft;
  panel.style.overflow = "hidden";
  panel.style.zIndex = "5";
  panel.style.transition = "none";
  panel.style.willChange = "transform";
  panel.style.transform = `translate3d(${side === "next" ? "100%" : "-100%"}, 0, 0)`;
  panel.hidden = false;
}

function clearPanelStyles(panel) {
  if (!panel) return;
  panel.style.position = "";
  panel.style.top = "";
  panel.style.left = "";
  panel.style.width = "";
  panel.style.height = "";
  panel.style.boxSizing = "";
  panel.style.paddingTop = "";
  panel.style.paddingRight = "";
  panel.style.paddingBottom = "";
  panel.style.paddingLeft = "";
  panel.style.overflow = "";
  panel.style.zIndex = "";
  panel.style.transition = "";
  panel.style.transform = "";
  panel.style.willChange = "";
}

function beginDrag() {
  state = "dragging";
  // Swipe moves between sub-tabs of the current page only — never across
  // pages, which is what the sidebar is for.
  const tabs = Array.from(tabBtns).filter(
    (b) => (b.dataset.page || b.dataset.tab) === currentPage,
  );
  const idx = tabs.findIndex((b) => b.dataset.tab === currentTab);
  prevBtn = idx > 0 ? tabs[idx - 1] : null;
  nextBtn = idx < tabs.length - 1 ? tabs[idx + 1] : null;
  activePanel = tabPanels[currentTab] || null;
  prevPanel = prevBtn ? tabPanels[prevBtn.dataset.tab] : null;
  nextPanel = nextBtn ? tabPanels[nextBtn.dataset.tab] : null;
  if (!activePanel) { state = "idle"; return; }
  activePanel.style.transition = "none";
  activePanel.style.willChange = "transform";
  if (prevPanel) pinAdjacent(prevPanel, "prev");
  if (nextPanel) pinAdjacent(nextPanel, "next");
}

function applyDrag(dx) {
  const off = dragOffset(dx, !!prevPanel, !!nextPanel);
  activePanel.style.transform = `translate3d(${off}px, 0, 0)`;
  if (prevPanel) prevPanel.style.transform = `translate3d(calc(-100% + ${off}px), 0, 0)`;
  if (nextPanel) nextPanel.style.transform = `translate3d(calc(100% + ${off}px), 0, 0)`;
}

function springBack() {
  state = "animating";
  const easing = "cubic-bezier(0.2, 0.8, 0.2, 1)";
  activePanel.style.transition = `transform ${ANIM_MS}ms ${easing}`;
  activePanel.style.transform = "translate3d(0, 0, 0)";
  if (prevPanel) {
    prevPanel.style.transition = `transform ${ANIM_MS}ms ${easing}`;
    prevPanel.style.transform = "translate3d(-100%, 0, 0)";
  }
  if (nextPanel) {
    nextPanel.style.transition = `transform ${ANIM_MS}ms ${easing}`;
    nextPanel.style.transform = "translate3d(100%, 0, 0)";
  }
  setTimeout(finishCleanup, ANIM_MS + 20);
}

function commit(direction) {
  state = "animating";
  const easing = "cubic-bezier(0.2, 0.8, 0.2, 1)";
  const targetBtn = direction === "next" ? nextBtn : prevBtn;
  const incoming = direction === "next" ? nextPanel : prevPanel;
  const outgoing = direction === "next" ? prevPanel : nextPanel; // the unused neighbor
  activePanel.style.transition = `transform ${ANIM_MS}ms ${easing}`;
  activePanel.style.transform = `translate3d(${direction === "next" ? "-100%" : "100%"}, 0, 0)`;
  if (incoming) {
    incoming.style.transition = `transform ${ANIM_MS}ms ${easing}`;
    incoming.style.transform = "translate3d(0, 0, 0)";
  }
  if (outgoing) {
    // Slide unused neighbor back off-screen.
    outgoing.style.transition = `transform ${ANIM_MS}ms ${easing}`;
    outgoing.style.transform = `translate3d(${direction === "next" ? "-100%" : "100%"}, 0, 0)`;
  }
  setTimeout(() => {
    // Trigger the existing tab click handler (handles the URL + lazy loads).
    if (targetBtn) targetBtn.click();
    finishCleanup();
    if (targetBtn) targetBtn.scrollIntoView?.({ behavior: "smooth", block: "nearest", inline: "center" });
  }, ANIM_MS + 20);
}

function finishCleanup() {
  // pinAdjacent un-hid prev/next so they could overlay during the drag.
  // After spring-back currentTab is unchanged (so both must be re-hidden);
  // after commit setTab already hid everything except the new active tab,
  // but the old neighbor on the unused side still needs hiding.
  const activeKey = currentTab;
  if (prevPanel && tabPanels[activeKey] !== prevPanel) prevPanel.hidden = true;
  if (nextPanel && tabPanels[activeKey] !== nextPanel) nextPanel.hidden = true;
  clearPanelStyles(activePanel);
  clearPanelStyles(prevPanel);
  clearPanelStyles(nextPanel);
  activePanel = prevPanel = nextPanel = null;
  prevBtn = nextBtn = null;
  state = "idle";
}

function isViewportZoomed() {
  const vv = window.visualViewport;
  return !!(vv && vv.scale > 1.01);
}

function endGesture(e) {
  if (state === "detecting") { state = "idle"; return; }
  if (state !== "dragging") return;
  const t = e.changedTouches[0];
  const outcome = swipeOutcome({
    dx: t.clientX - startX,
    vx,
    width: mainEl.clientWidth || window.innerWidth,
    hasPrev: !!prevPanel,
    hasNext: !!nextPanel,
  });
  if (outcome === "back") springBack();
  else commit(outcome);
}

if (mainEl) {
  mainEl.addEventListener("touchstart", (e) => {
    if (state !== "idle") return;
    if (!mobileMQ.matches || e.touches.length !== 1) return;
    if (isViewportZoomed()) return;
    if (isInteractive(e.target) || hasHorizontalScroll(e.target)) return;
    const t = e.touches[0];
    startX = lastX = t.clientX;
    startY = t.clientY;
    lastT = Date.now();
    vx = 0;
    state = "detecting";
  }, { passive: true });

  mainEl.addEventListener("touchmove", (e) => {
    if (state === "idle" || state === "animating") return;
    if (e.touches.length !== 1) {
      if (state === "dragging") springBack(); else state = "idle";
      return;
    }
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (state === "detecting") {
      const axis = swipeAxis(dx, dy);
      if (axis === "pending") return;
      if (axis === "horizontal") {
        beginDrag();
        if (state !== "dragging") return;
      } else {
        state = "idle";
        return;
      }
    }
    if (state === "dragging") {
      // Track velocity for flick detection.
      const now = Date.now();
      const ddt = Math.max(1, now - lastT);
      vx = (t.clientX - lastX) / ddt;
      lastX = t.clientX;
      lastT = now;
      applyDrag(dx);
      if (e.cancelable) e.preventDefault();
    }
  }, { passive: false });

  mainEl.addEventListener("touchend", endGesture, { passive: true });
  mainEl.addEventListener("touchcancel", () => {
    if (state === "dragging") springBack();
    else state = "idle";
  }, { passive: true });
}
