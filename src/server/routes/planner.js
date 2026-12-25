// The planner (day timelines), the Review tab's one-day recap, and the
// calendar feed.
import { readFile as fsReadFile, writeFile as fsWriteFile, mkdir as fsMkdir } from "node:fs/promises";
import { join } from "node:path";
import { getCachedEvents, getCacheTimestamp, refreshCalendarCache } from "../../tools/jobs/calendar-cache.js";
import { syncCalendarToPlanner, syncCalendarWindow } from "../../tools/jobs/calendar-planner-sync.js";
import { MIME, readJsonRequest, onJsonBody, sendJson } from "../http.js";

// Minimal CSV field splitter: handles the quoted fields our exports produce.
function splitCsvLine(line) {
  const fields = [];
  let field = "", inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"' && line[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { fields.push(field); field = ""; }
    else field += c;
  }
  fields.push(field);
  return fields;
}

function todayLocalDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The local YYYY-MM-DD an ISO timestamp falls on.
function localDateOf(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function createPlannerArea({ onedrivePath }) {
  const REPORTS_DIR = `${onedrivePath}/dashbook/data/reports`;
  const PNC_REPORTS_DIR = `${onedrivePath}/dashbook/data/reports/pnc`;
  const TIMELINE_DIR = `${onedrivePath}/dashbook/data/timeline`;
  const TASKS_DIR = `${onedrivePath}/dashbook/data/tasks`;

  async function timeline(req, res, url) {
    try {
      const u = new URL(url, "http://localhost");
      const date = u.searchParams.get("date") || todayLocalDate();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        res.writeHead(400, { "Content-Type": MIME[".json"] });
        res.end(JSON.stringify({ error: "Invalid date" }));
        return;
      }
      const filePath = join(TIMELINE_DIR, `${date}.json`);
      let data = { blocks: [] };
      try {
        data = JSON.parse(await fsReadFile(filePath, "utf-8"));
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ date, blocks: data.blocks || [], allDay: data.allDay || [], updatedAt: data.updatedAt || null }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": MIME[".json"] });
      res.end(JSON.stringify({ error: err.message }));
    }
  }

  // One day, every source: what the Review tab needs in a single request. Each
  // source fails soft — one being unreachable shouldn't blank out the recap.
  async function review(req, res, url) {
    const u = new URL(url, "http://localhost");
    const date = u.searchParams.get("date") || todayLocalDate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.writeHead(400, { "Content-Type": MIME[".json"] });
      res.end(JSON.stringify({ error: "Invalid date" }));
      return;
    }
    const errors = {};

    let timeline = { blocks: [], allDay: [] };
    try {
      const data = JSON.parse(await fsReadFile(join(TIMELINE_DIR, `${date}.json`), "utf-8"));
      timeline = { blocks: data.blocks || [], allDay: data.allDay || [] };
    } catch (err) {
      if (err.code !== "ENOENT") errors.timeline = err.message;
    }

    // Weather comes from the daily snapshot the weather-csv-export job writes,
    // so only days that job has run have a row.
    let weather = null;
    try {
      const raw = await fsReadFile(join(REPORTS_DIR, "weather/macedonia_ohio.csv"), "utf8");
      const line = raw.trim().split("\n").slice(1).find((l) => l.startsWith(`${date},`));
      if (line) {
        // icon is a later column — rows written before it exist stop at alerts.
        const [, low, high, conditions, humidity, wind, alerts, icon] = splitCsvLine(line);
        weather = {
          low: Number(low),
          high: Number(high),
          conditions: conditions || "",
          humidity: Number(humidity),
          wind: Number(wind),
          alerts: alerts || "",
          icon: icon || "",
        };
      }
    } catch (err) {
      if (err.code !== "ENOENT") errors.weather = err.message;
    }

    // Expenses come from the month's PNC export: same columns and exclusions as
    // /api/finances, narrowed to the one day.
    let expenses = { items: [], total: 0 };
    try {
      const file = `pnc-${date.slice(0, 4)}.${date.slice(5, 7)}.csv`;
      const raw = await fsReadFile(join(PNC_REPORTS_DIR, file), "utf8");
      const items = [];
      let total = 0;
      for (const line of raw.trim().split("\n").slice(1)) {
        const [rowDate, , , name, merchant, amountRaw, category, , , exclude] = line.split(",");
        if (rowDate !== date || exclude === "true") continue;
        const amount = parseFloat(String(amountRaw).replace(/−/g, "-"));
        if (isNaN(amount) || amount <= 0) continue; // negatives are income/credits
        items.push({
          name: merchant || name || "(unknown)",
          amount: Math.round(amount * 100) / 100,
          category: category || "",
        });
        total += amount;
      }
      items.sort((a, b) => b.amount - a.amount);
      expenses = { items, total: Math.round(total * 100) / 100 };
    } catch (err) {
      if (err.code !== "ENOENT") errors.expenses = err.message;
    }

    // Reminders themselves keep no history — completed ones can be deleted — so
    // this reads the day file the tasks-snapshot job writes. The file holds the
    // whole open backlog; Review only wants this day, so open narrows to what
    // was due that day and didn't get done.
    let tasks = { completed: [], open: [] };
    try {
      const data = JSON.parse(await fsReadFile(join(TASKS_DIR, `${date}.json`), "utf-8"));
      const completed = data.completed || [];
      const done = new Set(completed.map((t) => t.id));
      const open = (data.open || []).filter(
        (t) => t.dueDate && localDateOf(t.dueDate) === date && !done.has(t.id)
      );
      tasks = { completed, open };
    } catch (err) {
      if (err.code !== "ENOENT") errors.tasks = err.message;
    }

    res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
    res.end(JSON.stringify({ date, timeline, weather, expenses, tasks, errors }));
  }

  function calendar(req, res, url) {
    const u = new URL(url, "http://localhost");
    const days = Math.max(1, Math.min(30, parseInt(u.searchParams.get("days") || "7", 10)));
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + days * 86400000);
    const events = getCachedEvents({ startDate: start.toISOString(), endDate: end.toISOString() });
    res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
    res.end(JSON.stringify({ events, cacheAge: getCacheTimestamp() ? Date.now() - getCacheTimestamp() : null }));
  }

  function saveTimeline(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { date, blocks } = parsed || {};
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) {
        sendJson(res, 400, { error: "Invalid date" });
        return;
      }
      if (!Array.isArray(blocks)) {
        sendJson(res, 400, { error: "blocks must be an array" });
        return;
      }
      const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
      const cleanBlocks = [];
      for (const b of blocks) {
        if (!b || typeof b !== "object") continue;
        const start = String(b.start || "");
        const end = String(b.end || "");
        const title = String(b.title || "").slice(0, 200);
        const notes = String(b.notes || "").slice(0, 2000);
        if (!timeRe.test(start) || !timeRe.test(end)) {
          sendJson(res, 400, { error: `Invalid time in block: ${title || "(untitled)"}` });
          return;
        }
        const clean = {
          id: typeof b.id === "string" && b.id ? b.id : `b_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          start,
          end,
          title,
          notes,
        };
        // Preserve calendar ownership markers — without these the planner-sync
        // job can't tell its own blocks from Steve's and would duplicate them.
        if (b.source === "calendar" && typeof b.calEventId === "string" && b.calEventId) {
          clean.source = "calendar";
          clean.calEventId = b.calEventId;
        }
        cleanBlocks.push(clean);
      }
      cleanBlocks.sort((a, b) => a.start.localeCompare(b.start));
      try {
        await fsMkdir(TIMELINE_DIR, { recursive: true });
        const filePath = join(TIMELINE_DIR, `${date}.json`);
        // The editor doesn't own the all-day pills; carry them through untouched.
        let allDay = [];
        try {
          const prior = JSON.parse(await fsReadFile(filePath, "utf-8"));
          if (Array.isArray(prior.allDay)) allDay = prior.allDay;
        } catch (err) {
          if (err.code !== "ENOENT") throw err;
        }
        const payload = { date, blocks: cleanBlocks, allDay, updatedAt: new Date().toISOString() };
        await fsWriteFile(filePath, JSON.stringify(payload, null, 2), "utf-8");
        sendJson(res, 200, payload);
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  async function refreshTimelineCalendar(req, res) {
    try {
      const parsed = await readJsonRequest(req);
      const date = String(parsed?.date || "");
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        sendJson(res, 400, { error: "Invalid date" });
        return;
      }
      // Pull the calendars first. This endpoint is user-initiated ("refresh"),
      // and reconciling against the 5-minute cache would silently show stale
      // data — edits made in Google seconds ago would appear to be ignored.
      await refreshCalendarCache();

      // With a date: just that day (what the dashboard button asks for, so the
      // day on screen refreshes immediately). Without: the same full window
      // sweep the hourly job performs.
      const result = date
        ? await syncCalendarToPlanner(date)
        : { days: await syncCalendarWindow() };
      sendJson(res, 200, result);
    } catch (err) {
      const status = err.message === "Invalid JSON" ? 400 : 500;
      sendJson(res, status, { error: err.message });
    }
  }

  return {
    routes: [
      { method: "GET", path: "/api/timeline", query: true, name: "timeline.get", handler: timeline },
      { method: "GET", path: "/api/review", query: true, name: "review.get", handler: review },
      { method: "GET", path: "/api/calendar", query: true, name: "calendar.list", handler: calendar },
      { method: "POST", path: "/api/timeline/save", name: "timeline.save", handler: saveTimeline },
      { method: "POST", path: "/api/timeline/refresh-calendar", name: "timeline.refreshCalendar", handler: refreshTimelineCalendar },
    ],
  };
}
