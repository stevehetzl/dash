// Voice commands from the room listener, the phone, and the legacy /voice path.
// `/sync` on the end means the caller waits for a spoken reply; otherwise the
// answer is spoken through the TTS server.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { llmOneShot } from "../../llm/one-shot.js";

const CANCEL_PHRASES = /\b(forget (about )?it|cancel|don'?t worry about it|never ?mind|stop|disregard( that)?|ignore that|skip it)\s*\.?$/i;

export function createVoiceArea({ agent, userId, deliver, conversations, onedrivePath }) {
  function readConfig() {
    try {
      const configPath = join(onedrivePath, "dashbook", "dash", "config", "CONFIG.json");
      return JSON.parse(readFileSync(configPath, "utf-8"));
    } catch {
      return { silent_phone: false, silent_room: false };
    }
  }

  async function getTtsText(fullResponse) {
    const text = await llmOneShot({
      user: `Summarize this response in one very brief spoken sentence (max 12 words, no markdown, no punctuation at end): ${fullResponse}`,
      model: "haiku",
      maxTokens: 60,
      source: "tts",
    });
    return text.trim();
  }

  function speak(text, room, ttsUrl) {
    const url = ttsUrl || "http://127.0.0.1:3002/tts";
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, room }),
    }).catch((err) => console.error("TTS error:", err.message));
  }

  // kind: "phone" (/phone-voice), "room" (/room-voice) or "legacy" (/voice).
  function voice(kind) {
    return (req, res) => {
      const sync = req.url.endsWith("/sync");

      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", async () => {
        if (res.headersSent) return;

        let parsed;
        try {
          parsed = JSON.parse(body);
        } catch {
          res.writeHead(400).end("Invalid JSON");
          return;
        }

        const { text, room, silent, tts_url: ttsUrl } = parsed;
        if (!text) { res.writeHead(200).end(""); return; }

        if (CANCEL_PHRASES.test(text.trim())) {
          console.log(`🎤 Voice command cancelled [${room}]: "${text}"`);
          res.writeHead(200).end("");
          return;
        }

        const voiceSource = kind === "phone" ? "phone" : kind === "room" ? "room" : (sync || ttsUrl) ? "phone" : "room";
        const config = readConfig();
        const silentMode = config[`silent_${voiceSource}`] || silent;
        console.log(`🎤 Voice command [${voiceSource}/${room}]: "${text}"`);
        conversations.recordMessage("user", text);

        // In silent mode, always respond immediately — process async
        if (!sync || silentMode) res.writeHead(200).end(sync ? "" : "ok");

        try {
          const response = await agent.chat(userId, `[voice_source: ${voiceSource}] ${text}`, undefined, { history: conversations.recentTurns("telegram") });

          // Re-read config — the agent may have toggled silent mode during this request
          const updatedConfig = readConfig();
          const nowSilent = updatedConfig[`silent_${voiceSource}`] || silent;

          const wantsMessage = /telegram|send me|message me|text me/i.test(text);

          // In silent mode or explicit message request, deliver to messages
          if (wantsMessage || nowSilent) {
            await deliver(response);
          }

          if (sync && !res.headersSent) {
            if (nowSilent || wantsMessage) {
              // Silent was toggled on during this request — close the connection
              res.writeHead(200, { "Content-Type": "text/plain" }).end("");
            } else {
              const ttsText = await getTtsText(response);
              res.writeHead(200, { "Content-Type": "text/plain" }).end(ttsText);
            }
          } else if (!nowSilent && !silent && !wantsMessage) {
            getTtsText(response).then((t) => speak(t, room, ttsUrl)).catch((err) => console.error("TTS error:", err.message));
          }
        } catch (err) {
          console.error("Voice endpoint error:", err.message);
          const errConfig = readConfig();
          const errSilent = errConfig[`silent_${voiceSource}`] || silent;
          if (sync && !res.headersSent) {
            res.writeHead(errSilent ? 200 : 500).end(errSilent ? "" : "Something went wrong. Check messages.");
          } else if (!errSilent) {
            speak("Sorry, something went wrong. Check messages for details.", room, ttsUrl);
          }
          deliver(`⚠️ Voice command failed\n\nCommand: "${text}"\nError: ${err.message}`)
            .catch(() => {});
        }
      });
    };
  }

  return {
    routes: [
      { method: "POST", prefix: "/phone-voice", name: "voice.phone", handler: voice("phone") },
      { method: "POST", prefix: "/room-voice", name: "voice.room", handler: voice("room") },
      // Legacy /voice endpoint support
      { method: "POST", prefix: "/voice", name: "voice.legacy", handler: voice("legacy") },
    ],
  };
}
