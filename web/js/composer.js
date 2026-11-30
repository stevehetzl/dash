// The two composers: the omnipresent Dash one (type or speak to Dash about the
// tab and file on screen; on the Telegram tab it sends through Telegram) and
// the Telegram tab's own. web/app.js imports this module for its listeners
// alone.
import { currentTab } from "./current-tab.js";
import { getActiveFile } from "./library.js";
import { foldSpeechResults, composeSpokenText } from "./speech-format.js";

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

// The results of one recognition event, from its resultIndex on.
function eventResults(e) {
  const out = [];
  for (let i = e.resultIndex; i < e.results.length; i++) {
    out.push({ transcript: e.results[i][0].transcript, isFinal: e.results[i].isFinal });
  }
  return out;
}

// ── Omnipresent Dash composer ──────────────────────────
(function setupDashComposer() {
  const micBtn = document.getElementById("dash-mic");
  const clearBtn = document.getElementById("dash-clear");
  const responseEl = document.getElementById("dash-response");
  const textEl = document.getElementById("dash-text");
  const sendBtn = document.getElementById("dash-send");

  let recognition = null;
  let listening = false;
  let canceled = false;
  let baseText = "";
  let finalTranscript = "";

  function clearComposer() {
    if (listening) cancelListening();
    responseEl.hidden = true;
    responseEl.textContent = "";
    responseEl.classList.remove("error");
    finalTranscript = "";
    baseText = "";
    textEl.value = "";
    updateClearVisibility();
    setTimeout(() => textEl.focus({ preventScroll: true }), 30);
  }

  function updateClearVisibility() {
    const hasText = textEl.value.trim().length > 0;
    const hasResponse = !responseEl.hidden && responseEl.textContent.length > 0;
    clearBtn.hidden = !(hasText || hasResponse);
  }

  function updateSendDisabled() {
    sendBtn.disabled = micBtn.classList.contains("busy");
  }

  function setBusy(busy) {
    micBtn.classList.toggle("busy", busy);
    updateSendDisabled();
  }

  async function sendMessage(text) {
    const msg = (text || "").trim();
    if (!msg) return;
    setBusy(true);
    responseEl.hidden = true;
    responseEl.textContent = "";
    responseEl.classList.remove("error");
    try {
      const useTelegram = currentTab === "telegram";
      const url = useTelegram ? "/api/telegram-message" : "/api/dash-chat";
      const body = useTelegram
        ? { text: msg }
        : { text: msg, activeFile: getActiveFile(), activeTab: currentTab };
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (!useTelegram) {
        responseEl.textContent = data.response || "(no response)";
        responseEl.hidden = false;
      }
      textEl.value = "";
      finalTranscript = "";
      baseText = "";
      updateClearVisibility();
    } catch (err) {
      responseEl.textContent = `Error: ${err.message}`;
      responseEl.classList.add("error");
      responseEl.hidden = false;
      updateClearVisibility();
    } finally {
      setBusy(false);
    }
  }

  function stopListening() {
    if (recognition && listening) {
      try { recognition.stop(); } catch {}
    }
  }

  function cancelListening() {
    canceled = true;
    stopListening();
  }

  function showCancel(show) {
    sendBtn.classList.toggle("listening", show);
    sendBtn.setAttribute("aria-label", show ? "Cancel listening" : "Send");
  }

  function startListening() {
    if (!SR) {
      responseEl.textContent = "Your browser doesn't support speech recognition. Type your message instead.";
      responseEl.classList.add("error");
      responseEl.hidden = false;
      updateClearVisibility();
      return;
    }
    canceled = false;
    baseText = textEl.value || "";
    finalTranscript = "";

    recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language || "en-US";

    recognition.onstart = () => {
      listening = true;
      micBtn.classList.add("listening");
      showCancel(true);
      textEl.disabled = true;
      updateSendDisabled();
    };
    recognition.onresult = (e) => {
      const folded = foldSpeechResults(finalTranscript, eventResults(e));
      finalTranscript = folded.finalTranscript;
      textEl.value = composeSpokenText(baseText, finalTranscript, folded.interim);
      updateClearVisibility();
    };
    recognition.onerror = (e) => {
      responseEl.textContent = `Mic error: ${e.error}`;
      responseEl.classList.add("error");
      responseEl.hidden = false;
      updateClearVisibility();
    };
    recognition.onend = () => {
      listening = false;
      micBtn.classList.remove("listening");
      showCancel(false);
      textEl.disabled = false;
      updateSendDisabled();
      if (canceled) {
        // Restore whatever was typed before listening began
        textEl.value = baseText;
        updateClearVisibility();
        finalTranscript = "";
        canceled = false;
        return;
      }
      const finalText = textEl.value.trim();
      if (finalText) {
        sendMessage(finalText);
      }
    };

    try {
      recognition.start();
    } catch (err) {
      responseEl.textContent = `Couldn't start mic: ${err.message}`;
      responseEl.classList.add("error");
      responseEl.hidden = false;
      updateClearVisibility();
    }
  }

  micBtn.addEventListener("click", () => {
    if (micBtn.classList.contains("busy")) return;
    if (listening) stopListening();
    else startListening();
  });
  clearBtn.addEventListener("click", clearComposer);
  sendBtn.addEventListener("click", () => {
    if (listening) cancelListening();
    else sendMessage(textEl.value);
  });
  textEl.addEventListener("input", () => {
    updateClearVisibility();
  });
  textEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      sendMessage(textEl.value);
    }
  });
})();

// ── Telegram tab composer ──────────────────────────────
(function setupTelegramComposer() {
  const textEl = document.getElementById("telegram-compose-text");
  const sendBtn = document.getElementById("telegram-compose-send");
  const micBtn = document.getElementById("telegram-compose-mic");
  if (!textEl || !sendBtn) return;

  let recognition = null;
  let listening = false;
  let canceled = false;
  let baseText = "";
  let finalTranscript = "";

  function autosize() {
    textEl.style.height = "auto";
    textEl.style.height = Math.min(textEl.scrollHeight, 8 * 16) + "px";
  }

  async function send() {
    const msg = textEl.value.trim();
    if (!msg) return;
    sendBtn.disabled = true;
    textEl.disabled = true;
    try {
      const res = await fetch("/api/telegram-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: msg }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      textEl.value = "";
      autosize();
    } catch (err) {
      alert(`Send failed: ${err.message}`);
    } finally {
      sendBtn.disabled = false;
      textEl.disabled = false;
      textEl.focus({ preventScroll: true });
    }
  }

  function showCancel(show) {
    sendBtn.classList.toggle("listening", show);
    sendBtn.setAttribute("aria-label", show ? "Cancel listening" : "Send via Telegram");
  }

  function stopListening() {
    if (recognition && listening) {
      try { recognition.stop(); } catch {}
    }
  }

  function cancelListening() {
    canceled = true;
    stopListening();
  }

  function startListening() {
    if (!SR) {
      alert("Your browser doesn't support speech recognition. Type your message instead.");
      return;
    }
    canceled = false;
    baseText = textEl.value || "";
    finalTranscript = "";

    recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language || "en-US";

    recognition.onstart = () => {
      listening = true;
      micBtn.classList.add("listening");
      showCancel(true);
      textEl.disabled = true;
    };
    recognition.onresult = (e) => {
      const folded = foldSpeechResults(finalTranscript, eventResults(e));
      finalTranscript = folded.finalTranscript;
      textEl.value = composeSpokenText(baseText, finalTranscript, folded.interim);
      autosize();
    };
    recognition.onerror = () => {};
    recognition.onend = () => {
      listening = false;
      micBtn.classList.remove("listening");
      showCancel(false);
      textEl.disabled = false;
      if (canceled) {
        textEl.value = baseText;
        autosize();
        finalTranscript = "";
        canceled = false;
        return;
      }
      const finalText = textEl.value.trim();
      if (finalText) send();
    };

    try {
      recognition.start();
    } catch {}
  }

  textEl.addEventListener("input", autosize);
  textEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  sendBtn.addEventListener("click", () => {
    if (listening) cancelListening();
    else send();
  });
  if (micBtn) {
    micBtn.addEventListener("click", () => {
      if (listening) stopListening();
      else startListening();
    });
  }
})();
