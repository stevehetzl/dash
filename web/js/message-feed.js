// ── Chat + Messages (Telegram history) ────────────────
// The two tabs that show a conversation: Chat (dashapp-only, /api/chat) and
// Telegram (/api/messages). Both load the latest messages, page back through
// history with "Load earlier messages", and follow live updates over SSE.
// The markup is built in message-feed-format.js; this module fetches and puts
// it on screen. chat.js creates one feed per tab; setTab calls its methods.
import { escapeHtml } from "./format.js";
import { feedCountLabel, renderFeedHtml } from "./message-feed-format.js";

/**
 * @param {object} opts
 * @param {string} opts.endpoint     e.g. "/api/chat"; the stream is `${endpoint}/stream`
 * @param {HTMLElement} opts.listEl
 * @param {HTMLElement} opts.countEl
 * @param {string} opts.loadMoreId   id for the "Load earlier messages" button
 * @param {boolean} [opts.showImages] render each message's `image`
 * @param {string} opts.logName      used in console errors ("chat", "messages")
 * @param {HTMLElement} opts.scrollEl the scroll container (<main>)
 * @param {() => boolean} opts.isVisible whether this feed's tab is the current one
 */
export function createMessageFeed({ endpoint, listEl, countEl, loadMoreId, showImages = false, logName, scrollEl, isVisible }) {
  let loaded = false;
  let totalCount = 0; // total messages on server
  let currentCount = 0; // how many we're currently showing

  function scrollToBottom() {
    // <main> is the scroll container. Only scroll if this tab is actually
    // visible — otherwise SSE background updates would hijack the scroll
    // position of another tab.
    if (!isVisible()) return;
    scrollEl.scrollTop = scrollEl.scrollHeight;
  }

  // Schedule several scroll attempts to survive late layout shifts (font load,
  // sticky header settling, deep-link scroll restoration, etc.).
  function scheduleScrollToBottom() {
    if (!isVisible()) return;
    requestAnimationFrame(() => {
      scrollToBottom();
      requestAnimationFrame(scrollToBottom);
    });
    setTimeout(scrollToBottom, 100);
    setTimeout(scrollToBottom, 350);
  }

  function render(messages, total, { scrollToBottom: scroll = true } = {}) {
    if (total != null) totalCount = total;
    currentCount = messages.length;
    countEl.textContent = feedCountLabel(messages.length, totalCount);
    listEl.innerHTML = renderFeedHtml(messages, totalCount, { loadMoreId, showImages });
    if (messages.length === 0) return;
    const items = listEl.querySelectorAll(".msg-text");
    messages.forEach((m, i) => {
      const text = m.text || "";
      items[i].innerHTML = window.marked ? window.marked.parse(text) : escapeHtml(text);
    });
    // Wire up "load more" button
    const loadMoreBtn = document.getElementById(loadMoreId);
    if (loadMoreBtn) {
      loadMoreBtn.addEventListener("click", () => loadMore());
    }
    // Scroll to newest — skip when user is browsing history
    if (scroll) scheduleScrollToBottom();
  }

  async function loadMore() {
    const nextLimit = Math.min(currentCount + 50, totalCount);
    try {
      const res = await fetch(`${endpoint}?limit=${nextLimit}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      render(data.messages || [], data.total, { scrollToBottom: false });
    } catch (err) {
      console.error(`Load more ${logName} failed:`, err);
    }
  }

  async function load() {
    try {
      const res = await fetch(endpoint, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      loaded = true;
      render(data.messages || [], data.total);
    } catch (err) {
      listEl.innerHTML = `<div class="empty">Failed to load: ${err.message}</div>`;
    }
  }

  function connectStream() {
    const es = new EventSource(`${endpoint}/stream`);
    es.addEventListener("update", (e) => {
      try {
        const data = JSON.parse(e.data);
        loaded = true;
        render(data.messages || [], data.total);
      } catch (err) { console.error(`${logName} stream parse error`, err); }
    });
    es.addEventListener("error", () => { /* auto-reconnect */ });
  }

  return {
    isLoaded: () => loaded,
    load,
    connectStream,
    scheduleScrollToBottom,
  };
}
