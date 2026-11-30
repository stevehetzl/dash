// The Email tabs: Personal, Professional and Dash's own inbox, one reader each.
// setTab in web/js/nav.js calls loadEmailTab on every visit; each tab keeps its own
// two-minute TTL, so coming back inside it shows what's already there.
//
// A reader over the last 200 of each inbox, and nothing else: no sending, no
// filing, no marking read. Opening a message here leaves it exactly as Gmail
// has it, which is deliberate — the phone is still the place mail gets dealt
// with, this is the place it gets looked at.
//
// The server does the expensive half (see /api/email in bot.js): 200 rows is
// 200 Gmail calls, cached for two minutes, so switching between the two tabs is
// free and Refresh is the only thing that pays for a fetch.
import { escapeHtml } from "./format.js";
import { emailFromLabel, filterEmails, fmtEmailDate, fmtEmailSize, quoteForReply, replySubject } from "./email-format.js";

const EMAIL_TTL = 120_000;

// A stranger's HTML, put on screen without letting it touch the app: sandboxed
// to an opaque origin with no script permission, and a CSP inside the document
// that blocks every remote fetch — tracking pixels included — until Show images
// is pressed. allow-popups is there for one reason, so a clicked link can open
// a tab; without allow-scripts nothing can open one on its own.
//
// White inside the frame, not the app's dark surface: these were all designed
// against white, and forcing dark on them leaves half of them unreadable.
function createEmailFrame(html, showImages) {
  const imgSrc = showImages ? "img-src data: https: http:" : "img-src data:";
  const doc = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${imgSrc}; style-src 'unsafe-inline'; font-src data:">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<base target="_blank">
<style>
  html, body { margin: 0; padding: 14px; background: #fff; color: #111;
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    overflow-wrap: anywhere; }
  img, video, table, pre { max-width: 100%; }
  img { height: auto; }
  table { border-collapse: collapse; }
</style></head><body>${html}</body></html>`;

  const frame = document.createElement("iframe");
  frame.className = "email-msg-frame";
  frame.title = "Message body";
  frame.setAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.srcdoc = doc;
  return frame;
}

// One of these per account. Both panels carry the same markup under an
// `email-<account>` id prefix, so the whole tab is this function twice.
function createEmailTab({ tab, account }) {
  const panelEl = document.getElementById(`tab-${tab}`);
  const listEl = document.getElementById(`${tab}-list`);
  const readerEl = document.getElementById(`${tab}-reader`);
  const placeholderEl = document.getElementById(`${tab}-placeholder`);
  const addressEl = document.getElementById(`${tab}-address`);
  const countEl = document.getElementById(`${tab}-count`);
  const filterEl = document.getElementById(`${tab}-filter`);
  const refreshBtn = document.getElementById(`${tab}-refresh`);
  const composeEl = document.getElementById(`${tab}-compose`);
  const composeBtn = document.getElementById(`${tab}-compose-btn`);

  let messages = [];
  let fetchedAt = 0;
  let staleNote = "";
  let loading = false;
  let openId = null;
  // Sent mail never changes, so a body fetched once is good for the session.
  const bodies = new Map();
  // The message being replied to, so the send threads onto it. Null for a
  // message composed from scratch.
  let replyToId = null;
  let sentTimer = null;
  // Remote images are a privacy switch, not a performance one: an <img> pointing
  // at the sender's server is how "opened at 9:04, from this IP" gets back to
  // them. On by default, the way every mail client does it — the block is there
  // for the message where it matters, and the choice sticks per account.
  const imagesKey = `dash-email-images-${account}`;
  let showImages = true;
  try { showImages = localStorage.getItem(imagesKey) !== "0"; } catch { /* private mode */ }

  function visibleMessages() {
    return filterEmails(messages, filterEl.value);
  }

  function renderRow(m) {
    return `
      <button class="email-item${m.unread ? " unread" : ""}${m.id === openId ? " active" : ""}"
              type="button" data-id="${escapeHtml(m.id)}">
        <span class="email-item-top">
          <span class="email-item-dot${m.unread ? "" : " read"}"></span>
          <span class="email-item-from">${escapeHtml(emailFromLabel(m.from))}</span>
          <span class="email-item-date">${escapeHtml(fmtEmailDate(m.internalDate))}</span>
        </span>
        <span class="email-item-subject">${escapeHtml(m.subject || "(no subject)")}</span>
        <span class="email-item-snippet">${escapeHtml(m.snippet || "")}</span>
      </button>`;
  }

  function renderList() {
    const rows = visibleMessages();
    const unread = messages.filter((m) => m.unread).length;
    const shown = rows.length === messages.length ? `${messages.length}` : `${rows.length}/${messages.length}`;
    countEl.textContent = messages.length
      ? [shown, unread ? `${unread} unread` : "", staleNote].filter(Boolean).join(" · ")
      : "";
    if (!rows.length) {
      listEl.innerHTML = `<div class="empty">${messages.length ? "Nothing matches that." : "Inbox is empty."}</div>`;
      return;
    }
    // innerHTML throws away the focused row, and with it the arrow keys — a
    // background refresh or a read/unread flip would drop the keyboard back to
    // the page. Put it on the open row again when it was in the list before.
    const hadFocus = listEl.contains(document.activeElement);
    listEl.innerHTML = rows.map(renderRow).join("");
    if (hadFocus) focusRow(openId);
  }

  /** Move the keyboard onto a row without the browser scrolling past it. */
  function focusRow(id) {
    if (!id) return;
    const btn = listEl.querySelector(`.email-item[data-id="${CSS.escape(id)}"]`);
    if (!btn) return;
    btn.focus({ preventScroll: true });
    btn.scrollIntoView({ block: "nearest" });
  }

  /**
   * Arrow keys walk the list the way a mail client does — the next message
   * opens, rather than the pane scrolling under a message that stays open.
   * Walks the filtered rows, since those are the ones on screen.
   */
  function moveSelection(delta) {
    const rows = visibleMessages();
    if (!rows.length) return;
    const at = rows.findIndex((m) => m.id === openId);
    // Nothing open yet: down starts at the top, up at the bottom.
    const next = at === -1 ? (delta > 0 ? 0 : rows.length - 1) : at + delta;
    if (next < 0 || next >= rows.length) return;
    openMessage(rows[next].id);
    focusRow(rows[next].id);
  }

  function markActive() {
    for (const btn of listEl.querySelectorAll(".email-item")) {
      btn.classList.toggle("active", btn.dataset.id === openId);
    }
  }

  function renderMessage(msg) {
    const meta = [
      ["From", msg.from],
      ["To", msg.to],
      ["Cc", msg.cc],
      ["Date", msg.internalDate ? new Date(msg.internalDate).toLocaleString() : msg.date],
      // A header the sender left off shouldn't leave its label behind.
    ].filter(([, v]) => v);
    const attachments = (msg.attachments || []).length
      ? `<div class="email-attachments">${msg.attachments.map((a) =>
          `<span class="email-attachment">${escapeHtml(a.filename)}${a.size ? ` · ${fmtEmailSize(a.size)}` : ""}</span>`
        ).join("")}</div>`
      : "";
    const html = (msg.html || "").trim();
    const imagesBtn = html
      ? `<button class="btn email-images-btn" type="button" title="${showImages
          ? "Remote images load, which tells the sender you opened this"
          : "Remote images are blocked, so senders can't see that you opened this"}">${
          showImages ? "Block images" : "Show images"}</button>`
      : "";
    // Only for mail that actually carries a List-Unsubscribe header — no button
    // on a message from a person.
    const unsubBtn = msg.unsubscribe
      ? `<button class="btn email-unsub-btn" type="button" title="${
          msg.unsubscribe.oneClick ? "One-click unsubscribe, handled here"
          : msg.unsubscribe.url ? "Opens the sender's unsubscribe page"
          : "Sends an unsubscribe email to the sender"}">Unsubscribe</button>`
      : "";

    readerEl.innerHTML = `
      <button class="email-back" type="button">← Inbox</button>
      <h3 class="email-msg-subject">${escapeHtml(msg.subject || "(no subject)")}</h3>
      <div class="email-msg-meta">${meta.map(([k, v]) =>
        `<span><b>${k}</b> ${escapeHtml(v || "")}</span>`).join("")}</div>
      <div class="email-msg-tools">
        <button class="btn email-reply-btn" type="button">Reply</button>
        <button class="btn email-unread-btn" type="button" title="Put it back in the inbox unread">Mark unread</button>${imagesBtn}${unsubBtn}${attachments}</div>
      ${html ? "" : `<pre class="email-msg-text">${escapeHtml(msg.body || msg.snippet || "(empty message)")}</pre>`}
    `;
    if (html) readerEl.appendChild(createEmailFrame(html, showImages));
    readerEl.scrollIntoView({ block: "nearest" });
  }

  function closeMessage() {
    openId = null;
    readerEl.hidden = true;
    readerEl.innerHTML = "";
    placeholderEl.hidden = false;
    panelEl.classList.remove("email-reading");
    markActive();
  }

  /**
   * Flip the UNREAD label, locally first so the row responds to the click and
   * not to the round trip. A failure puts the old state back — the label on
   * Gmail's side didn't change, and the list shouldn't claim it did.
   */
  async function setRead(id, read) {
    const row = messages.find((m) => m.id === id);
    const was = row?.unread;
    if (row) { row.unread = !read; renderList(); }
    const body = bodies.get(id);
    if (body) body.unread = !read;
    try {
      const res = await fetch("/api/email/mark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, id, read }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      if (row) { row.unread = was; renderList(); }
      if (body) body.unread = was;
    }
  }

  async function openMessage(id) {
    openId = id;
    markActive();
    panelEl.classList.add("email-reading");
    placeholderEl.hidden = true;
    readerEl.hidden = false;
    // Opening it is reading it. Fired here rather than after the body arrives
    // so the row clears immediately, and only when there's something to clear.
    if (messages.find((m) => m.id === id)?.unread) setRead(id, true);

    const cached = bodies.get(id);
    if (cached) { renderMessage(cached); return; }

    readerEl.innerHTML = `<button class="email-back" type="button">← Inbox</button><div class="empty">Loading…</div>`;
    try {
      const res = await fetch(
        `/api/email/message?account=${encodeURIComponent(account)}&id=${encodeURIComponent(id)}`,
        { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      bodies.set(id, data.message);
      // Another row may have been clicked while this was in flight.
      if (openId === id) renderMessage(data.message);
    } catch (err) {
      if (openId !== id) return;
      readerEl.innerHTML = `<button class="email-back" type="button">← Inbox</button>
        <div class="empty">Couldn't open that message: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function load({ force = false } = {}) {
    if (loading) return;
    if (!force && messages.length && Date.now() - fetchedAt < EMAIL_TTL) return;
    loading = true;
    refreshBtn.disabled = true;
    if (!messages.length) listEl.innerHTML = `<div class="empty">Loading…</div>`;
    try {
      const res = await fetch(`/api/email?account=${encodeURIComponent(account)}${force ? "&refresh=1" : ""}`,
        { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      messages = data.messages || [];
      fetchedAt = Date.now();
      // The server falls back to its last good copy when Gmail is unreachable,
      // and says so — worth showing rather than pretending it's current.
      staleNote = data.stale ? "last known" : "";
      addressEl.textContent = data.address || "";
      renderList();
    } catch (err) {
      if (!messages.length) {
        listEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
      }
    } finally {
      loading = false;
      refreshBtn.disabled = false;
    }
  }

  // ── Compose ──
  // Plain text only, which is what the send path builds. Values are assigned
  // rather than interpolated into the markup — a quoted reply is full of the
  // characters that would otherwise need escaping twice.
  const composeField = (name) => composeEl.querySelector(`[data-field="${name}"]`);

  function openCompose({ to = "", cc = "", subject = "", body = "", replyToMessageId = null, title = "New message" } = {}) {
    clearTimeout(sentTimer);
    replyToId = replyToMessageId;
    composeEl.hidden = false;
    composeEl.innerHTML = `
      <div class="email-compose-head">
        <span class="email-compose-title">${escapeHtml(title)}</span>
        <span class="email-compose-from">from ${escapeHtml(addressEl.textContent || account)}</span>
        <button class="btn email-ai-btn" type="button">Ask Dash</button>
        <button class="email-compose-close" type="button" aria-label="Discard">×</button>
      </div>
      <div class="email-ai" hidden>
        <textarea class="email-ai-text" rows="2"
          placeholder="Tell Dash what to write — e.g. decline politely and suggest next Tuesday, or tighten this up"></textarea>
        <div class="email-ai-actions">
          <button class="btn primary email-ai-submit" type="button">Draft it</button>
          <button class="btn email-ai-undo" type="button" hidden>Undo</button>
          <span class="email-ai-status"></span>
        </div>
      </div>
      <input class="email-compose-input" data-field="to" type="text" placeholder="To" autocomplete="off" />
      <input class="email-compose-input" data-field="cc" type="text" placeholder="Cc (optional)" autocomplete="off" />
      <input class="email-compose-input" data-field="subject" type="text" placeholder="Subject" autocomplete="off" />
      <textarea class="email-compose-body" data-field="body" rows="12" placeholder="Write your message…"></textarea>
      <div class="email-compose-actions">
        <button class="btn primary email-compose-send" type="button">Send</button>
        <button class="btn email-compose-cancel" type="button">Cancel</button>
        <span class="email-compose-status"></span>
      </div>`;
    composeField("to").value = to;
    composeField("cc").value = cc;
    composeField("subject").value = subject;
    composeField("body").value = body;
    composeEl.scrollIntoView({ block: "nearest" });
    // A reply already knows who and what it is — the cursor belongs above the
    // quoted text, not in the To field.
    if (to) {
      composeField("body").focus();
      composeField("body").setSelectionRange(0, 0);
    } else {
      composeField("to").focus();
    }
  }

  function closeCompose() {
    clearTimeout(sentTimer);
    replyToId = null;
    undoDraft = null;
    composeEl.hidden = true;
    composeEl.innerHTML = "";
  }

  function startReply(msg) {
    const subject = replySubject(msg.subject);
    const when = msg.internalDate ? new Date(msg.internalDate).toLocaleString() : msg.date;
    // `text` is the real plain-text part — HTML-only mail has none, and quotes
    // its snippet rather than dumping markup into the reply.
    const source = (msg.text || "").trim() || msg.snippet || "";
    const quoted = quoteForReply(source);
    openCompose({
      title: "Reply",
      // Reply-To is the address the sender asked to be answered on, when they
      // set one; otherwise it's whoever sent it.
      to: msg.replyTo || msg.from,
      subject,
      replyToMessageId: msg.id,
      body: `\n\nOn ${when}, ${emailFromLabel(msg.from)} wrote:\n${quoted}\n`,
    });
  }

  /**
   * The confirm names where it's going — the host for a URL, the address for a
   * mailto — because that destination came out of the email itself, and the
   * sender chose it. The URL is never sent from here; the server reads it back
   * off the message.
   */
  async function unsubscribe(btn) {
    const msg = bodies.get(openId);
    if (!msg?.unsubscribe) return;
    const { url, mailto, oneClick } = msg.unsubscribe;
    const where = url ? new URL(url).host : (mailto || "").replace(/^mailto:/i, "").split("?")[0];
    const what = oneClick
      ? `Unsubscribe from this sender?\n\nOne-click request to ${where}.`
      : url
        ? `Open the unsubscribe page for ${where}?\n\nIt opens in a new tab — you finish it there.`
        : `Send an unsubscribe email to ${where}?`;
    if (!confirm(what)) return;

    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Unsubscribing…";
    try {
      const res = await fetch("/api/email/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, id: openId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.action === "open") {
        // Popup blockers only allow this because it's inside the click.
        window.open(data.url, "_blank", "noopener,noreferrer");
        btn.textContent = "Opened";
      } else {
        btn.textContent = data.action === "mailto" ? "Unsubscribe sent" : "Unsubscribed";
      }
    } catch (err) {
      btn.disabled = false;
      btn.textContent = label;
      alert(`Unsubscribe failed: ${err.message}`);
    }
  }

  // ── Ask Dash ──
  // Drafts into the form rather than into a chat panel: the result is the email,
  // so it belongs in the fields Steve is about to send. One level of undo, since
  // it overwrites what he'd already typed.
  let undoDraft = null;

  async function askDash() {
    const aiEl = composeEl.querySelector(".email-ai");
    const textEl = aiEl.querySelector(".email-ai-text");
    const statusEl = aiEl.querySelector(".email-ai-status");
    const submitBtn = aiEl.querySelector(".email-ai-submit");
    const undoBtn = aiEl.querySelector(".email-ai-undo");
    const question = textEl.value.trim();
    if (!question) { textEl.focus(); return; }

    submitBtn.disabled = true;
    statusEl.textContent = "Thinking…";
    try {
      const res = await fetch("/api/email/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account,
          text: question,
          replyToMessageId: replyToId || "",
          draft: {
            to: composeField("to").value,
            cc: composeField("cc").value,
            subject: composeField("subject").value,
            body: composeField("body").value,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      undoDraft = {
        subject: composeField("subject").value,
        body: composeField("body").value,
      };
      // An empty subject back means "leave it alone" — don't wipe a good one.
      if (data.subject) composeField("subject").value = data.subject;
      if (data.body) composeField("body").value = data.body;
      undoBtn.hidden = false;
      statusEl.textContent = data.note || "Drafted — read it before sending.";
    } catch (err) {
      statusEl.textContent = `Failed: ${err.message}`;
    } finally {
      submitBtn.disabled = false;
    }
  }

  async function sendCompose() {
    const statusEl = composeEl.querySelector(".email-compose-status");
    const sendBtn = composeEl.querySelector(".email-compose-send");
    const to = composeField("to").value.trim();
    const subject = composeField("subject").value.trim();
    if (!to) {
      statusEl.textContent = "Needs a recipient.";
      composeField("to").focus();
      return;
    }
    // The only thing on this page that can't be taken back, so it asks.
    if (!confirm(`Send to ${to}?\n\nSubject: ${subject || "(none)"}`)) return;

    sendBtn.disabled = true;
    statusEl.textContent = "Sending…";
    try {
      const res = await fetch("/api/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account,
          to,
          cc: composeField("cc").value.trim(),
          subject,
          body: composeField("body").value,
          replyToMessageId: replyToId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      replyToId = null;
      composeEl.innerHTML = `<div class="email-compose-sent">Sent to ${escapeHtml(to)}.</div>`;
      sentTimer = setTimeout(closeCompose, 5000);
    } catch (err) {
      statusEl.textContent = `Failed: ${err.message}`;
      sendBtn.disabled = false;
    }
  }

  listEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".email-item");
    if (!btn) return;
    openMessage(btn.dataset.id);
    // Safari doesn't focus a button on click, so the arrows would do nothing
    // until you'd tabbed into the list. Clicking a row is picking it — take
    // the keyboard with it.
    focusRow(btn.dataset.id);
  });
  // Only while the list has the keyboard — arrows inside the reader, the filter
  // box or the compose form still mean what they always did.
  listEl.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    moveSelection(e.key === "ArrowDown" ? 1 : -1);
  });
  // Delegated so the Back button works while a body is still loading, too.
  readerEl.addEventListener("click", (e) => {
    if (e.target.closest(".email-back")) { closeMessage(); return; }
    if (e.target.closest(".email-reply-btn")) {
      const msg = bodies.get(openId);
      if (msg) startReply(msg);
      return;
    }
    // Marking unread closes the message, the way every mail client does it —
    // and it sidesteps the obvious trap, where a message left open and unread
    // gets marked read again the moment you come back to it.
    if (e.target.closest(".email-unread-btn")) {
      setRead(openId, false);
      closeMessage();
      return;
    }
    if (e.target.closest(".email-unsub-btn")) {
      unsubscribe(e.target.closest(".email-unsub-btn"));
      return;
    }
    if (e.target.closest(".email-images-btn")) {
      showImages = !showImages;
      try { localStorage.setItem(imagesKey, showImages ? "1" : "0"); } catch { /* private mode */ }
      const msg = bodies.get(openId);
      if (msg) renderMessage(msg);
    }
  });
  composeEl.addEventListener("click", (e) => {
    if (e.target.closest(".email-compose-send")) { sendCompose(); return; }
    if (e.target.closest(".email-compose-cancel") || e.target.closest(".email-compose-close")) { closeCompose(); return; }
    if (e.target.closest(".email-ai-btn")) {
      const aiEl = composeEl.querySelector(".email-ai");
      aiEl.hidden = !aiEl.hidden;
      if (!aiEl.hidden) aiEl.querySelector(".email-ai-text").focus();
      return;
    }
    if (e.target.closest(".email-ai-submit")) { askDash(); return; }
    if (e.target.closest(".email-ai-undo")) {
      if (!undoDraft) return;
      composeField("subject").value = undoDraft.subject;
      composeField("body").value = undoDraft.body;
      undoDraft = null;
      e.target.closest(".email-ai-undo").hidden = true;
      composeEl.querySelector(".email-ai-status").textContent = "Put back.";
    }
  });
  // Cmd/Ctrl+Enter submits the instruction, the way the textarea invites.
  composeEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.target.closest(".email-ai-text")) {
      e.preventDefault();
      askDash();
    }
  });
  composeBtn.addEventListener("click", () => openCompose());
  filterEl.addEventListener("input", renderList);
  refreshBtn.addEventListener("click", () => load({ force: true }));

  return { load };
}

const emailTabs = {
  "email-personal": createEmailTab({ tab: "email-personal", account: "personal" }),
  "email-professional": createEmailTab({ tab: "email-professional", account: "professional" }),
  // Dash's own inbox (dashbot.assistant@gmail.com). Mostly already read — the
  // inbox-poll job forwards new mail to Telegram and marks it read behind it.
  "email-dashbot": createEmailTab({ tab: "email-dashbot", account: "dashbot" }),
};

/** Load the inbox behind `tab`, if it is one; any other tab is a no-op. */
export function loadEmailTab(tab) {
  emailTabs[tab]?.load();
}
