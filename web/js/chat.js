// The Chat tab (dashapp-only, no Telegram) and the Telegram tab's message
// history. Both are feeds from js/message-feed.js; setTab in web/js/nav.js
// loads them and scrolls to the newest. Chat's stream connects here; the
// Telegram one is connected by web/app.js once the first route is set.
import { currentTab } from "./current-tab.js";
import { createMessageFeed } from "./message-feed.js";

// <main> is the app's single scroll container.
const mainEl = document.querySelector("main");

export const chatFeed = createMessageFeed({
  endpoint: "/api/chat",
  listEl: document.getElementById("chat-list"),
  countEl: document.getElementById("chat-count"),
  loadMoreId: "load-more-chat",
  logName: "chat",
  scrollEl: mainEl,
  isVisible: () => currentTab === "chat",
});
chatFeed.connectStream();

export const messagesFeed = createMessageFeed({
  endpoint: "/api/messages",
  listEl: document.getElementById("messages-list"),
  countEl: document.getElementById("messages-count"),
  loadMoreId: "load-more-msgs",
  showImages: true,
  logName: "messages",
  scrollEl: mainEl,
  isVisible: () => currentTab === "telegram",
});
