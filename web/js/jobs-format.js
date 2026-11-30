// The Jobs tab's pure helpers: a job's row markup, the order and count shown,
// and the fields an edit sends. No DOM — test/web-jobs-format.test.js covers
// them under node.
import { timeToMinutes, formatTime, formatDays } from "./time.js";

/** One job's row. The prompt is filled in afterwards as text, never as HTML. */
export function renderJob(job) {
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

/** "3 jobs", "1 job", or "" for none. */
export function jobsCountLabel(count) {
  return count ? `${count} job${count === 1 ? "" : "s"}` : "";
}

/** The jobs to list — enabled ones only when inactive are hidden — earliest first. */
export function visibleJobsSorted(jobs, hideInactive) {
  const visible = hideInactive ? jobs.filter((j) => j.enabled !== false) : jobs;
  return [...visible].sort((a, b) => timeToMinutes(a.time) - timeToMinutes(b.time));
}

/** Changing a job's type clears the schedule fields the new type doesn't use. */
export function typeChangeFields(type) {
  const fields = { type };
  if (type === "recurring") { fields.date = null; fields.day_of_month = null; }
  else if (type === "once") { fields.days = null; fields.day_of_month = null; }
  else if (type === "monthly") { fields.days = null; fields.date = null; }
  return fields;
}

/** Ticked days as saved: all seven is stored as [] (daily). */
export function daysFromSelection(selected) {
  return selected.length === 7 ? [] : selected;
}

/**
 * The body for /api/jobs/create from the new-job form, or null when something
 * it needs is missing. `days` are the ticked days; all or none means daily.
 */
export function newJobPayload({ type, time, prompt, days = [], date = "", dayOfMonth = "" }) {
  if (!time || !prompt) return null;
  const payload = { type, time, prompt };
  if (type === "recurring") {
    if (days.length > 0 && days.length < 7) payload.days = days;
  } else if (type === "once") {
    payload.date = date;
    if (!payload.date) return null;
  } else if (type === "monthly") {
    payload.day_of_month = parseInt(dayOfMonth, 10);
    if (!payload.day_of_month) return null;
  }
  return payload;
}
