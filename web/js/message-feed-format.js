// The Chat and Telegram tabs' markup, as pure functions of /api/chat and
// /api/messages data. No DOM — test/web-message-feed.test.js covers it under node;
// web/js/message-feed.js puts it on screen and fills in each message's text.
import { escapeHtml } from "./format.js";

/** The header count: "20", "20 / 134" when there's more history, or "" with none. */
export function feedCountLabel(shown, total) {
  if (!shown) return "";
  return `${shown}${total > shown ? " / " + total : ""}`;
}

/** A message's timestamp as "Nov 30, 3:05 PM" in the browser's locale, or "" without one. */
export function formatMessageWhen(ts) {
  return ts ? new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
}

/**
 * One message bubble. Its `.msg-text` is left empty: the caller renders the
 * text (markdown) into it after the markup is on screen.
 */
export function renderFeedMessage(m, { showImages = false } = {}) {
  const cls = m.from === "user" ? "from-user" : "from-dash";
  const who = m.from === "user" ? "You" : "Dash";
  const when = formatMessageWhen(m.ts);
  const imageHtml = showImages && m.image ? `<img src="${escapeHtml(m.image)}" class="msg-image" loading="lazy">` : "";
  return `<div class="msg ${cls}"><div class="msg-meta">${who}${when ? " · " + escapeHtml(when) : ""}</div>${imageHtml}<div class="msg-text"></div></div>`;
}

/**
 * The whole list: a "Load earlier messages" button (id `loadMoreId`) on top
 * when `total` is more than what's shown, then one bubble per message — or the
 * empty-state message.
 */
export function renderFeedHtml(messages, total, { loadMoreId, showImages = false } = {}) {
  if (messages.length === 0) return `<div class="empty">No messages yet.</div>`;
  const loadMoreHtml = total > messages.length
    ? `<button class="load-more-btn" id="${loadMoreId}">Load earlier messages</button>`
    : "";
  return loadMoreHtml + messages.map((m) => renderFeedMessage(m, { showImages })).join("");
}
