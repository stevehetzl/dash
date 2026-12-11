// Talking to Dash from the dashapp: the Messages tab (the Telegram/voice
// transcript), the dashapp-only Chat, and sending into either.
import { MESSAGES_MAX, MESSAGES_DEFAULT_LIMIT, CHAT_MAX, CHAT_DEFAULT_LIMIT } from "../../conversations.js";
import { MIME, onJsonBody, sendJson, openSse } from "../http.js";

// Under Telegram's 4096-character message limit
export const NOTIFY_MAX = 4000;

export function createConversationArea({ agent, userId, deliver, conversations }) {
  function history(store, max, defaultLimit) {
    return (req, res, url) => {
      const u = new URL(url, "http://localhost");
      const limit = Math.max(1, Math.min(max, parseInt(u.searchParams.get("limit") || String(defaultLimit), 10)));
      const msgs = store().slice(-limit);
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ messages: msgs, total: store().length }));
    };
  }

  function historyStream(store, clients, defaultLimit) {
    return (req, res) => {
      openSse(res);
      const msgs = store().slice(-defaultLimit);
      res.write(`event: update\ndata: ${JSON.stringify({ messages: msgs, total: store().length })}\n\n`);
      clients().add(res);
      req.on("close", () => clients().delete(res));
    };
  }

  const messages = () => conversations.messages;
  const chat = () => conversations.chat;

  // A message to the owner as is, without the agent: Claude Code sessions on the
  // Mac mini send short updates while the owner is away (#55). Same trust as
  // every route: loopback or the X-Dash-Token header.
  function notify(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const text = (parsed && typeof parsed.text === "string" ? parsed.text : "").trim();
      if (!text) {
        sendJson(res, 400, { error: "Missing text" });
        return;
      }
      if (text.length > NOTIFY_MAX) {
        sendJson(res, 413, { error: `Text over ${NOTIFY_MAX} characters` });
        return;
      }
      try {
        await deliver(text);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        console.error("Notify error:", err.message);
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  function telegramMessage(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const text = (parsed && parsed.text || "").trim();
      if (!text) {
        sendJson(res, 400, { error: "Missing text" });
        return;
      }
      console.log(`📱 Dashapp→Telegram: "${text}"`);
      conversations.recordMessage("user", text);
      try {
        const response = await agent.chat(userId, text, undefined, { history: conversations.recentTurns("telegram") });
        await deliver(response);
        sendJson(res, 200, { response });
      } catch (err) {
        console.error("Telegram-from-dashapp error:", err.message);
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  // /api/dash-message and /api/dash-chat differ only in which transcript the
  // agent is shown as history.
  function dashChat(isDashChat) {
    return (req, res) => {
      onJsonBody(req, res, async (parsed) => {
        const text = (parsed && parsed.text || "").trim();
        const activeFile = parsed && typeof parsed.activeFile === "string" ? parsed.activeFile.trim() : "";
        const activeTab = parsed && typeof parsed.activeTab === "string" ? parsed.activeTab.trim() : "";
        if (!text) {
          sendJson(res, 400, { error: "Missing text" });
          return;
        }
        const parts = [`[source: dashapp]`];
        if (activeTab) parts.push(`[active_tab: ${activeTab}]`);
        if (activeFile) parts.push(`[user is viewing ${activeFile} — if they ask to add/update/append without naming a file, target this one]`);
        const contextPrefix = parts.join(" ") + " ";
        console.log(`💬 Dashapp ${isDashChat ? "chat" : "message"}: "${text}"${activeTab ? ` (tab=${activeTab})` : ""}${activeFile ? ` (viewing ${activeFile})` : ""}`);
        try {
          // Chat messages stay in chat history only — never touch Telegram
          conversations.recordChat("user", text);
          const response = await agent.chat(userId, `${contextPrefix}${text}`, undefined, { history: conversations.recentTurns(isDashChat ? "chat" : "telegram") });
          conversations.recordChat("dash", response);
          sendJson(res, 200, { response });
        } catch (err) {
          console.error("Dashapp chat error:", err.message);
          sendJson(res, 500, { error: err.message });
        }
      });
    };
  }

  return {
    routes: [
      { method: "GET", path: "/api/messages", query: true, name: "messages.list", handler: history(messages, MESSAGES_MAX, MESSAGES_DEFAULT_LIMIT) },
      { method: "GET", path: "/api/messages/stream", name: "messages.stream", handler: historyStream(messages, () => conversations.messagesClients, MESSAGES_DEFAULT_LIMIT) },
      { method: "GET", path: "/api/chat", query: true, name: "chat.list", handler: history(chat, CHAT_MAX, CHAT_DEFAULT_LIMIT) },
      { method: "GET", path: "/api/chat/stream", name: "chat.stream", handler: historyStream(chat, () => conversations.chatClients, CHAT_DEFAULT_LIMIT) },
      { method: "POST", path: "/api/telegram-message", name: "messages.send", handler: telegramMessage },
      { method: "POST", path: "/api/dash-message", name: "dash.message", handler: dashChat(false) },
      { method: "POST", path: "/api/dash-chat", name: "dash.chat", handler: dashChat(true) },
      { method: "POST", path: "/api/notify", name: "notify", handler: notify },
    ],
  };
}
