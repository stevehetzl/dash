// Message history for the two conversation channels, shared by Telegram and the
// HTTP server:
//   - "telegram": Telegram + voice, persisted to dashbook/data/telegram.json
//   - "chat": dashapp-only chat (never touches Telegram), dashbook/data/chat.json
// Persisted to OneDrive so history survives restarts and syncs across devices.
import { readFileSync } from "node:fs";
import { readdir as fsReaddir, writeFile as fsWriteFile, mkdir as fsMkdir, unlink as fsUnlink, stat as fsStat } from "node:fs/promises";
import { join, dirname } from "node:path";
import { broadcastRaw } from "./server/http.js";

export const MESSAGES_MAX = 500;
export const MESSAGES_DEFAULT_LIMIT = 40; // how many to send to dashapp by default
export const CHAT_MAX = 500;
export const CHAT_DEFAULT_LIMIT = 40;

// ── Cleanup: prune messages + images older than 60 days ──
const MESSAGES_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000; // 60 days

export function createConversations({ onedrivePath }) {
  const MESSAGES_FILE = join(onedrivePath, "dashbook", "data", "telegram.json");
  const CHAT_FILE = join(onedrivePath, "dashbook", "data", "chat.json");
  const CUTOFFS_FILE = join(onedrivePath, "dashbook", "data", "chat-cutoffs.json");
  const TELEGRAM_IMAGES_DIR = join(onedrivePath, "dashbook", "images", "telegram");

  const messagesHistory = []; // { from: 'user' | 'dash', text, ts }
  const chatHistory = []; // { from: 'user' | 'dash', text, ts }
  // SSE clients subscribed to message-history updates
  const messagesClients = new Set();
  // SSE clients subscribed to chat updates (dashapp-only chat)
  const chatClients = new Set();

  try {
    const raw = readFileSync(CHAT_FILE, "utf-8");
    const loaded = JSON.parse(raw);
    if (Array.isArray(loaded)) chatHistory.push(...loaded.slice(-CHAT_MAX));
    console.log(`   💬 Loaded ${chatHistory.length} prior chat messages from ${CHAT_FILE}`);
  } catch { /* file may not exist on first run */ }

  try {
    const raw = readFileSync(MESSAGES_FILE, "utf-8");
    const loaded = JSON.parse(raw);
    if (Array.isArray(loaded)) messagesHistory.push(...loaded.slice(-MESSAGES_MAX));
    console.log(`   💬 Loaded ${messagesHistory.length} prior messages from ${MESSAGES_FILE}`);
  } catch { /* file may not exist on first run */ }

  let messagesSaveTimer = null;
  function persistMessages() {
    clearTimeout(messagesSaveTimer);
    messagesSaveTimer = setTimeout(async () => {
      try {
        await fsMkdir(dirname(MESSAGES_FILE), { recursive: true });
        await fsWriteFile(MESSAGES_FILE, JSON.stringify(messagesHistory));
      } catch (err) {
        console.error("Failed to persist messages:", err.message);
      }
    }, 500);
  }

  function broadcastMessages() {
    const msgs = messagesHistory.slice(-MESSAGES_DEFAULT_LIMIT);
    broadcastRaw(messagesClients, `event: update\ndata: ${JSON.stringify({ messages: msgs, total: messagesHistory.length })}\n\n`);
  }

  function recordMessage(from, text, image) {
    if (!text && !image) return;
    // Dedupe: if the last entry is the same source + same text within 2s, skip.
    // This handles ctx.reply's Markdown-fallback double-send pattern and any
    // other place that tries the same payload twice in quick succession.
    const last = messagesHistory[messagesHistory.length - 1];
    const now = Date.now();
    if (last && last.from === from && last.text === text && now - last.ts < 2000) return;
    const entry = { from, text: text || "", ts: now };
    if (image) entry.image = image;
    messagesHistory.push(entry);
    while (messagesHistory.length > MESSAGES_MAX) messagesHistory.shift();
    broadcastMessages();
    persistMessages();
  }

  async function cleanupOldMessages() {
    const cutoff = Date.now() - MESSAGES_MAX_AGE_MS;
    const before = messagesHistory.length;

    // Collect image paths from messages we're about to remove
    const imagesToDelete = [];
    const remaining = [];
    for (const m of messagesHistory) {
      if (m.ts && m.ts < cutoff) {
        if (m.image) imagesToDelete.push(m.image);
      } else {
        remaining.push(m);
      }
    }

    if (remaining.length < before) {
      messagesHistory.length = 0;
      messagesHistory.push(...remaining);
      persistMessages();
      console.log(`🧹 Pruned ${before - remaining.length} messages older than 60 days`);
    }

    // Delete orphaned image files
    for (const imgPath of imagesToDelete) {
      try {
        const filename = imgPath.split("/").pop();
        await fsUnlink(join(TELEGRAM_IMAGES_DIR, filename));
      } catch { /* already gone */ }
    }

    // Also clean up any image files on disk not referenced by any message
    try {
      const files = await fsReaddir(TELEGRAM_IMAGES_DIR);
      const referencedImages = new Set(
        messagesHistory.filter((m) => m.image).map((m) => m.image.split("/").pop())
      );
      for (const file of files) {
        if (!referencedImages.has(file)) {
          const filePath = join(TELEGRAM_IMAGES_DIR, file);
          const st = await fsStat(filePath).catch(() => null);
          if (st && st.mtimeMs < cutoff) {
            await fsUnlink(filePath).catch(() => {});
          }
        }
      }
    } catch { /* dir may not exist yet */ }
  }

  // Run cleanup now and then daily.
  function startCleanup() {
    cleanupOldMessages();
    setInterval(cleanupOldMessages, 24 * 60 * 60 * 1000);
  }

  // ── Chat history helpers (dashapp-only) ────────────────
  let chatSaveTimer = null;
  function persistChat() {
    clearTimeout(chatSaveTimer);
    chatSaveTimer = setTimeout(async () => {
      try {
        await fsMkdir(dirname(CHAT_FILE), { recursive: true });
        await fsWriteFile(CHAT_FILE, JSON.stringify(chatHistory));
      } catch (err) {
        console.error("Failed to persist chat:", err.message);
      }
    }, 500);
  }

  function broadcastChat() {
    const msgs = chatHistory.slice(-CHAT_DEFAULT_LIMIT);
    broadcastRaw(chatClients, `event: update\ndata: ${JSON.stringify({ messages: msgs, total: chatHistory.length })}\n\n`);
  }

  function recordChat(from, text) {
    if (!text) return;
    const last = chatHistory[chatHistory.length - 1];
    const now = Date.now();
    if (last && last.from === from && last.text === text && now - last.ts < 2000) return;
    chatHistory.push({ from, text, ts: now });
    while (chatHistory.length > CHAT_MAX) chatHistory.shift();
    broadcastChat();
    persistChat();
  }

  // ── Conversation continuity ─────────────────────────────
  // Each codex run is a fresh process with no session to resume, so short-term memory
  // is the tail of the transcript we already keep for the dashapp. `/clear` writes a
  // cutoff rather than deleting anything — the UI history stays intact, the agent just
  // stops being shown what came before.
  const chatCutoffs = { telegram: 0, chat: 0 };

  try {
    Object.assign(chatCutoffs, JSON.parse(readFileSync(CUTOFFS_FILE, "utf-8")));
  } catch { /* no cutoffs set yet */ }

  /**
   * Recent turns for a channel: "telegram" (Telegram + voice) or "chat" (dashapp).
   *
   * Callers record Steve's message before handing it to the agent, so the last entry
   * is usually the message being answered right now. It is dropped here — it travels
   * as the current message and would otherwise appear twice.
   */
  function recentTurns(channel) {
    const store = channel === "chat" ? chatHistory : messagesHistory;
    const cutoff = chatCutoffs[channel] || 0;
    const turns = store.filter((m) => m.ts > cutoff);
    if (turns.length && turns[turns.length - 1].from === "user") turns.pop();
    return turns.slice(-40);
  }

  async function clearConversation() {
    const now = Date.now();
    chatCutoffs.telegram = now;
    chatCutoffs.chat = now;
    try {
      await fsMkdir(dirname(CUTOFFS_FILE), { recursive: true });
      await fsWriteFile(CUTOFFS_FILE, JSON.stringify(chatCutoffs));
    } catch (err) {
      console.error("Failed to persist chat cutoffs:", err.message);
    }
  }

  return {
    messages: messagesHistory,
    chat: chatHistory,
    messagesClients,
    chatClients,
    recordMessage,
    recordChat,
    recentTurns,
    clearConversation,
    startCleanup,
  };
}
