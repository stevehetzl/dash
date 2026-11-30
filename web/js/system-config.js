// The System tab: the system jobs' config, edited as a form, saved, and the bot
// restarted to pick it up. setTab in web/js/nav.js
// calls loadSystemConfig the first time the tab opens.
import { escapeHtml } from "./format.js";
import { setStatus } from "./status.js";
import { cloneSystemConfig, renderSystemJob, parseSystemValue } from "./system-config-format.js";

const systemListEl = document.getElementById("system-list");
const systemCountEl = document.getElementById("system-count");
const systemStatusEl = document.getElementById("system-status");
const systemPathEl = document.getElementById("system-path");
const systemReloadBtn = document.getElementById("system-reload-btn");
const systemSaveBtn = document.getElementById("system-save-btn");
const systemRestartBtn = document.getElementById("system-restart-btn");
let systemConfig = null;
// Live binding: setTab reads it to load only once.
export let systemLoaded = false;
let systemDirty = false;

function setSystemStatus(text, cls) {
  systemStatusEl.textContent = text || "";
  systemStatusEl.className = "system-status" + (cls ? " " + cls : "");
}

function refreshSystemButtons() {
  const hasInvalid = !!systemListEl.querySelector(".invalid");
  systemSaveBtn.disabled = !systemDirty || hasInvalid;
}

function setSystemDirty(dirty) {
  systemDirty = dirty;
  refreshSystemButtons();
  if (dirty) setSystemStatus("unsaved changes", "warn");
}

function renderSystemConfig(data) {
  systemConfig = cloneSystemConfig(data.config || { jobs: {} });
  const jobs = systemConfig.jobs || {};
  const names = Object.keys(jobs).sort();
  systemLoaded = true;
  systemDirty = false;
  systemCountEl.textContent = names.length ? `${names.length} job${names.length === 1 ? "" : "s"}` : "";
  systemPathEl.textContent = data.path ? data.path : "";

  if (names.length === 0) {
    systemListEl.innerHTML = `<div class="empty">No system jobs configured.</div>`;
    refreshSystemButtons();
    return;
  }

  systemListEl.innerHTML = names.map((name) => renderSystemJob(name, jobs[name])).join("");

  systemListEl.querySelectorAll("[data-system-input]").forEach((input) => {
    const eventName = input.type === "checkbox" ? "change" : "input";
    input.addEventListener(eventName, () => updateSystemInput(input));
  });
  setSystemStatus("loaded", "ok");
  refreshSystemButtons();
}

function updateSystemInput(input) {
  if (!systemConfig) return;
  const jobName = input.dataset.job;
  const key = input.dataset.key;
  const type = input.dataset.type;
  const field = input.closest(".system-field");
  let value;

  try {
    value = parseSystemValue(type, input);
    field?.classList.remove("invalid");
  } catch {
    field?.classList.add("invalid");
    systemDirty = true;
    refreshSystemButtons();
    setSystemStatus(type === "json" ? "invalid JSON" : "invalid value", "err");
    return;
  }

  if (!systemConfig.jobs || typeof systemConfig.jobs !== "object") systemConfig.jobs = {};
  if (!systemConfig.jobs[jobName] || typeof systemConfig.jobs[jobName] !== "object") systemConfig.jobs[jobName] = {};
  systemConfig.jobs[jobName][key] = value;
  setSystemDirty(true);
}

export async function loadSystemConfig() {
  systemListEl.innerHTML = `<div class="empty">Loading…</div>`;
  setSystemStatus("loading", "");
  try {
    const res = await fetch("/api/system/jobs-config", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    renderSystemConfig(data);
  } catch (err) {
    systemLoaded = false;
    systemListEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
    setSystemStatus("load failed", "err");
  }
}

async function saveSystemConfig() {
  if (!systemConfig) return false;
  if (systemListEl.querySelector(".invalid")) {
    setSystemStatus("fix invalid values", "err");
    return false;
  }
  systemSaveBtn.disabled = true;
  setSystemStatus("saving", "");
  try {
    const res = await fetch("/api/system/jobs-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: systemConfig }),
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const body = await res.json(); if (body.error) msg = body.error; } catch {}
      throw new Error(msg);
    }
    const data = await res.json();
    renderSystemConfig(data);
    setSystemStatus("saved", "ok");
    return true;
  } catch (err) {
    setSystemStatus("save failed", "err");
    alert("Save failed: " + err.message);
    refreshSystemButtons();
    return false;
  }
}

async function restartSystem() {
  if (systemDirty) {
    const saved = await saveSystemConfig();
    if (!saved) return;
  }
  systemRestartBtn.disabled = true;
  setSystemStatus("restarting", "warn");
  try {
    const res = await fetch("/api/system/restart", { method: "POST" });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const body = await res.json(); if (body.error) msg = body.error; } catch {}
      throw new Error(msg);
    }
    setStatus("restarting…", "error");
    setSystemStatus("restart requested", "ok");
    setTimeout(() => loadSystemConfig().catch(() => {}), 8000);
  } catch (err) {
    setSystemStatus("restart failed", "err");
    alert("Restart failed: " + err.message);
  } finally {
    setTimeout(() => { systemRestartBtn.disabled = false; }, 2500);
  }
}

systemReloadBtn.addEventListener("click", loadSystemConfig);
systemSaveBtn.addEventListener("click", saveSystemConfig);
systemRestartBtn.addEventListener("click", restartSystem);
