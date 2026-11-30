// ── Email (Gmail), for the dashapp's Email page ─────────
// Read-only on purpose: the page shows the two inboxes, it doesn't send, file
// or delete. Those stay with the agent's gmail_* tools, which confirm first.
import { emailAssist } from "../../email.js";
import { handleAssistRequest } from "../assist.js";
import { MIME, readJsonRequest, sendJson } from "../http.js";

// Keys are what the URL carries; the labels are what the tabs say.
const EMAIL_ACCOUNTS = {
  personal: { label: "Personal", service: "personalGmailManager" },
  professional: { label: "Professional", service: "gmailManager" },
  // The bot's own address. Mail here is usually already read: the inbox-poll
  // job forwards anything new to Telegram and marks it read on the way out
  // (src/tools/jobs/inbox-poll.js), so this tab is mostly the record of what
  // Dash has been sent rather than a queue to work through.
  dashbot: { label: "Dash", service: "dashbotGmailManager" },
};
// Deep enough to scroll back through a couple of weeks without paging.
const EMAIL_LIST_MAX = 200;
// A fetched inbox is good for two minutes. Long enough that switching tabs and
// coming back is instant, short enough that the page isn't visibly behind.
const EMAIL_LIST_TTL = 120_000;
const EMAIL_BODY_CACHE_MAX = 120;

export function createEmailArea({ services }) {
  const emailListCache = new Map();    // account -> { at, payload }
  const emailListInflight = new Map(); // account -> Promise, so two tabs asking
                                       // at once cost one fetch, not two
  const emailBodyCache = new Map();    // `${account}:${id}` -> parsed message

  function emailManagerFor(account) {
    const entry = EMAIL_ACCOUNTS[account];
    return entry ? services[entry.service] : null;
  }

  async function fetchEmailList(account, manager) {
    const [address, messages] = await Promise.all([
      manager.getEmailAddress().catch(() => null),
      manager.listInbox({ maxResults: EMAIL_LIST_MAX }),
    ]);
    return {
      account,
      label: EMAIL_ACCOUNTS[account].label,
      address,
      fetchedAt: Date.now(),
      messages,
    };
  }

  function notConfigured(res, account) {
    res.writeHead(EMAIL_ACCOUNTS[account] ? 503 : 400, { "Content-Type": MIME[".json"] });
    res.end(JSON.stringify({
      error: EMAIL_ACCOUNTS[account]
        ? `${EMAIL_ACCOUNTS[account].label} Gmail is not configured — run the OAuth flow.`
        : `Unknown account "${account}".`,
    }));
  }

  // One message, with its HTML body for the reader to render. Bodies never
  // change once sent, so they're cached outright — reopening a message costs
  // nothing.
  async function message(req, res, url) {
    const u = new URL(url, "http://localhost");
    const account = u.searchParams.get("account") || "";
    const id = u.searchParams.get("id") || "";
    const manager = emailManagerFor(account);
    if (!manager) {
      notConfigured(res, account);
      return;
    }
    if (!id) {
      res.writeHead(400, { "Content-Type": MIME[".json"] });
      res.end(JSON.stringify({ error: "Missing id" }));
      return;
    }
    const key = `${account}:${id}`;
    try {
      let message = emailBodyCache.get(key);
      if (!message) {
        message = await manager.getMessage(id, { includeHtml: true });
        emailBodyCache.set(key, message);
        // Oldest out first — Map iterates in insertion order.
        while (emailBodyCache.size > EMAIL_BODY_CACHE_MAX) {
          emailBodyCache.delete(emailBodyCache.keys().next().value);
        }
      }
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ message }));
    } catch (err) {
      res.writeHead(502, { "Content-Type": MIME[".json"] });
      res.end(JSON.stringify({ error: err.message }));
    }
  }

  async function inbox(req, res, url) {
    const u = new URL(url, "http://localhost");
    const account = u.searchParams.get("account") || "personal";
    const manager = emailManagerFor(account);
    if (!manager) {
      notConfigured(res, account);
      return;
    }

    const fresh = u.searchParams.get("refresh") === "1";
    const cached = emailListCache.get(account);
    if (!fresh && cached && Date.now() - cached.at < EMAIL_LIST_TTL) {
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ ...cached.payload, cached: true }));
      return;
    }

    try {
      let pending = emailListInflight.get(account);
      if (!pending) {
        pending = fetchEmailList(account, manager).finally(() => emailListInflight.delete(account));
        emailListInflight.set(account, pending);
      }
      const payload = await pending;
      emailListCache.set(account, { at: Date.now(), payload });
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ ...payload, cached: false }));
    } catch (err) {
      // A stale inbox beats an error page — say so and let the page mark it.
      if (cached) {
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
        res.end(JSON.stringify({ ...cached.payload, cached: true, stale: true, error: err.message }));
      } else {
        res.writeHead(502, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: err.message }));
      }
    }
  }

  // Unsubscribe, driven by the sender's own List-Unsubscribe header.
  //
  // The page sends a message id and nothing else: the endpoint it hits is read
  // back off that message's headers here. A URL posted up from the browser
  // would be a URL an email chose, and this would happily POST to it.
  async function unsubscribe(req, res) {
    try {
      const parsed = await readJsonRequest(req);
      const account = (parsed?.account || "").trim();
      const id = (parsed?.id || "").trim();
      const manager = emailManagerFor(account);
      if (!manager || !id) {
        sendJson(res, 400, { error: manager ? "Missing id" : `Unknown account "${account}".` });
        return;
      }

      const key = `${account}:${id}`;
      const message = emailBodyCache.get(key) || await manager.getMessage(id, { includeHtml: true });
      emailBodyCache.set(key, message);
      const unsub = message.unsubscribe;
      if (!unsub) {
        sendJson(res, 422, { error: "This message has no unsubscribe header." });
        return;
      }

      // The one-click case (RFC 8058): the sender has said a bare POST is
      // enough, so it never has to leave the app.
      if (unsub.oneClick) {
        const r = await fetch(unsub.url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "List-Unsubscribe=One-Click",
          redirect: "follow",
          signal: AbortSignal.timeout(15_000),
        });
        console.log(`   🚫 One-click unsubscribe (${account}) → ${new URL(unsub.url).host} [${r.status}]`);
        if (!r.ok) {
          sendJson(res, 502, { error: `Sender's endpoint answered ${r.status}.`, url: unsub.url });
          return;
        }
        sendJson(res, 200, { ok: true, action: "one-click", host: new URL(unsub.url).host });
        return;
      }

      // No mailto, or a URL that wants a real page: hand the link back and let
      // the browser open it. Finishing on the sender's own site is the point —
      // guessing at their form from here would be worse.
      if (unsub.url) {
        sendJson(res, 200, { ok: true, action: "open", url: unsub.url, host: new URL(unsub.url).host });
        return;
      }

      // mailto: only. The address, subject and body are all the sender's.
      const mail = new URL(unsub.mailto);
      const to = decodeURIComponent(mail.pathname);
      const sent = await manager.sendMessage({
        to,
        subject: mail.searchParams.get("subject") || "unsubscribe",
        body: mail.searchParams.get("body") || "unsubscribe",
      });
      console.log(`   🚫 Unsubscribe mail (${account}) → ${to} (${sent.id})`);
      sendJson(res, 200, { ok: true, action: "mailto", to });
    } catch (err) {
      const status = err.message === "Invalid JSON" ? 400 : 502;
      sendJson(res, status, { error: err.message });
    }
  }

  // Read/unread. The cached inbox is patched in place rather than dropped —
  // one label changed is no reason to pay for 200 fetches again.
  async function mark(req, res) {
    try {
      const parsed = await readJsonRequest(req);
      const account = (parsed?.account || "").trim();
      const id = (parsed?.id || "").trim();
      const read = parsed?.read !== false;
      const manager = emailManagerFor(account);
      if (!manager || !id) {
        sendJson(res, 400, { error: manager ? "Missing id" : `Unknown account "${account}".` });
        return;
      }
      await manager.setRead(id, read);

      const cached = emailListCache.get(account);
      const row = cached?.payload.messages.find((m) => m.id === id);
      if (row) {
        row.unread = !read;
        row.labels = read
          ? (row.labels || []).filter((l) => l !== "UNREAD")
          : [...new Set([...(row.labels || []), "UNREAD"])];
      }
      const body = emailBodyCache.get(`${account}:${id}`);
      if (body) body.unread = !read;

      sendJson(res, 200, { ok: true, id, unread: !read });
    } catch (err) {
      const status = err.message === "Invalid JSON" ? 400 : 502;
      sendJson(res, status, { error: err.message });
    }
  }

  // The one thing the Email page does that isn't reading. The page confirms
  // before it gets here — this end only checks that it has somewhere to send.
  async function send(req, res) {
    try {
      const parsed = await readJsonRequest(req);
      const account = (parsed?.account || "").trim();
      const manager = emailManagerFor(account);
      if (!manager) {
        sendJson(res, EMAIL_ACCOUNTS[account] ? 503 : 400, {
          error: EMAIL_ACCOUNTS[account]
            ? `${EMAIL_ACCOUNTS[account].label} Gmail is not configured.`
            : `Unknown account "${account}".`,
        });
        return;
      }
      const to = (parsed.to || "").trim();
      if (!to) {
        sendJson(res, 400, { error: "Needs a recipient." });
        return;
      }
      const result = await manager.sendMessage({
        to,
        cc: (parsed.cc || "").trim() || undefined,
        bcc: (parsed.bcc || "").trim() || undefined,
        subject: (parsed.subject || "").trim(),
        body: parsed.body || "",
        replyToMessageId: (parsed.replyToMessageId || "").trim() || undefined,
      });
      console.log(`   ✉️  Sent from ${account} Gmail → ${to} (${result.id})`);
      sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      const status = err.message === "Invalid JSON" ? 400 : 502;
      sendJson(res, status, { error: err.message });
    }
  }

  // Drafts the body (and subject) of whatever is in the composer. Writes
  // nothing and sends nothing — the draft comes back for Steve to edit, and
  // only his Send button reaches /api/email/send. The message being replied to
  // is read here rather than posted up, so the model sees the real thing.
  function assist(req, res) {
    handleAssistRequest(req, res, "email assist", async ({ text, imagePaths, parsed, signal }) => {
      const account = String(parsed?.account || "");
      const manager = emailManagerFor(account);
      if (!manager) throw new Error(`Unknown account "${account}".`);
      const from = await manager.getEmailAddress().catch(() => "");

      let reply = null;
      const replyId = String(parsed?.replyToMessageId || "").trim();
      if (replyId) {
        const key = `${account}:${replyId}`;
        const msg = emailBodyCache.get(key) || await manager.getMessage(replyId, { includeHtml: true });
        emailBodyCache.set(key, msg);
        reply = { from: msg.from, subject: msg.subject, text: msg.text || msg.snippet || "" };
      }

      return emailAssist({
        question: text,
        imagePaths,
        draft: parsed?.draft || {},
        reply,
        from,
        signal,
      });
    });
  }

  return {
    routes: [
      { method: "GET", prefix: "/api/email/message?", name: "email.message", handler: message },
      { method: "GET", path: "/api/email", query: true, name: "email.inbox", handler: inbox },
      { method: "POST", path: "/api/email/send", name: "email.send", handler: send },
      { method: "POST", path: "/api/email/mark", name: "email.mark", handler: mark },
      { method: "POST", path: "/api/email/unsubscribe", name: "email.unsubscribe", handler: unsubscribe },
      { method: "POST", path: "/api/email/assist", name: "email.assist", handler: assist },
    ],
  };
}
