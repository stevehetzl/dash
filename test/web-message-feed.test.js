import { test } from "node:test";
import assert from "node:assert/strict";
import {
  feedCountLabel,
  formatMessageWhen,
  renderFeedMessage,
  renderFeedHtml,
} from "../web/js/message-feed-format.js";

test("feedCountLabel shows the count, the total when there's more, and nothing with none", () => {
  assert.equal(feedCountLabel(0, 0), "");
  assert.equal(feedCountLabel(0, 12), "");
  assert.equal(feedCountLabel(20, 20), "20");
  assert.equal(feedCountLabel(20, 134), "20 / 134");
});

test("formatMessageWhen is empty without a timestamp", () => {
  assert.equal(formatMessageWhen(undefined), "");
  assert.equal(formatMessageWhen(""), "");
  assert.notEqual(formatMessageWhen("2026-11-30T15:05:00Z"), "");
});

test("renderFeedMessage marks who sent it and leaves the text for the caller", () => {
  const user = renderFeedMessage({ from: "user", text: "hi" });
  assert.equal(user, `<div class="msg from-user"><div class="msg-meta">You</div><div class="msg-text"></div></div>`);
  const dash = renderFeedMessage({ from: "dash", text: "hello", ts: "2026-11-30T15:05:00Z" });
  assert.match(dash, /^<div class="msg from-dash"><div class="msg-meta">Dash · /);
  assert.ok(!dash.includes("hello"));
});

test("renderFeedMessage shows an escaped image only when asked", () => {
  const m = { from: "user", image: `/img/a.png?x="1"` };
  assert.ok(!renderFeedMessage(m).includes("<img"));
  const html = renderFeedMessage(m, { showImages: true });
  assert.match(html, /<img src="\/img\/a\.png\?x=&quot;1&quot;" class="msg-image" loading="lazy">/);
});

test("renderFeedHtml shows the empty state with no messages", () => {
  assert.equal(renderFeedHtml([], 0, { loadMoreId: "x" }), `<div class="empty">No messages yet.</div>`);
});

test("renderFeedHtml adds a load-more button only when there's more history", () => {
  const msgs = [{ from: "user" }, { from: "dash" }];
  const all = renderFeedHtml(msgs, 2, { loadMoreId: "load-more-chat" });
  assert.ok(!all.includes("load-more-btn"));
  assert.equal(all.match(/class="msg /g).length, 2);
  const more = renderFeedHtml(msgs, 5, { loadMoreId: "load-more-chat" });
  assert.ok(more.startsWith(`<button class="load-more-btn" id="load-more-chat">Load earlier messages</button>`));
});
