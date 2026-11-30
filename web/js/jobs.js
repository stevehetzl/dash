// The Jobs tab: the scheduled prompts Dash runs, edited in place (time, type,
// days, date, prompt, on/off), added with "+ New", deleted with ×, and kept
// live over SSE. web/app.js calls startJobs at start-up.
import { DAY_ORDER, formatTime, formatDays } from "./time.js";
import { setStatus } from "./status.js";
import {
  renderJob, jobsCountLabel, visibleJobsSorted, typeChangeFields, daysFromSelection, newJobPayload,
} from "./jobs-format.js";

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

async function updateJob(id, fields) {
  const res = await fetch("/api/jobs/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...fields }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

function render(config) {
  lastJobsConfig = config;
  const jobs = (config && config.jobs) || [];
  countEl.textContent = jobsCountLabel(jobs.length);

  if (jobs.length === 0) {
    listEl.innerHTML = `<div class="empty">No jobs.</div>`;
    return;
  }

  const sorted = visibleJobsSorted(jobs, hideInactiveJobs);
  jobsById = {};
  jobs.forEach((j) => (jobsById[j.id] = j));

  if (sorted.length === 0) {
    listEl.innerHTML = `<div class="empty">No active jobs. Uncheck "Hide inactive" to see all.</div>`;
    return;
  }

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
          await updateJob(id, typeChangeFields(val));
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
        const newDays = daysFromSelection(selected);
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
    const payload = newJobPayload({
      type: typeSelect.value,
      time: form.querySelector('[name="time"]').value,
      prompt: form.querySelector('[name="prompt"]').value.trim(),
      days: [...form.querySelectorAll('[name="day"]:checked')].map((c) => c.value),
      date: form.querySelector('[name="date"]')?.value || "",
      dayOfMonth: form.querySelector('[name="day_of_month"]')?.value || "",
    });
    if (!payload) return;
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

/** Load the jobs, then follow the stream (it also drives the header's status pill). */
export function startJobs() {
  loadInitial().then(connectStream);
}
