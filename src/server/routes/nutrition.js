// Nutrition: the food table (raw.csv), meal logs and food groups.
import { readFile as fsReadFile } from "node:fs/promises";
import {
  lookupFood, nutritionAssist, logAssist, appendFoodRow, replaceFoodRow, buildFoodRecord, readNutritionTable,
  writeTempImage, removeTempImage, readGroupsWithTotals, saveGroup, deleteGroup, deleteFoodRow, readLogsWithTotals,
  saveLog, deleteLog, readTargetsConfig, writeTargetsItem, rescaleFoodReferences, renameFoodReferences, countFoodReferences,
} from "../../nutrition.js";
import { handleAssistRequest, MAX_LOOKUP_PHOTOS } from "../assist.js";
import { MIME, onJsonBody, sendJson } from "../http.js";

export function createNutritionArea({ onedrivePath }) {
  // Nutrient reference table, exported from the "raw" tab of nutrition.xlsm.
  const NUTRITION_FILE = `${onedrivePath}/dashbook/nutrition/raw.csv`;

  // ── GET ──
  function readJson(read) {
    return async (req, res) => {
      try {
        const data = await read();
        res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
        res.end(JSON.stringify(data));
      } catch (err) {
        res.writeHead(500, { "Content-Type": MIME[".json"] }).end(JSON.stringify({ error: err.message }));
      }
    };
  }

  // How many logged entries point at a food. The food editor asks before
  // redefining a serving, so it needs the count the moment Save is pressed —
  // the Nutrition tab doesn't otherwise hold the groups or days that use it.
  async function references(req, res, url) {
    try {
      const item = new URL(url, "http://localhost").searchParams.get("item") || "";
      res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ count: await countFoodReferences(item) }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": MIME[".json"] }).end(JSON.stringify({ error: err.message }));
    }
  }

  async function table(req, res) {
    try {
      const content = await fsReadFile(NUTRITION_FILE, "utf-8");
      // Which rows are the daily target and its floor and ceiling — all three
      // renameable, so the dashapp can't know them from constants. Headers
      // rather than a wrapper object: the body is the CSV itself and the tab
      // parses it as text.
      const targets = await readTargetsConfig();
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Targets-Item": encodeURIComponent(targets.item),
        "X-Targets-Min": encodeURIComponent(targets.min),
        "X-Targets-Max": encodeURIComponent(targets.max),
      });
      res.end(content);
    } catch {
      res.writeHead(404).end("Not found");
    }
  }

  // ── POST ──

  // Look up a food from text and/or photos of it. Returns the proposed
  // row for review — the write happens in /api/nutrition/add after Steve confirms.
  function lookup(req, res) {
    // Photos push well past readJsonRequest's 1 MB cap.
    let body = "";
    let tooBig = false;
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 24_000_000 && !tooBig) { tooBig = true; req.destroy(); }
    });
    req.on("end", async () => {
      if (tooBig) return;
      let parsed;
      try { parsed = JSON.parse(body); } catch {
        sendJson(res, 400, { error: "Invalid JSON" });
        return;
      }
      // `image` is the old single-photo shape; `images` is the current one.
      const { text = "", image = "", images = [] } = parsed || {};
      const photos = [image, ...(Array.isArray(images) ? images : [])].filter(Boolean).slice(0, MAX_LOOKUP_PHOTOS);
      if (!String(text).trim() && !photos.length) {
        sendJson(res, 400, { error: "Provide a description, a photo, or both" });
        return;
      }
      const imagePaths = [];
      try {
        for (const photo of photos) imagePaths.push(await writeTempImage(photo));
        const result = await lookupFood({ description: String(text), imagePaths });
        sendJson(res, 200, result);
      } catch (err) {
        console.error(`   ⚠️  nutrition lookup failed: ${err.message}`);
        sendJson(res, 500, { error: err.message });
      } finally {
        for (const p of imagePaths) await removeTempImage(p);
      }
    });
    req.on("error", () => {
      if (!res.headersSent) sendJson(res, 400, { error: "Request too large" });
    });
  }

  // The food tab's general AI helper — a question about the table
  // rather than a lookup of one food. Answers in prose, and when Steve asked for
  // a change it also returns proposed rows (usually the daily target/min/max).
  // Like the lookup, it writes nothing: proposals go through /api/nutrition/add.
  function assist(req, res) {
    handleAssistRequest(req, res, "nutrition assist", ({ text, imagePaths, signal }) =>
      nutritionAssist({ question: text, imagePaths, signal }),
    );
  }

  // Meal log: the same helper over the logged days — review the day on
  // screen against the daily target, edit it, or build a new one from the foods
  // in raw.csv. Proposed logs are applied through /api/food-logs/save.
  function logAssistRoute(req, res) {
    handleAssistRequest(req, res, "food log assist", ({ text, imagePaths, parsed, signal }) =>
      logAssist({ question: text, imagePaths, logId: String(parsed?.logId || ""), signal }),
    );
  }

  // Commit a reviewed food to the CSV. The record is re-normalized
  // server-side so the file stays well-formed regardless of what the client sends.
  function add(req, res) {
    onJsonBody(req, res, async (parsed) => {
      // `replaceItem` is the row being replaced, when that isn't the name the
      // record now carries — i.e. a rename. `rescale` is the factor the row's
      // serving moved by, when redefining it has to take the entries that
      // reference it along — see rescaleFoodReferences.
      const { food, replace = false, replaceItem = "", rescale = 1 } = parsed || {};
      if (!food || typeof food !== "object") {
        sendJson(res, 400, { error: "Missing food" });
        return;
      }
      try {
        const { header } = await readNutritionTable();
        // Which of the three daily rows this is, if it is one — needed before
        // the write (blanks are kept only there) and again after it (a rename
        // has to take the pointer along).
        const targets = await readTargetsConfig();
        const role = replace && replaceItem
          ? Object.keys(targets).find((r) => targets[r].toLowerCase() === replaceItem.toLowerCase())
          : undefined;
        const record = buildFoodRecord(header, food, { allowBlank: Boolean(role) });
        const line = replace ? await replaceFoodRow(record, replaceItem) : await appendFoodRow(record);
        const name = record[header[0].trim()];
        let rescaled = 0;
        let renamed = 0;
        // Renaming the target, min or max row moves its pointer with it —
        // nothing else identifies those rows, so leaving a pointer behind would
        // unpin one.
        if (replace && replaceItem) {
          if (role) await writeTargetsItem(name, role);
          // Rescale before the rename: both address entries by name, and after
          // a rename the old one no longer finds them.
          const factor = Number(rescale);
          if (Number.isFinite(factor) && factor > 0 && factor !== 1) {
            rescaled = await rescaleFoodReferences(replaceItem, factor);
          }
          renamed = await renameFoodReferences(replaceItem, name);
        }
        sendJson(res, 200, { success: true, item: name, line, rescaled, renamed });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  function remove(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { index, item } = parsed || {};
      try {
        const result = await deleteFoodRow({ index, item });
        sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
    });
  }

  function logSave(req, res) {
    onJsonBody(req, res, async (parsed) => {
      try {
        const log = await saveLog(parsed || {});
        sendJson(res, 200, { success: true, log });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
    });
  }

  function logDelete(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { id } = parsed || {};
      if (!id) {
        sendJson(res, 400, { error: "Missing id" });
        return;
      }
      try {
        const result = await deleteLog(id);
        sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        sendJson(res, 404, { error: err.message });
      }
    });
  }

  function groupSave(req, res) {
    onJsonBody(req, res, async (parsed) => {
      try {
        const group = await saveGroup(parsed || {});
        sendJson(res, 200, { success: true, group });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
    });
  }

  function groupDelete(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { id } = parsed || {};
      if (!id) {
        sendJson(res, 400, { error: "Missing id" });
        return;
      }
      try {
        // Resolve before writing the head — writeHead runs before the argument
        // is evaluated, so awaiting inline would commit a 200 we can't take back.
        const result = await deleteGroup(id);
        sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        sendJson(res, 404, { error: err.message });
      }
    });
  }

  return {
    routes: [
      { method: "GET", path: "/api/food-logs", name: "foodLogs.list", handler: readJson(readLogsWithTotals) },
      { method: "GET", path: "/api/groups", name: "groups.list", handler: readJson(readGroupsWithTotals) },
      { method: "GET", prefix: "/api/nutrition/references", name: "nutrition.references", handler: references },
      { method: "GET", path: "/api/nutrition", name: "nutrition.table", handler: table },
      { method: "POST", path: "/api/nutrition/lookup", name: "nutrition.lookup", handler: lookup },
      { method: "POST", path: "/api/nutrition/assist", name: "nutrition.assist", handler: assist },
      { method: "POST", path: "/api/nutrition/add", name: "nutrition.add", handler: add },
      { method: "POST", path: "/api/nutrition/delete", name: "nutrition.delete", handler: remove },
      { method: "POST", path: "/api/food-logs/assist", name: "foodLogs.assist", handler: logAssistRoute },
      { method: "POST", path: "/api/food-logs/save", name: "foodLogs.save", handler: logSave },
      { method: "POST", path: "/api/food-logs/delete", name: "foodLogs.delete", handler: logDelete },
      { method: "POST", path: "/api/groups/save", name: "groups.save", handler: groupSave },
      { method: "POST", path: "/api/groups/delete", name: "groups.delete", handler: groupDelete },
    ],
  };
}
