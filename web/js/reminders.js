// The Tasks tab: open Apple Reminders, read-only, live over SSE, polled while the tab
// is on screen. web/app.js connects the stream at start-up and setTab starts
// and stops the polling.
import { escapeHtml } from "./format.js";
import { currentTab } from "./current-tab.js";
import { formatReminderDue, isReminderOverdue, sortReminders } from "./reminders-format.js";

const remindersListEl = document.getElementById("reminders-list");
const remindersCountEl = document.getElementById("reminders-count");
let remindersReady = false;

function renderReminders(reminders) {
  remindersCountEl.textContent = reminders.length ? `${reminders.length}` : "";
  if (reminders.length === 0) {
    remindersListEl.innerHTML = remindersReady
      ? `<div class="empty">No tasks.</div>`
      : `<div class="empty">Loading…</div>`;
    return;
  }
  // Sort: overdue/dated first by date, then undated.
  const sorted = sortReminders(reminders);
  remindersListEl.innerHTML = sorted
    .map((r) => {
      const due = formatReminderDue(r.dueDate);
      const overdue = isReminderOverdue(r) ? " overdue" : "";
      return `
        <div class="reminder" data-id="${escapeHtml(r.id)}">
          <div class="reminder-body">
            <div class="reminder-name"></div>
            ${due ? `<div class="reminder-due${overdue}">${escapeHtml(due)}</div>` : ""}
            ${r.body ? `<div class="reminder-notes"></div>` : ""}
          </div>
        </div>
      `;
    })
    .join("");
  // Set text content (avoid HTML injection from reminder names/notes)
  const items = remindersListEl.querySelectorAll(".reminder");
  sorted.forEach((r, i) => {
    items[i].querySelector(".reminder-name").textContent = r.name || "(untitled)";
    const notesEl = items[i].querySelector(".reminder-notes");
    if (notesEl) notesEl.textContent = r.body;
  });
}

export function connectRemindersStream() {
  const es = new EventSource("/api/reminders/stream");
  es.addEventListener("update", (e) => {
    try {
      const data = JSON.parse(e.data);
      remindersReady = !!data.ready;
      remindersCountEl.classList.remove("refreshing");
      renderReminders(data.reminders || []);
    } catch (err) { console.error("reminders stream parse error", err); }
  });
  es.addEventListener("error", () => { /* auto-reconnect */ });
}

function refreshReminders() {
  // Ask the server to re-fetch from Reminders. Result arrives via SSE.
  remindersCountEl.classList.add("refreshing");
  fetch("/api/reminders/refresh", { cache: "no-store" }).catch(() => {
    remindersCountEl.classList.remove("refreshing");
  });
}

// Live polling while the Reminders tab is active and the document is visible.
// The server de-dupes concurrent refreshes.
let remindersPollTimer = null;
export function startRemindersPolling() {
  if (remindersPollTimer) return;
  refreshReminders();
  remindersPollTimer = setInterval(refreshReminders, 10_000);
}
export function stopRemindersPolling() {
  if (remindersPollTimer) {
    clearInterval(remindersPollTimer);
    remindersPollTimer = null;
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopRemindersPolling();
  else if (currentTab === "reminders") startRemindersPolling();
});
