import { readFileSync, writeFileSync, unlinkSync, mkdtempSync } from "node:fs";
import { writeFile as fsWriteFile, mkdir as fsMkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { Telegraf, Telegram } from "telegraf";

import { createServices } from "./src/setup.js";
import { Agent } from "./src/agent.js";
import { createConversations } from "./src/conversations.js";
import { createDashServer } from "./src/server/index.js";

// ── Validate config ──────────────────────────────────────
const required = ["ALLOWED_USER_ID", "ONEDRIVE_PATH"];
for (const key of required) {
  if (!process.env[key]) {
    console.error(`Missing required env var: ${key}`);
    console.error(`Copy .env.example to .env and fill in your values.`);
    process.exit(1);
  }
}

const ALLOWED_USER_ID = parseInt(process.env.ALLOWED_USER_ID, 10);
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-4-6";
const TELEGRAM_ENABLED = process.env.TELEGRAM_ENABLED === "true";
// Photos sent over Telegram, kept for the dashapp's Messages tab.
const TELEGRAM_IMAGES_DIR = join(process.env.ONEDRIVE_PATH, "dashbook", "images", "telegram");

// ── Security: only allow YOUR messages ───────────────────
function setupBot(bot, agent, fileManager, conversations) {
  const { recordMessage, recentTurns, clearConversation } = conversations;

  bot.catch((err, ctx) => {
    console.error(`Bot error for ${ctx.updateType}:`, err.message);
    ctx.reply("Something went wrong, but I'm still running. Try again.").catch(() => {});
  });

  bot.use((ctx, next) => {
    if (ctx.from?.id !== ALLOWED_USER_ID) {
      console.log(
        `Blocked message from unauthorized user: ${ctx.from?.id} (${ctx.from?.username})`
      );
      return; // silently ignore
    }
    return next();
  });

  // ── Commands ─────────────────────────────────────────────
  bot.command("start", (ctx) => {
    ctx.reply(
      "Hey! I'm your personal assistant. Send me a message and I'll manage your files.\n\n" +
        "Examples:\n" +
        '• "Create a todo list for today in the General folder"\n' +
        '• "Log breakfast: Greek yogurt with blueberries and honey"\n' +
        '• "What files are in my notes?"\n' +
        '• "Read my todo list"\n\n' +
        "Commands:\n" +
        "/clear — Reset conversation history\n" +
        "/folders — Show top-level notes structure"
    );
  });

  bot.command("clear", async (ctx) => {
    await clearConversation();
    ctx.reply("Cleared — I won't refer back to anything before this.");
  });

  bot.command("sonnet", (ctx) => {
    ctx.reply("Dash uses the configured Codex model. Set CODEX_MODEL in config/.env to choose a specific one.");
  });

  bot.command("haiku", (ctx) => {
    ctx.reply("Dash uses the configured Codex model. Set CODEX_MODEL in config/.env to choose a specific one.");
  });

  bot.command("opus", (ctx) => {
    ctx.reply("Dash uses the configured Codex model. Set CODEX_MODEL in config/.env to choose a specific one.");
  });

  bot.command("folders", async (ctx) => {
    try {
      const overview = await fileManager.getFolderOverview(".", 2);
      ctx.reply(
        "📂 Your notes:\n\n" + overview.join("\n") || "Empty or inaccessible."
      );
    } catch (err) {
      ctx.reply(`Error listing folders: ${err.message}`);
    }
  });

  // ── Handle all text messages ─────────────────────────────
  bot.on("text", async (ctx) => {
    const userId = ctx.from.id;
    const message = ctx.message.text;

    // Log inbound user text. Outbound replies are captured automatically by
    // the bot.telegram.sendMessage patch further down — no need to record here.
    if (!message.startsWith("/")) recordMessage("user", message);

    // Show "typing" indicator while processing
    await ctx.sendChatAction("typing");

    try {
      const response = await agent.chat(userId, message, undefined, { history: recentTurns("telegram") });

      // Telegram has a 4096 char limit per message
      if (response.length <= 4096) {
        await ctx.reply(response, { parse_mode: "Markdown" }).catch(() => {
          // If Markdown parsing fails, send as plain text
          ctx.reply(response);
        });
      } else {
        // Split long responses
        const chunks = response.match(/[\s\S]{1,4000}/g) || [response];
        for (const chunk of chunks) {
          await ctx.reply(chunk);
        }
      }
    } catch (err) {
      console.error("Error processing message:", err);
      await ctx.reply(`Something went wrong: ${err.message}`);
    }
  });

  // ── Handle photo messages ────────────────────────────────
  bot.on("photo", async (ctx) => {
    const userId = ctx.from.id;

    await ctx.sendChatAction("typing");

    try {
      // Telegram sends multiple sizes — grab the largest one
      const photos = ctx.message.photo;
      const photo = photos[photos.length - 1];

      // Download the photo
      const fileLink = await ctx.telegram.getFileLink(photo.file_id);
      const res = await fetch(fileLink.href);
      const buffer = Buffer.from(await res.arrayBuffer());
      const base64 = buffer.toString("base64");

      // Save image to disk for dashapp display
      const imageFilename = `${Date.now()}.jpg`;
      await fsMkdir(TELEGRAM_IMAGES_DIR, { recursive: true });
      await fsWriteFile(join(TELEGRAM_IMAGES_DIR, imageFilename), buffer);

      // Build content blocks for Claude
      const content = [
        {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/jpeg",
            data: base64,
          },
        },
      ];

      // Store base64 so Claude can save it via save_image tool if asked
      fileManager.pendingImage = { base64, mimeType: "image/jpeg" };

      // Include caption if provided
      const caption = ctx.message.caption || "What do you see in this image?";
      content.push({ type: "text", text: `${caption}\n\n(If Steve wants this image saved, use the save_image tool — the image data is already stored, just provide the path.)` });

      // Record the user message with image
      recordMessage("user", caption !== "What do you see in this image?" ? caption : "", `/telegram-images/${imageFilename}`);

      const response = await agent.chat(userId, content, undefined, { history: recentTurns("telegram") });

      if (response.length <= 4096) {
        await ctx.reply(response, { parse_mode: "Markdown" }).catch(() => {
          ctx.reply(response);
        });
      } else {
        const chunks = response.match(/[\s\S]{1,4000}/g) || [response];
        for (const chunk of chunks) {
          await ctx.reply(chunk);
        }
      }
    } catch (err) {
      console.error("Error processing photo:", err);
      await ctx.reply(`Something went wrong processing the image: ${err.message}`);
    }
  });

  // ── Handle document/file messages ───────────────────────
  bot.on("document", async (ctx) => {
    const userId = ctx.from.id;
    const doc = ctx.message.document;

    await ctx.sendChatAction("typing");

    try {
      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const res = await fetch(fileLink.href);

      // Store raw document data so print_pending_document can access it
      const rawBuffer = Buffer.from(await res.clone().arrayBuffer());
      fileManager.pendingDocument = { buffer: rawBuffer, fileName: doc.file_name, mimeType: doc.mime_type };

      let text;
      if (doc.file_name?.endsWith(".pages")) {
        // Save to temp file, use Pages.app to export as plain text
        const tmp = mkdtempSync(join(tmpdir(), "dash-pages-"));
        const pagesPath = join(tmp, doc.file_name);
        const txtPath = join(tmp, "output.txt");
        writeFileSync(pagesPath, Buffer.from(await res.arrayBuffer()));

        const script = `
          tell application "Pages"
            activate
            open POSIX file "${pagesPath}"
            repeat 30 times
              try
                set docName to name of front document
                exit repeat
              end try
              delay 1
            end repeat
            export front document to POSIX file "${txtPath}" as unformatted text
            close front document saving no
          end tell
        `;
        await new Promise((resolve, reject) => {
          execFile("osascript", ["-e", script], { timeout: 60000 }, (err) => err ? reject(err) : resolve());
        });
        text = readFileSync(txtPath, "utf-8");
        // Clean up temp files
        try { unlinkSync(pagesPath); unlinkSync(txtPath); } catch {}
      } else {
        text = await res.text();
      }

      const caption = ctx.message.caption || "";
      const intro = caption
        ? `${caption}\n\nFile: ${doc.file_name}\n\n${text}`
        : `I'm sending you the contents of "${doc.file_name}":\n\n${text}`;

      const response = await agent.chat(userId, intro, undefined, { history: recentTurns("telegram") });

      if (response.length <= 4096) {
        await ctx.reply(response, { parse_mode: "Markdown" }).catch(() => ctx.reply(response));
      } else {
        const chunks = response.match(/[\s\S]{1,4000}/g) || [response];
        for (const chunk of chunks) {
          await ctx.reply(chunk);
        }
      }
    } catch (err) {
      console.error("Error processing document:", err);
      await ctx.reply(`Something went wrong processing the file: ${err.message}`);
    }
  });

  // ── Handle voice messages ────────────────────────────────
  bot.on("voice", async (ctx) => {
    await ctx.reply(
      "I can't process voice messages directly yet. " +
        "Use Telegram's speech-to-text (hold the voice message and tap the text option) " +
        "and send it as text instead!"
    );
  });
}

// ── Graceful shutdown ────────────────────────────────────
const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN || "unused", {
  handlerTimeout: 300_000, // 5 minutes for long-running tasks
});
process.once("SIGINT", () => { if (TELEGRAM_ENABLED) bot.stop("SIGINT"); process.exit(0); });
process.once("SIGTERM", () => { if (TELEGRAM_ENABLED) bot.stop("SIGTERM"); process.exit(0); });
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err.message);
});
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection:", err.message || err);
});

// ── Launch ───────────────────────────────────────────────
const services = await createServices();

console.log("🤖 Bot starting...");
console.log(`   OneDrive path: ${process.env.ONEDRIVE_PATH}`);
console.log(`   LLM model: ${process.env.CODEX_MODEL || CLAUDE_MODEL}`);
console.log(`   Google APIs: ${process.env.GOOGLE_CREDENTIALS_PATH ? "enabled" : "disabled (no GOOGLE_CREDENTIALS_PATH)"}`);
console.log(`   Allowed user: ${ALLOWED_USER_ID}`);

const agent = new Agent(services.fileManager, services, CLAUDE_MODEL);

console.log("   Loading tools...");
await agent.init();

// ── Message history ─────────────────────────────────────
// Telegram + voice and the dashapp-only chat; see src/conversations.js.
const conversations = createConversations({ onedrivePath: process.env.ONEDRIVE_PATH });
conversations.startCleanup();

if (TELEGRAM_ENABLED) setupBot(bot, agent, services.fileManager, conversations);

// ── Deliver message ─────────────────────────────────────
// Central function for delivering Dash's outbound messages. Records to
// history (which handles SSE broadcast + push notification) and optionally
// forwards to Telegram when enabled.
function deliverMessage(text) {
  if (!text || typeof text !== "string") return Promise.resolve();
  conversations.recordMessage("dash", text);
  if (TELEGRAM_ENABLED) {
    return bot.telegram.sendMessage(ALLOWED_USER_ID, text, { parse_mode: "Markdown" })
      .catch(() => bot.telegram.sendMessage(ALLOWED_USER_ID, text));
  }
  return Promise.resolve();
}

// When Telegram is enabled, also patch prototype so ctx.reply and any other
// sendMessage calls are mirrored into the messages tab.
if (TELEGRAM_ENABLED) {
  const _origSendMessage = Telegram.prototype.sendMessage;
  Telegram.prototype.sendMessage = function (chatId, text, ...rest) {
    try {
      if (Number(chatId) === ALLOWED_USER_ID && typeof text === "string") {
        conversations.recordMessage("dash", text);
      }
    } catch { /* never block sending on logging failure */ }
    return _origSendMessage.call(this, chatId, text, ...rest);
  };
}

// ── HTTP server: dashapp + voice (src/server/) ──────────
// Binds 0.0.0.0; loopback callers are trusted, anyone else must send
// DASH_HTTP_TOKEN in X-Dash-Token (see src/server/http.js).
const VOICE_PORT = parseInt(process.env.VOICE_PORT || "3001", 10);

const dashServer = createDashServer({
  rootDir: fileURLToPath(new URL(".", import.meta.url)),
  onedrivePath: process.env.ONEDRIVE_PATH,
  httpToken: process.env.DASH_HTTP_TOKEN || "",
  anthropicAdminKey: process.env.ANTHROPIC_ADMIN_KEY,
  services,
  agent,
  userId: ALLOWED_USER_ID,
  deliver: deliverMessage,
  conversations,
});
dashServer.start(VOICE_PORT, "0.0.0.0", () => {
  console.log(`   🎤 Voice endpoint listening on 0.0.0.0:${VOICE_PORT}`);
});

agent.startBackgroundTasks({ userId: ALLOWED_USER_ID, bot, deliver: deliverMessage }).catch((err) => {
  console.error("  ❌ Failed to start background tasks:", err.message);
});

// Retry Telegram connection in case network isn't ready after reboot
async function launchBot() {
  for (let attempt = 1; ; attempt++) {
    try {
      bot.botInfo = await bot.telegram.getMe();
      console.log("   ✅ Bot is running! Send a message on Telegram to get started.");
      await bot.telegram.deleteWebhook({ drop_pending_updates: true });
      bot.startPolling();
      return;
    } catch (err) {
      if (attempt >= 10) {
        console.error(`   ❌ Telegram launch failed after ${attempt} attempts: ${err.message}`);
        process.exit(1);
      }
      console.error(`   ⚠️ Telegram launch attempt ${attempt} failed (${err.message}), retrying in 5s...`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}
if (TELEGRAM_ENABLED) {
  launchBot();
} else {
  console.log("   📱 Telegram disabled — dashapp is primary interface");
}
