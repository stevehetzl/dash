// Scheduled jobs (JOBS_DYNAMIC.json) and the system page: the system jobs config
// and the pm2 restart button.
import { watch as fsWatch } from "node:fs";
import { readFile as fsReadFile, writeFile as fsWriteFile, mkdir as fsMkdir, stat as fsStat } from "node:fs/promises";
import { join, dirname, basename, sep } from "node:path";
import { exec } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readConfig as readJobsConfig, writeConfig as writeJobsConfig } from "../../tools/dynamic-jobs/skill.js";
import { MIME, readJsonRequest, onJsonBody, sendJson, openSse, broadcastRaw } from "../http.js";

const UPDATABLE_FIELDS = ["prompt", "time", "type", "days", "date", "day_of_month", "enabled", "title"];

export function createJobsArea({ rootDir, onedrivePath }) {
  const JOBS_PATH = `${onedrivePath}/dashbook/dash/config/JOBS_DYNAMIC.json`;
  const SYSTEM_JOBS_PATHS = [
    join(onedrivePath, "dashbook", "dash", "config", "JOBS_SYSTEM.json"),
    join(onedrivePath, "dashbook", "dash", "config", "jobs_system.json"),
  ];
  // SSE clients subscribed to jobs updates
  const jobsClients = new Set();

  async function readJobsRaw() {
    try {
      return await fsReadFile(JOBS_PATH, "utf-8");
    } catch {
      return JSON.stringify({ jobs: [] });
    }
  }

  async function resolveSystemJobsPath() {
    for (const filePath of SYSTEM_JOBS_PATHS) {
      try {
        const info = await fsStat(filePath);
        if (info.isFile()) return filePath;
      } catch {}
    }
    return SYSTEM_JOBS_PATHS[0];
  }

  function displayConfigPath(filePath) {
    const base = `${onedrivePath}${sep}`;
    return filePath.startsWith(base) ? filePath.slice(base.length) : filePath;
  }

  async function readSystemJobsConfig() {
    const filePath = await resolveSystemJobsPath();
    try {
      const raw = await fsReadFile(filePath, "utf-8");
      return { config: JSON.parse(raw), path: displayConfigPath(filePath) };
    } catch (err) {
      if (err.code === "ENOENT") return { config: { jobs: {} }, path: displayConfigPath(filePath) };
      throw err;
    }
  }

  function validateSystemJobsConfig(config) {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("Config must be a JSON object");
    }
    if (!config.jobs || typeof config.jobs !== "object" || Array.isArray(config.jobs)) {
      throw new Error("Config must include a jobs object");
    }
  }

  async function writeSystemJobsConfig(config) {
    validateSystemJobsConfig(config);
    const filePath = await resolveSystemJobsPath();
    await fsMkdir(dirname(filePath), { recursive: true });
    await fsWriteFile(filePath, JSON.stringify(config, null, 2) + "\n", "utf-8");
    return { config, path: displayConfigPath(filePath) };
  }

  function broadcastJobs(raw) {
    broadcastRaw(jobsClients, `event: update\ndata: ${raw.replace(/\n/g, "")}\n\n`);
  }

  // Watch the jobs file and push updates to all SSE clients.
  // Watch the parent directory, not the file: fs.watch on a file silently dies
  // when the file is replaced by rename (OneDrive sync, atomic writes).
  // fs.watch can fire multiple times per change; debounce briefly.
  function start() {
    let watchDebounce = null;
    try {
      const jobsFileName = basename(JOBS_PATH);
      fsWatch(dirname(JOBS_PATH), { persistent: false }, (eventType, filename) => {
        if (filename && filename !== jobsFileName) return;
        clearTimeout(watchDebounce);
        watchDebounce = setTimeout(async () => {
          const raw = await readJobsRaw();
          broadcastJobs(raw);
        }, 100);
      });
    } catch (err) {
      console.warn(`   ⚠️  Could not watch jobs file: ${err.message}`);
    }
  }

  // ── GET ──
  async function list(req, res) {
    const raw = await readJobsRaw();
    res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
    res.end(raw);
  }

  function stream(req, res) {
    openSse(res);
    // Send current state immediately
    readJobsRaw().then((raw) => {
      res.write(`event: update\ndata: ${raw.replace(/\n/g, "")}\n\n`);
    });
    jobsClients.add(res);
    req.on("close", () => jobsClients.delete(res));
  }

  async function getSystemConfig(req, res) {
    try {
      const data = await readSystemJobsConfig();
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(JSON.stringify(data));
    } catch (err) {
      res.writeHead(500, { "Content-Type": MIME[".json"] });
      res.end(JSON.stringify({ error: err.message }));
    }
  }

  // ── POST ──
  async function saveSystemConfig(req, res) {
    try {
      const parsed = await readJsonRequest(req);
      const config = parsed?.config || parsed;
      const saved = await writeSystemJobsConfig(config);
      sendJson(res, 200, { ok: true, ...saved });
    } catch (err) {
      const status = err.message === "Invalid JSON" || err.message.includes("Config must") ? 400 : 500;
      sendJson(res, status, { error: err.message });
    }
  }

  function restart(req, res) {
    sendJson(res, 202, { ok: true, command: "npm run pm2:restart" });
    setTimeout(() => {
      exec("npm run pm2:restart", { cwd: rootDir }, (err, stdout, stderr) => {
        if (err) {
          console.error("System restart failed:", err.message);
          if (stderr) console.error(stderr.trim());
          return;
        }
        if (stdout) console.log(stdout.trim());
        if (stderr) console.warn(stderr.trim());
      });
    }, 250);
  }

  function create(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { prompt, type, time } = parsed || {};
      if (!prompt || !type || !time) {
        sendJson(res, 400, { error: "Missing prompt, type, or time" });
        return;
      }
      try {
        const config = await readJobsConfig();
        const job = {
          id: randomUUID().slice(0, 8),
          type,
          prompt: prompt.trim(),
          time,
          ...(parsed.date && { date: parsed.date }),
          ...(parsed.days && parsed.days.length > 0 && { days: parsed.days }),
          ...(parsed.day_of_month != null && { day_of_month: parsed.day_of_month }),
          createdAt: new Date().toISOString(),
        };
        config.jobs.push(job);
        await writeJobsConfig(config);
        sendJson(res, 200, { success: true, job });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  function remove(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { id } = parsed || {};
      if (!id) {
        sendJson(res, 400, { error: "Missing id" });
        return;
      }
      try {
        const config = await readJobsConfig();
        const before = config.jobs.length;
        config.jobs = config.jobs.filter((j) => j.id !== id);
        if (config.jobs.length === before) {
          sendJson(res, 404, { error: "Job not found" });
          return;
        }
        await writeJobsConfig(config);
        sendJson(res, 200, { success: true, removed: id });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  function toggle(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { id, enabled } = parsed || {};
      if (!id || typeof enabled !== "boolean") {
        sendJson(res, 400, { error: "Missing id or enabled" });
        return;
      }
      try {
        const config = await readJobsConfig();
        const job = config.jobs.find((j) => j.id === id);
        if (!job) {
          sendJson(res, 404, { error: "Job not found" });
          return;
        }
        job.enabled = enabled;
        await writeJobsConfig(config);
        sendJson(res, 200, { success: true, id, enabled });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  function updatePrompt(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { id, prompt } = parsed || {};
      if (!id || typeof prompt !== "string" || !prompt.trim()) {
        sendJson(res, 400, { error: "Missing id or prompt" });
        return;
      }
      try {
        const config = await readJobsConfig();
        const job = config.jobs.find((j) => j.id === id);
        if (!job) {
          sendJson(res, 404, { error: "Job not found" });
          return;
        }
        job.prompt = prompt.trim();
        await writeJobsConfig(config);
        sendJson(res, 200, { success: true, id, prompt: job.prompt });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  function update(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { id, ...fields } = parsed || {};
      if (!id) {
        sendJson(res, 400, { error: "Missing id" });
        return;
      }
      try {
        const config = await readJobsConfig();
        const job = config.jobs.find((j) => j.id === id);
        if (!job) {
          sendJson(res, 404, { error: "Job not found" });
          return;
        }
        for (const key of Object.keys(fields)) {
          if (UPDATABLE_FIELDS.includes(key)) job[key] = fields[key];
        }
        await writeJobsConfig(config);
        sendJson(res, 200, { success: true, job });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  return {
    start,
    routes: [
      { method: "GET", path: "/api/jobs", name: "jobs.list", handler: list },
      { method: "GET", path: "/api/jobs/stream", name: "jobs.stream", handler: stream },
      { method: "GET", path: "/api/system/jobs-config", name: "system.jobsConfig", handler: getSystemConfig },
      { method: "POST", path: "/api/jobs/create", name: "jobs.create", handler: create },
      { method: "POST", path: "/api/jobs/delete", name: "jobs.delete", handler: remove },
      { method: "POST", path: "/api/jobs/toggle", name: "jobs.toggle", handler: toggle },
      { method: "POST", path: "/api/jobs/update-prompt", name: "jobs.updatePrompt", handler: updatePrompt },
      { method: "POST", path: "/api/jobs/update", name: "jobs.update", handler: update },
      { method: "POST", path: "/api/system/jobs-config", name: "system.saveJobsConfig", handler: saveSystemConfig },
      { method: "POST", path: "/api/system/restart", name: "system.restart", handler: restart },
    ],
  };
}
