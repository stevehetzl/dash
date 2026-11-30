// Dash dashapp — jobs/system config UI with SSE live updates.
//
// The entry module (web/index.html loads it as type="module"). Being split
// into web/js/ an area at a time: shared helpers and areas already moved are
// imported here; everything else still lives below.
import { escapeHtml, attrEscape, encodePath } from "./js/format.js";
import { DAY_ORDER, timeToMinutes, formatTime, formatDays, todayLocalISO } from "./js/time.js";
import { currentTab, setCurrentTab } from "./js/current-tab.js";
import { routeSegments } from "./js/route.js";
import { loadCalendar } from "./js/calendar.js";
import { loadFinances } from "./js/finances.js";
import { loadApiUsage } from "./js/api-usage.js";
import { createMessageFeed } from "./js/message-feed.js";
import { fitTableToViewport } from "./js/nutrient-table.js";
import { groupsLoaded, loadGroups } from "./js/food-groups.js";
import { SAVED_GROUPS_ENABLED, loadLogs, logsLoaded } from "./js/meal-log.js";
import "./js/food-drag.js";
import { loadTimeline, timelineLoadedDate } from "./js/planner.js";
import { loadReview, reviewDate } from "./js/planner-review.js";
import { loadEmailTab } from "./js/email.js";
import { connectRemindersStream, startRemindersPolling, stopRemindersPolling } from "./js/reminders.js";
import {
  connectLibraryStream, currentLibraryPath, getActiveFile, loadLibraryItems, updateMdFooterVisible,
} from "./js/library.js";
import { loadHealth } from "./js/health.js";
import { loadNutrition } from "./js/nutrition.js";

// Disable browser scroll restoration so deep-linking to #messages doesn't
// fight our scroll-to-bottom logic on reload.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

if (window.marked) marked.setOptions({ breaks: true });

const statusEl = document.getElementById("status");
const listEl = document.getElementById("jobs-list");
const countEl = document.getElementById("jobs-count");
const hideInactiveEl = document.getElementById("jobs-hide-inactive");
const addJobBtn = document.getElementById("add-job-btn");

let jobsById = {};
let activePromptEdit = null; // { el, jobId, isDirty, cancel, save }
let lastJobsConfig = null;

// "Hide inactive" toggle — persisted in localStorage, defaults to true.
let hideInactiveJobs = (() => {
  const stored = localStorage.getItem("jobs-hide-inactive");
  return stored === null ? true : stored === "true";
})();
if (hideInactiveEl) {
  hideInactiveEl.checked = hideInactiveJobs;
  hideInactiveEl.addEventListener("change", () => {
    hideInactiveJobs = hideInactiveEl.checked;
    try { localStorage.setItem("jobs-hide-inactive", String(hideInactiveJobs)); } catch {}
    if (lastJobsConfig) render(lastJobsConfig);
  });
}

// Intercept clicks into a different job while a prompt edit is open.
// No changes → silently cancel. Dirty → confirm() before discarding.
listEl.addEventListener("click", (e) => {
  if (!activePromptEdit) return;
  const clickedJob = e.target.closest(".job");
  if (!clickedJob) return;
  if (clickedJob.contains(activePromptEdit.el)) return; // click inside active job
  if (activePromptEdit.isDirty()) {
    if (!confirm("Discard unsaved changes to this job?")) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
  }
  activePromptEdit.cancel();
}, true);

function setStatus(text, cls) {
  statusEl.textContent = text;
  statusEl.className = "status" + (cls ? " " + cls : "");
}

async function updateJob(id, fields) {
  const res = await fetch("/api/jobs/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...fields }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

function renderJob(job) {
  const tags = [];
  tags.push(`<span class="tag ${job.type} editable" data-field="type" data-job-id="${job.id}">${job.type}</span>`);

  if (job.type === "recurring") {
    const days = formatDays(job.days);
    tags.push(`<span class="tag day editable" data-field="days" data-job-id="${job.id}">${days || "daily"}</span>`);
  } else if (job.type === "once") {
    tags.push(`<span class="tag day editable" data-field="date" data-job-id="${job.id}">${job.date || ""}</span>`);
  } else if (job.type === "monthly") {
    tags.push(`<span class="tag day editable" data-field="day_of_month" data-job-id="${job.id}">day ${job.day_of_month ?? ""}</span>`);
  }

  const enabled = job.enabled !== false;
  return `
    <div class="job${enabled ? "" : " disabled"}" data-id="${job.id}">
      <label class="job-toggle" title="${enabled ? "Disable" : "Enable"} job">
        <input type="checkbox" data-job-id="${job.id}" ${enabled ? "checked" : ""} />
      </label>
      <div class="job-time editable" data-field="time" data-job-id="${job.id}" title="Click to edit">${formatTime(job.time)}</div>
      <div class="job-body">
        <div class="job-meta">${tags.join("")}</div>
        <div class="job-prompt" data-prompt-id="${job.id}" title="Click to edit"></div>
      </div>
      <button class="job-delete" data-job-id="${job.id}" title="Delete job">&times;</button>
    </div>
  `;
}

function render(config) {
  lastJobsConfig = config;
  const jobs = (config && config.jobs) || [];
  countEl.textContent = jobs.length ? `${jobs.length} job${jobs.length === 1 ? "" : "s"}` : "";

  const visibleJobs = hideInactiveJobs ? jobs.filter((j) => j.enabled !== false) : jobs;

  if (jobs.length === 0) {
    listEl.innerHTML = `<div class="empty">No jobs.</div>`;
    return;
  }

  if (visibleJobs.length === 0) {
    listEl.innerHTML = `<div class="empty">No active jobs. Uncheck "Hide inactive" to see all.</div>`;
    jobsById = {};
    jobs.forEach((j) => (jobsById[j.id] = j));
    return;
  }

  const sorted = [...visibleJobs].sort((a, b) => timeToMinutes(a.time) - timeToMinutes(b.time));
  jobsById = {};
  jobs.forEach((j) => (jobsById[j.id] = j));
  listEl.innerHTML = sorted.map(renderJob).join("");

  // Set prompt textContent (avoid HTML injection from the JSON file)
  const promptEls = listEl.querySelectorAll(".job-prompt");
  sorted.forEach((job, i) => {
    promptEls[i].textContent = (job.prompt || "").trim();
  });

  // Wire up click-to-edit on prompts
  listEl.querySelectorAll('.job-prompt[data-prompt-id]').forEach((el) => {
    el.addEventListener("click", () => {
      if (el.querySelector("textarea")) return; // already editing
      const id = el.dataset.promptId;
      const original = el.textContent;
      const wrapper = document.createElement("div");
      wrapper.className = "job-prompt-edit-wrap";
      const ta = document.createElement("textarea");
      ta.className = "job-prompt-edit";
      ta.value = original;
      const btns = document.createElement("div");
      btns.className = "job-prompt-edit-btns";
      btns.innerHTML = '<button class="job-prompt-save">Save</button><button class="job-prompt-cancel">Cancel</button>';
      wrapper.appendChild(ta);
      wrapper.appendChild(btns);
      el.textContent = "";
      el.appendChild(wrapper);
      ta.rows = 1;
      function autosizeEdit() { ta.style.height = "0"; ta.style.height = ta.scrollHeight + "px"; }
      autosizeEdit();
      ta.addEventListener("input", autosizeEdit);
      ta.focus();

      function cancel() {
        el.textContent = original;
        if (activePromptEdit && activePromptEdit.el === el) activePromptEdit = null;
      }

      async function save() {
        const newVal = ta.value.trim();
        if (newVal === original.trim() || !newVal) { cancel(); return; }
        try {
          const res = await fetch("/api/jobs/update-prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, prompt: newVal }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          el.textContent = newVal;
        } catch (err) {
          console.error("Failed to update prompt", err);
          cancel();
          return;
        }
        if (activePromptEdit && activePromptEdit.el === el) activePromptEdit = null;
      }

      activePromptEdit = {
        el,
        jobId: id,
        isDirty: () => ta.value.trim() !== original.trim(),
        cancel,
        save,
      };

      btns.querySelector(".job-prompt-save").addEventListener("click", (e) => { e.stopPropagation(); save(); });
      btns.querySelector(".job-prompt-cancel").addEventListener("click", (e) => { e.stopPropagation(); cancel(); });
      ta.addEventListener("keydown", (e) => {
        if (e.key === "Escape") cancel();
      });
    });
  });

  // Wire up enable/disable toggles
  listEl.querySelectorAll('input[data-job-id]').forEach((cb) => {
    cb.addEventListener("change", async (e) => {
      const id = e.target.dataset.jobId;
      const enabled = e.target.checked;
      try {
        const res = await fetch("/api/jobs/toggle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, enabled }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } catch (err) {
        console.error("Failed to toggle job", err);
        e.target.checked = !enabled; // revert on failure
      }
    });
  });

  // Wire up editable time
  listEl.querySelectorAll('.job-time.editable').forEach((el) => {
    el.addEventListener("click", () => {
      if (el.querySelector("input")) return;
      const id = el.dataset.jobId;
      const job = jobsById[id];
      const originalText = el.textContent;
      const input = document.createElement("input");
      input.type = "time";
      input.className = "job-field-edit";
      input.value = job.time || "";
      el.textContent = "";
      el.appendChild(input);
      input.focus();
      let done = false;
      async function save() {
        if (done) return;
        done = true;
        const val = input.value;
        if (!val || val === job.time) { el.textContent = originalText; return; }
        try {
          await updateJob(id, { time: val });
          job.time = val;
          el.textContent = formatTime(val);
        } catch (err) { console.error("Failed to update time", err); el.textContent = originalText; }
      }
      function cancel() {
        if (done) return;
        done = true;
        el.textContent = originalText;
      }
      input.addEventListener("blur", save);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Escape") cancel();
        else if (e.key === "Enter") input.blur();
      });
    });
  });

  // Wire up editable type tags
  listEl.querySelectorAll('.tag.editable[data-field="type"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (el.querySelector("select")) return;
      const id = el.dataset.jobId;
      const job = jobsById[id];
      const originalHTML = el.innerHTML;
      const sel = document.createElement("select");
      sel.className = "job-field-edit";
      ["once", "recurring", "monthly"].forEach((v) => {
        const opt = document.createElement("option");
        opt.value = v; opt.textContent = v;
        if (v === job.type) opt.selected = true;
        sel.appendChild(opt);
      });
      el.textContent = "";
      el.appendChild(sel);
      sel.focus();
      async function save() {
        const val = sel.value;
        if (val === job.type) { el.innerHTML = originalHTML; return; }
        try {
          const fields = { type: val };
          if (val === "recurring") { fields.date = null; fields.day_of_month = null; }
          else if (val === "once") { fields.days = null; fields.day_of_month = null; }
          else if (val === "monthly") { fields.days = null; fields.date = null; }
          await updateJob(id, fields);
        } catch (err) { console.error("Failed to update type", err); el.innerHTML = originalHTML; }
      }
      sel.addEventListener("change", save);
      sel.addEventListener("blur", () => { if (el.contains(sel)) el.innerHTML = originalHTML; });
      sel.addEventListener("keydown", (e) => { if (e.key === "Escape") el.innerHTML = originalHTML; });
    });
  });

  // Wire up editable days (recurring)
  listEl.querySelectorAll('.tag.editable[data-field="days"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (el.querySelector(".days-picker")) return;
      const id = el.dataset.jobId;
      const job = jobsById[id];
      const originalHTML = el.innerHTML;
      const currentDays = new Set(job.days || []);
      const picker = document.createElement("div");
      picker.className = "days-picker";
      DAY_ORDER.forEach((d) => {
        const label = document.createElement("label");
        label.className = "day-check" + (currentDays.has(d) ? " checked" : "");
        label.textContent = d;
        const cb = document.createElement("input");
        cb.type = "checkbox"; cb.value = d; cb.checked = currentDays.has(d);
        cb.addEventListener("change", () => label.classList.toggle("checked", cb.checked));
        label.prepend(cb);
        picker.appendChild(label);
      });
      const btns = document.createElement("div");
      btns.className = "job-prompt-edit-btns";
      btns.innerHTML = '<button class="job-prompt-save">Save</button><button class="job-prompt-cancel">Cancel</button>';
      el.textContent = "";
      el.appendChild(picker);
      el.appendChild(btns);
      function cancel() { el.innerHTML = originalHTML; }
      async function save() {
        const selected = [...picker.querySelectorAll("input:checked")].map((c) => c.value);
        const newDays = selected.length === 7 ? [] : selected;
        try {
          await updateJob(id, { days: newDays });
          job.days = newDays;
          el.innerHTML = formatDays(newDays) || "daily";
        } catch (err) { console.error("Failed to update days", err); cancel(); }
      }
      btns.querySelector(".job-prompt-save").addEventListener("click", (ev) => { ev.stopPropagation(); save(); });
      btns.querySelector(".job-prompt-cancel").addEventListener("click", (ev) => { ev.stopPropagation(); cancel(); });
    });
  });

  // Wire up editable date (once)
  listEl.querySelectorAll('.tag.editable[data-field="date"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (el.querySelector("input")) return;
      const id = el.dataset.jobId;
      const job = jobsById[id];
      const originalText = el.textContent;
      const input = document.createElement("input");
      input.type = "date";
      input.className = "job-field-edit";
      input.value = job.date || "";
      el.textContent = "";
      el.appendChild(input);
      input.focus();
      async function save() {
        const val = input.value;
        if (!val || val === job.date) { el.textContent = originalText; return; }
        try { await updateJob(id, { date: val }); }
        catch (err) { console.error("Failed to update date", err); el.textContent = originalText; }
      }
      input.addEventListener("change", save);
      input.addEventListener("blur", save);
      input.addEventListener("keydown", (e2) => { if (e2.key === "Escape") el.textContent = originalText; });
    });
  });

  // Wire up editable day_of_month (monthly)
  listEl.querySelectorAll('.tag.editable[data-field="day_of_month"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (el.querySelector("input")) return;
      const id = el.dataset.jobId;
      const job = jobsById[id];
      const originalText = el.textContent;
      const input = document.createElement("input");
      input.type = "number"; input.min = 1; input.max = 28;
      input.className = "job-field-edit";
      input.value = job.day_of_month ?? "";
      el.textContent = "";
      el.appendChild(input);
      input.focus();
      async function save() {
        const val = parseInt(input.value, 10);
        if (!val || val === job.day_of_month) { el.textContent = originalText; return; }
        try { await updateJob(id, { day_of_month: val }); }
        catch (err) { console.error("Failed to update day_of_month", err); el.textContent = originalText; }
      }
      input.addEventListener("change", save);
      input.addEventListener("blur", save);
      input.addEventListener("keydown", (e2) => { if (e2.key === "Escape") el.textContent = originalText; });
    });
  });

  // Wire up delete buttons
  listEl.querySelectorAll('.job-delete').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.jobId;
      const job = jobsById[id];
      const preview = (job?.prompt || "").slice(0, 40);
      if (!confirm(`Delete job "${preview}…"?`)) return;
      try {
        const res = await fetch("/api/jobs/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } catch (err) {
        console.error("Failed to delete job", err);
      }
    });
  });
}

// New job form
addJobBtn.addEventListener("click", () => {
  const existingForm = document.getElementById("new-job-form");
  if (existingForm) {
    existingForm.remove();
    addJobBtn.textContent = "+ New";
    addJobBtn.setAttribute("aria-label", "Add job");
    addJobBtn.classList.remove("is-cancel");
    return;
  }

  const form = document.createElement("div");
  form.id = "new-job-form";
  form.className = "new-job-form";
  form.innerHTML = `
    <div class="new-job-row">
      <label>Type
        <select name="type">
          <option value="recurring" selected>recurring</option>
          <option value="once">once</option>
          <option value="monthly">monthly</option>
        </select>
      </label>
      <label>Time <input type="time" name="time" required /></label>
    </div>
    <div class="new-job-row new-job-schedule" id="new-job-schedule"></div>
    <textarea name="prompt" class="job-prompt-edit" rows="2" placeholder="What should Dash do?"></textarea>
    <div class="job-prompt-edit-btns">
      <button class="job-prompt-save" id="new-job-save">Create</button>
      <button class="job-prompt-cancel" id="new-job-cancel">Cancel</button>
    </div>
  `;
  listEl.parentNode.insertBefore(form, listEl);
  addJobBtn.textContent = "Cancel";
  addJobBtn.setAttribute("aria-label", "Cancel new job");
  addJobBtn.classList.add("is-cancel");

  function closeForm() {
    form.remove();
    addJobBtn.textContent = "+ New";
    addJobBtn.setAttribute("aria-label", "Add job");
    addJobBtn.classList.remove("is-cancel");
  }

  const typeSelect = form.querySelector('[name="type"]');
  const scheduleEl = form.querySelector("#new-job-schedule");

  function renderSchedule() {
    const type = typeSelect.value;
    if (type === "recurring") {
      scheduleEl.innerHTML = DAY_ORDER.map((d) =>
        `<label class="day-check"><input type="checkbox" name="day" value="${d}" />${d}</label>`
      ).join("");
      scheduleEl.querySelectorAll(".day-check").forEach((label) => {
        const cb = label.querySelector("input");
        cb.addEventListener("change", () => label.classList.toggle("checked", cb.checked));
      });
    } else if (type === "once") {
      scheduleEl.innerHTML = `<label>Date <input type="date" name="date" required /></label>`;
    } else if (type === "monthly") {
      scheduleEl.innerHTML = `<label>Day of month <input type="number" name="day_of_month" min="1" max="28" required /></label>`;
    }
  }
  typeSelect.addEventListener("change", renderSchedule);
  renderSchedule();

  form.querySelector("#new-job-cancel").addEventListener("click", closeForm);
  form.querySelector("#new-job-save").addEventListener("click", async () => {
    const type = typeSelect.value;
    const time = form.querySelector('[name="time"]').value;
    const prompt = form.querySelector('[name="prompt"]').value.trim();
    if (!time || !prompt) return;
    const payload = { type, time, prompt };
    if (type === "recurring") {
      const days = [...form.querySelectorAll('[name="day"]:checked')].map((c) => c.value);
      if (days.length > 0 && days.length < 7) payload.days = days;
    } else if (type === "once") {
      payload.date = form.querySelector('[name="date"]').value;
      if (!payload.date) return;
    } else if (type === "monthly") {
      payload.day_of_month = parseInt(form.querySelector('[name="day_of_month"]').value, 10);
      if (!payload.day_of_month) return;
    }
    try {
      const res = await fetch("/api/jobs/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      closeForm();
    } catch (err) {
      console.error("Failed to create job", err);
    }
  });
});

// Initial fetch + SSE
async function loadInitial() {
  try {
    const res = await fetch("/api/jobs", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    render(data);
  } catch (err) {
    listEl.innerHTML = `<div class="empty">Failed to load: ${err.message}</div>`;
    setStatus("offline", "error");
  }
}

function connectStream() {
  const es = new EventSource("/api/jobs/stream");

  es.addEventListener("open", () => setStatus("live", "live"));
  es.addEventListener("update", (e) => {
    try {
      render(JSON.parse(e.data));
      setStatus("live", "live");
    } catch (err) {
      console.error("Failed to parse update", err);
    }
  });
  es.addEventListener("error", () => {
    setStatus("reconnecting…", "error");
    // EventSource auto-reconnects; nothing else to do.
  });
}

loadInitial().then(connectStream);

// ── System jobs config ─────────────────────────────────
const systemListEl = document.getElementById("system-list");
const systemCountEl = document.getElementById("system-count");
const systemStatusEl = document.getElementById("system-status");
const systemPathEl = document.getElementById("system-path");
const systemReloadBtn = document.getElementById("system-reload-btn");
const systemSaveBtn = document.getElementById("system-save-btn");
const systemRestartBtn = document.getElementById("system-restart-btn");
let systemConfig = null;
let systemLoaded = false;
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

function cloneSystemConfig(config) {
  return JSON.parse(JSON.stringify(config || { jobs: {} }));
}

function systemFieldSort([a], [b]) {
  const order = { interval: 0 };
  return (order[a] ?? 10) - (order[b] ?? 10) || a.localeCompare(b);
}

function renderSystemField(jobName, key, value) {
  const safeJob = attrEscape(jobName);
  const safeKey = attrEscape(key);
  const label = escapeHtml(key.replace(/_/g, " "));
  if (typeof value === "boolean") {
    return `
      <label class="system-field">
        <span class="system-field-label">${label}</span>
        <input data-system-input data-job="${safeJob}" data-key="${safeKey}" data-type="boolean" type="checkbox" ${value ? "checked" : ""} />
      </label>
    `;
  }
  if (typeof value === "number") {
    return `
      <label class="system-field">
        <span class="system-field-label">${label}</span>
        <input data-system-input data-job="${safeJob}" data-key="${safeKey}" data-type="number" type="number" step="1" value="${attrEscape(value)}" />
      </label>
    `;
  }
  if (typeof value === "string") {
    return `
      <label class="system-field">
        <span class="system-field-label">${label}</span>
        <input data-system-input data-job="${safeJob}" data-key="${safeKey}" data-type="string" type="text" value="${attrEscape(value)}" />
      </label>
    `;
  }
  return `
    <label class="system-field">
      <span class="system-field-label">${label}</span>
      <textarea data-system-input data-job="${safeJob}" data-key="${safeKey}" data-type="json">${escapeHtml(JSON.stringify(value, null, 2))}</textarea>
    </label>
  `;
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

  systemListEl.innerHTML = names.map((name) => {
    const options = jobs[name] && typeof jobs[name] === "object" && !Array.isArray(jobs[name]) ? jobs[name] : {};
    const enabled = options.enabled !== false;
    const fields = Object.entries(options)
      .filter(([key]) => key !== "enabled")
      .sort(systemFieldSort)
      .map(([key, value]) => renderSystemField(name, key, value))
      .join("");
    return `
      <div class="system-job">
        <div class="system-job-head">
          <div class="system-job-name">${escapeHtml(name)}</div>
          <label class="system-job-enabled">
            <input data-system-input data-job="${attrEscape(name)}" data-key="enabled" data-type="boolean" type="checkbox" ${enabled ? "checked" : ""} />
            enabled
          </label>
        </div>
        <div class="system-fields">${fields || `<div class="count">No options.</div>`}</div>
      </div>
    `;
  }).join("");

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
    if (type === "boolean") {
      value = input.checked;
    } else if (type === "number") {
      value = input.value === "" ? null : Number(input.value);
      if (input.value !== "" && !Number.isFinite(value)) throw new Error("Invalid number");
    } else if (type === "json") {
      value = JSON.parse(input.value);
    } else {
      value = input.value;
    }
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

async function loadSystemConfig() {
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

// ── Tabs + Notes view ──────────────────────────────────
// Saved groups are switched off for now (see SAVED_GROUPS_ENABLED in meal-log.js).
if (!SAVED_GROUPS_ENABLED) document.querySelector('.tab[data-tab="groups"]')?.setAttribute("hidden", "");
// `hidden` on a tab button means switched off, not merely not drawn — a tab left
// out here is out of the page maps, the sidebar, the home grid and path routing.
// A tab that simply has no place in the bar (Home, the only tab on its page)
// must not carry it.
const tabBtns = document.querySelectorAll(".tab:not([hidden])");
const tabPanels = {
  telegram: document.getElementById("tab-telegram"),
  jobs: document.getElementById("tab-jobs"),
  system: document.getElementById("tab-system"),
  reminders: document.getElementById("tab-reminders"),
  "email-personal": document.getElementById("tab-email-personal"),
  "email-professional": document.getElementById("tab-email-professional"),
  "email-dashbot": document.getElementById("tab-email-dashbot"),
  calendar: document.getElementById("tab-calendar"),
  finances: document.getElementById("tab-finances"),
  planner: document.getElementById("tab-timeline"),
  review: document.getElementById("tab-review"),
  library: document.getElementById("tab-library"),
  health: document.getElementById("tab-health"),
  nutrition: document.getElementById("tab-nutrition"),
  groups: document.getElementById("tab-groups"),
  "food-logs": document.getElementById("tab-food-logs"),
  "api-usage": document.getElementById("tab-api-usage"),
  chat: document.getElementById("tab-chat"),
  home: document.getElementById("tab-home"),
};

// ── Pages (primary nav) ────────────────────────────────
// The sidebar is the primary nav; tabs are secondary nav *within* a page.
// A page's sub-tabs are the `.tab` buttons in index.html carrying a matching
// data-page — DOM order there is both the tab order and the swipe order.
const PAGE_ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  planner: '<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="16" y1="2" x2="16" y2="6"/>',
  email: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M3 7.5 12 13l9-5.5"/>',
  health: '<path d="M20.8 6.6a5 5 0 0 0-7.1 0L12 8.3l-1.7-1.7a5 5 0 1 0-7.1 7.1L12 21l8.8-8.3a5 5 0 0 0 0-6.1z"/>',
  nutrition: '<path d="M6 3v7a2 2 0 0 0 4 0V3"/><line x1="8" y1="12" x2="8" y2="21"/><path d="M17 3c-1.7 1.2-2.5 3.2-2.5 5.6S15.3 12.8 17 13.5V21"/>',
  finances: '<line x1="12" y1="2" x2="12" y2="22"/><path d="M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  library: '<path d="M4 5a2 2 0 0 1 2-2h3v18H6a2 2 0 0 1-2-2z"/><path d="M11 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3z"/><path d="m17.5 5.6 2.2-.6 2.1 15.2-2.2.6z"/>',
  jobs: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
  system: '<line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="17" r="2"/>',
};
const PAGES = [
  { key: "home", label: "Home" },
  // Review is a tab of Planner, not a page of its own — /review still routes,
  // it just lands on the Planner page now.
  { key: "planner", label: "Planner" },
  // All three Gmail inboxes, one tab each.
  { key: "email", label: "Email" },
  { key: "nutrition", label: "Nutrition" },
  { key: "finances", label: "Finances" },
  { key: "jobs", label: "Jobs" },
  // One browser over the whole of dashbook, rather than the four fixed corners
  // of it — reports, notes, images, dash — it used to be split into. The old
  // routes still land here (see TAB_ALIASES and routeLibraryPath).
  { key: "library", label: "Library" },
  { key: "health", label: "Health" },
  { key: "system", label: "System" },
];

const sideNavEl = document.getElementById("side-nav");
const homeGridEl = document.getElementById("home-grid");
const pageTitleEl = document.getElementById("page-title");
const tabsWrapEl = document.querySelector(".tabs-wrap");
const navToggleBtn = document.getElementById("nav-toggle");
const navBackdropEl = document.getElementById("nav-backdrop");

const pageOfTab = {};   // tab key → page key
const tabsOfPage = {};  // page key → [tab keys] in DOM order
for (const btn of tabBtns) {
  const page = btn.dataset.page || btn.dataset.tab;
  pageOfTab[btn.dataset.tab] = page;
  (tabsOfPage[page] ||= []).push(btn.dataset.tab);
}
// Where you left off on each page, so coming back lands on the same sub-tab.
const lastTabOfPage = {};
let currentPage = null;
// Set by setupTabsScroll — the tab set changes with the page, so the overflow
// arrows have to be re-evaluated after the bar is repopulated.
let refreshTabsScroll = () => {};

function pageIcon(key, size = 20) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PAGE_ICONS[key] || ""}</svg>`;
}
function tabLabel(tab) {
  return document.querySelector(`.tab[data-tab="${CSS.escape(tab)}"]`)?.textContent.trim() || tab;
}
function livePages() {
  return PAGES.filter((p) => (tabsOfPage[p.key] || []).length > 0);
}

function renderSideNav() {
  sideNavEl.innerHTML = livePages().map((p) => `
    <button class="side-nav-item" data-page="${p.key}" type="button">
      ${pageIcon(p.key)}<span>${escapeHtml(p.label)}</span>
    </button>`).join("");
  syncNavTitles();
}

// Collapsed to the icon rail the labels are off screen, so the only thing left
// naming a row is its tooltip. Expanded, the label is right there — a tooltip
// repeating it would just be noise, so the attribute comes back off.
function syncNavTitles() {
  const rail = navCollapsed && window.matchMedia(DESKTOP_NAV).matches;
  for (const btn of sideNavEl.querySelectorAll(".side-nav-item")) {
    if (rail) btn.title = btn.querySelector("span")?.textContent || "";
    else btn.removeAttribute("title");
  }
}

function renderHomeGrid() {
  homeGridEl.innerHTML = livePages().filter((p) => p.key !== "home").map((p) => {
    // Only list sub-tabs when there's more than one — otherwise the card would
    // just repeat its own title.
    const tabs = tabsOfPage[p.key];
    const subs = tabs.length > 1
      ? `<span class="home-card-subs">${escapeHtml(tabs.map(tabLabel).join(" · "))}</span>`
      : "";
    return `
      <button class="home-card" data-page="${p.key}" type="button">
        <span class="home-card-icon">${pageIcon(p.key, 24)}</span>
        <span class="home-card-label">${escapeHtml(p.label)}</span>
        ${subs}
      </button>`;
  }).join("");
}

// Reflect the active page in the sidebar, the header title, and which tab
// buttons the secondary bar shows. Single-tab pages hide the bar entirely.
function applyPage(page) {
  const from = currentPage;
  currentPage = page;
  // Nutrition's tables are the widest thing in the app, so it arrives with the
  // sidebar already down to the rail. It's a loan, not a setting: step off the
  // page and the saved choice comes back (setNavCollapsed's `remember: false`).
  if (page === "nutrition") setNavCollapsed(true, { remember: false });
  else if (from === "nutrition") setNavCollapsed(navCollapsedPref, { remember: false });
  document.body.dataset.page = page;
  pageTitleEl.textContent = PAGES.find((p) => p.key === page)?.label || "Dash";
  for (const btn of sideNavEl.querySelectorAll(".side-nav-item")) {
    const active = btn.dataset.page === page;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  for (const btn of tabBtns) {
    btn.classList.toggle("tab-off-page", (btn.dataset.page || btn.dataset.tab) !== page);
  }
  tabsWrapEl.hidden = (tabsOfPage[page] || []).length < 2;
  requestAnimationFrame(refreshTabsScroll);
}

function goToPage(page) {
  const tab = lastTabOfPage[page] || (tabsOfPage[page] || [])[0];
  if (!tab) return;
  setTab(tab);
  setNavOpen(false);
}

function setNavOpen(open) {
  document.body.classList.toggle("nav-open", open);
  navToggleBtn.setAttribute("aria-expanded", String(open));
}

// At desktop widths the sidebar is permanent rather than a drawer, so the same
// button narrows it to an icon rail instead — most of the width back for the
// wide nutrient tables, without losing the nav. The choice sticks between
// visits.
// The key is read twice: here, and by the inline script at the top of the body
// that puts the class on before the first paint — keep the two in step.
const DESKTOP_NAV = "(min-width: 900px)";
const navCollapsedKey = "dash-nav-collapsed";
let navCollapsed = false;
try { navCollapsed = localStorage.getItem(navCollapsedKey) === "1"; } catch {}
// What the saved choice was, kept apart from what's on screen: Nutrition
// collapses the rail on arrival whatever the choice, and leaving it hands the
// choice back rather than making that one visit stick.
let navCollapsedPref = navCollapsed;

function applyNavCollapsed() {
  document.body.classList.toggle("nav-collapsed", navCollapsed);
  syncNavTitles();
  if (!window.matchMedia(DESKTOP_NAV).matches) return;
  navToggleBtn.setAttribute("aria-expanded", String(!navCollapsed));
  navToggleBtn.setAttribute("aria-label", navCollapsed ? "Expand navigation" : "Collapse navigation");
}

function setNavCollapsed(collapsed, { remember = true } = {}) {
  if (collapsed === navCollapsed && !remember) return;
  navCollapsed = collapsed;
  if (remember) {
    navCollapsedPref = collapsed;
    try { localStorage.setItem(navCollapsedKey, collapsed ? "1" : "0"); } catch {}
  }
  applyNavCollapsed();
  // A table sized to the old width would keep the page scrolling sideways.
  for (const wrap of document.querySelectorAll(".ntable-wrap")) {
    if (wrap.offsetParent) fitTableToViewport(wrap);
  }
}

applyNavCollapsed();
// Crossing the breakpoint swaps which control the button is, so relabel it.
window.matchMedia(DESKTOP_NAV).addEventListener("change", applyNavCollapsed);

renderSideNav();
renderHomeGrid();
sideNavEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".side-nav-item");
  if (btn) goToPage(btn.dataset.page);
});
homeGridEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".home-card");
  if (btn) goToPage(btn.dataset.page);
});
// Either logo — the sidebar's or the header's — is the way back to Home.
for (const el of [document.getElementById("sidebar-brand"), document.getElementById("header-brand")]) {
  el?.addEventListener("click", () => goToPage("home"));
}
navToggleBtn.addEventListener("click", () => {
  // Drawer below the breakpoint, collapse above it — same button, and at each
  // width it does the only thing the sidebar can do there.
  if (window.matchMedia(DESKTOP_NAV).matches) setNavCollapsed(!navCollapsed);
  else setNavOpen(!document.body.classList.contains("nav-open"));
});
navBackdropEl.addEventListener("click", () => setNavOpen(false));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("nav-open")) setNavOpen(false);
});

const mainEl = document.querySelector("main");

// Track <main>'s visible height so sticky desktop sidebars (notes/dash/reports/images)
// can cap themselves correctly — the dash panel above is collapsible.
function updateMainHeightVar() {
  document.documentElement.style.setProperty("--main-h", mainEl.clientHeight + "px");
}
if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(updateMainHeightVar).observe(mainEl);
}
updateMainHeightVar();

// `updatePath: false` is for routing that came *from* the URL (initial load,
// Back/Forward) — rewriting the path there would clobber the deep-linked file
// in `/library/notes/foo.md`, which the Library only reads once its tree data
// arrives.
function setTab(tab, { updatePath = true } = {}) {
  setCurrentTab(tab);
  document.body.dataset.tab = tab;
  if (updatePath) updatePathForTab(tab);
  applyPage(pageOfTab[tab] || tab);
  lastTabOfPage[currentPage] = tab;
  updateMdFooterVisible();
  for (const btn of tabBtns) {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  for (const [key, el] of Object.entries(tabPanels)) {
    el.hidden = key !== tab;
  }
  // <main> is the app's single scroll container. Reset its scrollTop to 0 for
  // every tab except chat/messages, which scroll to their bottom below. This
  // happens synchronously after the panel swap so the first painted frame is
  // already at the correct scroll — no flash.
  if (tab === "chat" || tab === "telegram") {
    mainEl.scrollTop = mainEl.scrollHeight;
  } else {
    mainEl.scrollTop = 0;
  }
  // The Library, Health and Food loaders each fetch only the first time.
  if (tab === "library") loadLibraryItems();
  if (tab === "system" && !systemLoaded) loadSystemConfig();
  if (tab === "health") loadHealth();
  if (tab === "nutrition") loadNutrition();
  if (tab === "groups" && !groupsLoaded) loadGroups();
  if (tab === "food-logs" && !logsLoaded) loadLogs();
  if (tab === "chat") {
    if (!chatFeed.isLoaded()) chatFeed.load();
    chatFeed.scheduleScrollToBottom();
  } else if (tab === "telegram") {
    if (!messagesFeed.isLoaded()) messagesFeed.load();
    // Always jump to newest when navigating to the tab. If messages aren't
    // loaded yet, rendering them will trigger another scroll once content
    // arrives.
    messagesFeed.scheduleScrollToBottom();
  }
  if (tab === "finances") loadFinances();
  if (tab === "api-usage") loadApiUsage();
  if (tab === "calendar") loadCalendar();
  // Its own TTL, so coming back inside two minutes shows what's already there.
  loadEmailTab(tab);
  if (tab === "planner" && !timelineLoadedDate) loadTimeline(todayLocalISO());
  // Always refresh: the day shown is sticky, but its data (spend, weather) isn't.
  if (tab === "review") loadReview(reviewDate || todayLocalISO());
  if (tab === "reminders") startRemindersPolling();
  else stopRemindersPolling();
}

// Planner and Review live in web/js/planner.js and web/js/planner-review.js.
// Finances and API Usage live in web/js/finances.js and web/js/api-usage.js.
// Email, Reminders, Library, Health and Nutrition (Food, Add a food) live in
// web/js/email.js, reminders.js, library.js, health.js and nutrition.js.

// ── Chat (dashapp-only, no Telegram) + Messages (Telegram history) ──
// Both live in js/message-feed.js; setTab loads them and scrolls to the newest.
const chatFeed = createMessageFeed({
  endpoint: "/api/chat",
  listEl: document.getElementById("chat-list"),
  countEl: document.getElementById("chat-count"),
  loadMoreId: "load-more-chat",
  logName: "chat",
  scrollEl: mainEl,
  isVisible: () => currentTab === "chat",
});
chatFeed.connectStream();

const messagesFeed = createMessageFeed({
  endpoint: "/api/messages",
  listEl: document.getElementById("messages-list"),
  countEl: document.getElementById("messages-count"),
  loadMoreId: "load-more-msgs",
  showImages: true,
  logName: "messages",
  scrollEl: mainEl,
  isVisible: () => currentTab === "telegram",
});

/**
 * A tab's URL, preserving the deep-link path for the Library's open file.
 * Home is the bare "/" — the app's front door has no route of its own.
 */
function pathForTab(tab) {
  if (tab === "library" && currentLibraryPath) return `/library/${encodePath(currentLibraryPath)}`;
  return tab === "home" ? "/" : `/${tab}`;
}

// Keep the URL in sync with the active tab. Called from tab clicks and from
// sidebar/home nav — each of which is a real navigation, so it gets pushed:
// Back then walks back through the tabs you visited instead of leaving the app
// on the first press. Landing on the tab you're already on changes no URL and
// records nothing, so repeat clicks can't stack identical entries.
function updatePathForTab(tab) {
  const path = pathForTab(tab);
  if (path === location.pathname) return;
  history.pushState({ tab }, "", path);
}

tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => setTab(btn.dataset.tab));
});

/**
 * Resolve a route segment to a tab: either a tab's own key (`/groups`, and the
 * `/library/some-id` form whose first segment is `library`) or a page name, which
 * lands on that page's first tab (`/nutrition` → the Food tab).
 */
// Routes that have been renamed. Keeps old bookmarks landing somewhere real.
const TAB_ALIASES = {
  log: "food-logs",
  "food-templates": "food-logs",
  "meal-plans": "food-logs",
  "meal-log": "food-logs",
  // The four tabs the Library replaced. Their file links keep working too —
  // see routeLibraryPath, which maps each old root onto its folder.
  notes: "library",
  dash: "library",
  images: "library",
  reports: "library",
};

function tabForKey(key) {
  if (!key) return null;
  const k = TAB_ALIASES[key] || key;
  // Hidden tabs don't answer: a hand-typed /groups has to fall through to the
  // page's first live tab rather than route to nothing.
  if (document.querySelector(`.tab[data-tab="${CSS.escape(k)}"]:not([hidden])`)) return k;
  return (tabsOfPage[k] || [])[0] || null;
}

// Routes are real paths, read off the pathname (see js/route.js; the Library
// reads its deep-linked file from there too).
function tabFromPath() {
  return tabForKey(routeSegments(location.pathname)[0] || "home");
}

// Route without rewriting the path we just read — and without pushing a fresh
// entry for a tab the user got to by walking the history.
function routeFromPath() {
  const tab = tabFromPath();
  if (tab && tab !== currentTab) setTab(tab, { updatePath: false });
}

// Back/forward through the pushed entries. A hand-edited path is a real
// navigation, so it reloads the page and comes back through initRoute.
window.addEventListener("popstate", routeFromPath);

// Initial route: a deep link in the path wins, otherwise every fresh load
// starts at home. Nothing is restored from the previous visit — opening the app
// in a new tab, or after closing the browser, should land somewhere predictable.
(function initRoute() {
  // Routes used to live in the hash. Old bookmarks, and the URL an installed
  // PWA saved back then, get rewritten to the path form before anything reads
  // them; an unrecognized one falls back to home.
  const legacy = location.hash.replace(/^#/, "");
  if (legacy) {
    const segs = legacy.split("/").filter(Boolean);
    let key = segs[0] || "";
    try { key = decodeURIComponent(key); } catch { /* leave it as typed */ }
    history.replaceState(null, "", tabForKey(key) ? `/${segs.join("/")}` : "/");
  }

  const fromPath = tabFromPath();
  if (fromPath) {
    setTab(fromPath, { updatePath: false });
    // A route that resolved to a tab of another name — an old one like
    // /food-templates, or a page name — settles onto the tab's own path, so the
    // URL says where you actually are. Only for a bare route: the longer form
    // carries a file the tab hasn't loaded yet, and rewriting would drop it.
    const segs = routeSegments(location.pathname);
    if (segs.length === 1 && segs[0] !== fromPath) {
      history.replaceState({ tab: fromPath }, "", `/${fromPath}`);
    }
    return;
  }
  const tab = "home";
  setTab(tab, { updatePath: false });
  // Replace, not push: this is the entry Back should leave the app from, and a
  // second one stacked on it would turn the first Back press into a no-op.
  history.replaceState({ tab }, "", pathForTab(tab));
})();

connectLibraryStream();
connectRemindersStream();
messagesFeed.connectStream();

// ── Tab scroll hint ────────────────────────────────────
(function setupTabsScroll() {
  const tabsEl = document.querySelector(".tabs");
  const hintEl = document.getElementById("tabs-scroll-hint");
  const backEl = document.getElementById("tabs-scroll-hint-back");
  if (!tabsEl || !hintEl) return;
  function update() {
    const overflow = tabsEl.scrollWidth - tabsEl.clientWidth;
    const atEnd = tabsEl.scrollLeft >= overflow - 2;
    const atStart = tabsEl.scrollLeft <= 2;
    hintEl.hidden = overflow <= 2 || atEnd;
    if (backEl) backEl.hidden = overflow <= 2 || atStart;
  }
  const step = () => Math.max(120, tabsEl.clientWidth * 0.6);
  hintEl.addEventListener("click", () => {
    tabsEl.scrollBy({ left: step(), behavior: "smooth" });
  });
  if (backEl) backEl.addEventListener("click", () => {
    tabsEl.scrollBy({ left: -step(), behavior: "smooth" });
  });
  refreshTabsScroll = update;
  tabsEl.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  // Run after layout settles and when fonts load
  setTimeout(update, 50);
  setTimeout(update, 300);
})();

// ── Mobile swipe to change tab ────────────────────────
(function setupTabSwipe() {
  if (!mainEl) return;
  const mobileMQ = window.matchMedia("(max-width: 768px)");
  const COMMIT_FRACTION = 0.25;     // % of width to commit
  const COMMIT_VELOCITY = 0.5;      // px/ms — flick threshold
  const ANIM_MS = 240;
  const RATIO = 1.2;                // horizontal must beat vertical by this

  // States: 'idle' (no touch), 'detecting' (touch down, axis undecided),
  // 'dragging' (horizontal axis locked), 'animating' (release in progress).
  let state = "idle";
  let startX = 0, startY = 0;
  let lastX = 0, lastT = 0, vx = 0;
  let activePanel = null, prevPanel = null, nextPanel = null;
  let prevBtn = null, nextBtn = null;

  function isInteractive(el) {
    return !!(el && el.closest && el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
  }

  function hasHorizontalScroll(target) {
    let el = target;
    while (el && el !== mainEl && el.nodeType === 1) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === "auto" || cs.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1) return true;
      el = el.parentElement;
    }
    return false;
  }

  function pinAdjacent(panel, side) {
    // Pin an adjacent panel as a fixed overlay on top of mainEl, sized to its
    // visible rect so vertical scroll on the underlying panel is irrelevant.
    // Inherit main's padding so content aligns with the in-flow active panel
    // (avoids a visible jump when the swipe completes and styles are cleared).
    const rect = mainEl.getBoundingClientRect();
    const cs = getComputedStyle(mainEl);
    panel.style.position = "fixed";
    panel.style.top = rect.top + "px";
    panel.style.left = rect.left + "px";
    panel.style.width = rect.width + "px";
    panel.style.height = rect.height + "px";
    panel.style.boxSizing = "border-box";
    panel.style.paddingTop = cs.paddingTop;
    panel.style.paddingRight = cs.paddingRight;
    panel.style.paddingBottom = cs.paddingBottom;
    panel.style.paddingLeft = cs.paddingLeft;
    panel.style.overflow = "hidden";
    panel.style.zIndex = "5";
    panel.style.transition = "none";
    panel.style.willChange = "transform";
    panel.style.transform = `translate3d(${side === "next" ? "100%" : "-100%"}, 0, 0)`;
    panel.hidden = false;
  }

  function clearPanelStyles(panel) {
    if (!panel) return;
    panel.style.position = "";
    panel.style.top = "";
    panel.style.left = "";
    panel.style.width = "";
    panel.style.height = "";
    panel.style.boxSizing = "";
    panel.style.paddingTop = "";
    panel.style.paddingRight = "";
    panel.style.paddingBottom = "";
    panel.style.paddingLeft = "";
    panel.style.overflow = "";
    panel.style.zIndex = "";
    panel.style.transition = "";
    panel.style.transform = "";
    panel.style.willChange = "";
  }

  function beginDrag() {
    state = "dragging";
    // Swipe moves between sub-tabs of the current page only — never across
    // pages, which is what the sidebar is for.
    const tabs = Array.from(tabBtns).filter(
      (b) => (b.dataset.page || b.dataset.tab) === currentPage,
    );
    const idx = tabs.findIndex((b) => b.dataset.tab === currentTab);
    prevBtn = idx > 0 ? tabs[idx - 1] : null;
    nextBtn = idx < tabs.length - 1 ? tabs[idx + 1] : null;
    activePanel = tabPanels[currentTab] || null;
    prevPanel = prevBtn ? tabPanels[prevBtn.dataset.tab] : null;
    nextPanel = nextBtn ? tabPanels[nextBtn.dataset.tab] : null;
    if (!activePanel) { state = "idle"; return; }
    activePanel.style.transition = "none";
    activePanel.style.willChange = "transform";
    if (prevPanel) pinAdjacent(prevPanel, "prev");
    if (nextPanel) pinAdjacent(nextPanel, "next");
  }

  function applyDrag(dx) {
    let off = dx;
    // Rubber-band when there's no neighbor in that direction.
    if (off > 0 && !prevPanel) off = off * 0.25;
    if (off < 0 && !nextPanel) off = off * 0.25;
    activePanel.style.transform = `translate3d(${off}px, 0, 0)`;
    if (prevPanel) prevPanel.style.transform = `translate3d(calc(-100% + ${off}px), 0, 0)`;
    if (nextPanel) nextPanel.style.transform = `translate3d(calc(100% + ${off}px), 0, 0)`;
  }

  function springBack() {
    state = "animating";
    const easing = "cubic-bezier(0.2, 0.8, 0.2, 1)";
    activePanel.style.transition = `transform ${ANIM_MS}ms ${easing}`;
    activePanel.style.transform = "translate3d(0, 0, 0)";
    if (prevPanel) {
      prevPanel.style.transition = `transform ${ANIM_MS}ms ${easing}`;
      prevPanel.style.transform = "translate3d(-100%, 0, 0)";
    }
    if (nextPanel) {
      nextPanel.style.transition = `transform ${ANIM_MS}ms ${easing}`;
      nextPanel.style.transform = "translate3d(100%, 0, 0)";
    }
    setTimeout(finishCleanup, ANIM_MS + 20);
  }

  function commit(direction) {
    state = "animating";
    const easing = "cubic-bezier(0.2, 0.8, 0.2, 1)";
    const targetBtn = direction === "next" ? nextBtn : prevBtn;
    const incoming = direction === "next" ? nextPanel : prevPanel;
    const outgoing = direction === "next" ? prevPanel : nextPanel; // the unused neighbor
    activePanel.style.transition = `transform ${ANIM_MS}ms ${easing}`;
    activePanel.style.transform = `translate3d(${direction === "next" ? "-100%" : "100%"}, 0, 0)`;
    if (incoming) {
      incoming.style.transition = `transform ${ANIM_MS}ms ${easing}`;
      incoming.style.transform = "translate3d(0, 0, 0)";
    }
    if (outgoing) {
      // Slide unused neighbor back off-screen.
      outgoing.style.transition = `transform ${ANIM_MS}ms ${easing}`;
      outgoing.style.transform = `translate3d(${direction === "next" ? "-100%" : "100%"}, 0, 0)`;
    }
    setTimeout(() => {
      // Trigger the existing tab click handler (handles the URL + lazy loads).
      if (targetBtn) targetBtn.click();
      finishCleanup();
      if (targetBtn) targetBtn.scrollIntoView?.({ behavior: "smooth", block: "nearest", inline: "center" });
    }, ANIM_MS + 20);
  }

  function finishCleanup() {
    // pinAdjacent un-hid prev/next so they could overlay during the drag.
    // After spring-back currentTab is unchanged (so both must be re-hidden);
    // after commit setTab already hid everything except the new active tab,
    // but the old neighbor on the unused side still needs hiding.
    const activeKey = currentTab;
    if (prevPanel && tabPanels[activeKey] !== prevPanel) prevPanel.hidden = true;
    if (nextPanel && tabPanels[activeKey] !== nextPanel) nextPanel.hidden = true;
    clearPanelStyles(activePanel);
    clearPanelStyles(prevPanel);
    clearPanelStyles(nextPanel);
    activePanel = prevPanel = nextPanel = null;
    prevBtn = nextBtn = null;
    state = "idle";
  }

  function isViewportZoomed() {
    const vv = window.visualViewport;
    return !!(vv && vv.scale > 1.01);
  }

  mainEl.addEventListener("touchstart", (e) => {
    if (state !== "idle") return;
    if (!mobileMQ.matches || e.touches.length !== 1) return;
    if (isViewportZoomed()) return;
    if (isInteractive(e.target) || hasHorizontalScroll(e.target)) return;
    const t = e.touches[0];
    startX = lastX = t.clientX;
    startY = t.clientY;
    lastT = Date.now();
    vx = 0;
    state = "detecting";
  }, { passive: true });

  mainEl.addEventListener("touchmove", (e) => {
    if (state === "idle" || state === "animating") return;
    if (e.touches.length !== 1) {
      if (state === "dragging") springBack(); else state = "idle";
      return;
    }
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (state === "detecting") {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * RATIO) {
        beginDrag();
        if (state !== "dragging") return;
      } else {
        state = "idle";
        return;
      }
    }
    if (state === "dragging") {
      // Track velocity for flick detection.
      const now = Date.now();
      const ddt = Math.max(1, now - lastT);
      vx = (t.clientX - lastX) / ddt;
      lastX = t.clientX;
      lastT = now;
      applyDrag(dx);
      if (e.cancelable) e.preventDefault();
    }
  }, { passive: false });

  function endGesture(e) {
    if (state === "detecting") { state = "idle"; return; }
    if (state !== "dragging") return;
    const t = e.changedTouches[0];
    const dx = t.clientX - startX;
    const w = mainEl.clientWidth || window.innerWidth;
    const flick = Math.abs(vx) > COMMIT_VELOCITY;
    const moved = Math.abs(dx) > w * COMMIT_FRACTION;
    if (dx < 0 && nextPanel && (moved || (flick && vx < 0))) commit("next");
    else if (dx > 0 && prevPanel && (moved || (flick && vx > 0))) commit("prev");
    else springBack();
  }

  mainEl.addEventListener("touchend", endGesture, { passive: true });
  mainEl.addEventListener("touchcancel", () => {
    if (state === "dragging") springBack();
    else state = "idle";
  }, { passive: true });
})();

// ── Omnipresent Dash composer ──────────────────────────
(function setupDashComposer() {
  const micBtn = document.getElementById("dash-mic");
  const clearBtn = document.getElementById("dash-clear");
  const responseEl = document.getElementById("dash-response");
  const textEl = document.getElementById("dash-text");
  const sendBtn = document.getElementById("dash-send");

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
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
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const chunk = e.results[i][0].transcript;
        if (e.results[i].isFinal) {
          finalTranscript += (finalTranscript && !finalTranscript.endsWith(" ") ? " " : "") + chunk.trim();
        } else {
          interim += chunk;
        }
      }
      const live = (finalTranscript + (interim ? " " + interim : "")).trim();
      const sep = baseText && !baseText.endsWith(" ") ? " " : "";
      textEl.value = baseText + sep + live;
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

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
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
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const chunk = e.results[i][0].transcript;
        if (e.results[i].isFinal) {
          finalTranscript += (finalTranscript && !finalTranscript.endsWith(" ") ? " " : "") + chunk.trim();
        } else {
          interim += chunk;
        }
      }
      const live = (finalTranscript + (interim ? " " + interim : "")).trim();
      const sep = baseText && !baseText.endsWith(" ") ? " " : "";
      textEl.value = baseText + sep + live;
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
