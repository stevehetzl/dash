// The System tab's pure helpers: the config's field order and markup, and
// reading a field's input back into a value. No DOM — test/web-system-config-
// format.test.js covers them under node.
import { escapeHtml, attrEscape } from "./format.js";

/** A deep copy to edit, so a failed save never leaves the loaded config half-changed. */
export function cloneSystemConfig(config) {
  return JSON.parse(JSON.stringify(config || { jobs: {} }));
}

/** Sort comparator for [key, value] entries: interval first, then alphabetical. */
export function systemFieldSort([a], [b]) {
  const order = { interval: 0 };
  return (order[a] ?? 10) - (order[b] ?? 10) || a.localeCompare(b);
}

/** One option's input: checkbox, number, text, or a JSON textarea for anything else. */
export function renderSystemField(jobName, key, value) {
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

/** One job's card: its name, the enabled switch, then its other options. */
export function renderSystemJob(name, job) {
  const options = job && typeof job === "object" && !Array.isArray(job) ? job : {};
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
}

/**
 * A field's value from its input, by its data-type. Throws on a number that
 * isn't one or on JSON that doesn't parse; an emptied number is null.
 */
export function parseSystemValue(type, { value, checked }) {
  if (type === "boolean") return checked;
  if (type === "number") {
    const n = value === "" ? null : Number(value);
    if (value !== "" && !Number.isFinite(n)) throw new Error("Invalid number");
    return n;
  }
  if (type === "json") return JSON.parse(value);
  return value;
}
