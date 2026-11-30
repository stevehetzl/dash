// ── Library: the whole notebook, one tree ──────────────
// The Library page browses dashbook/ itself rather than four fixed corners of
// it, so one listing, one watcher and one file endpoint serve the lot. Paths
// are relative to dashbook/ — "notes/food/chili.md", "data/reports/pnc/…".
import { watch as fsWatch } from "node:fs";
import { readFile as fsReadFile, readdir as fsReaddir, writeFile as fsWriteFile } from "node:fs/promises";
import { join, extname, normalize, sep } from "node:path";
import { libraryAssist } from "../../docs.js";
import { handleAssistRequest } from "../assist.js";
import { MIME, onJsonBody, sendJson, openSse, sseSend } from "../http.js";

// What the Library page shows of dashbook/. Text it can render and edit;
// the rest it can only display.
const LIBRARY_TEXT_EXTS = new Set([".md", ".json", ".jsonl", ".csv", ".txt"]);
const LIBRARY_BINARY_EXTS = new Set([".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".heic"]);
const LIBRARY_FILE_EXTS = new Set([...LIBRARY_TEXT_EXTS, ...LIBRARY_BINARY_EXTS]);
// Which of those an image model can actually be handed.
const LIBRARY_VIEWABLE_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
// What a markdown file may reference as an image.
const NOTE_ASSET_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico"]);

function isLibraryTextPath(p) {
  return typeof p === "string" && LIBRARY_TEXT_EXTS.has(extname(p).toLowerCase());
}

function isValidLibraryRelPath(p) {
  if (typeof p !== "string") return false;
  if (!LIBRARY_FILE_EXTS.has(extname(p).toLowerCase())) return false;
  if (p.includes("\\") || p.startsWith("/")) return false;
  // Dot-segments are how you climb out, and dot-directories are the ones the
  // listing leaves out — neither is reachable by path either.
  return p.split("/").every((seg) => seg && !seg.startsWith("."));
}

export function createLibraryArea({ onedrivePath }) {
  const NOTEBOOK_DIR = `${onedrivePath}/dashbook`;
  // SSE clients subscribed to library (dashbook file tree + contents) updates
  const libraryClients = new Set();

  async function listLibrary() {
    async function walk(absDir, relDir) {
      const out = { dirs: [], files: [] };
      let entries;
      try {
        entries = await fsReaddir(absDir, { withFileTypes: true });
      } catch {
        return out;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        const childRel = relDir ? `${relDir}/${e.name}` : e.name;
        if (e.isDirectory()) {
          const child = await walk(join(absDir, e.name), childRel);
          out.dirs.push({ name: e.name, path: childRel, dirs: child.dirs, files: child.files });
        } else if (e.isFile() && LIBRARY_FILE_EXTS.has(extname(e.name).toLowerCase())) {
          out.files.push({ name: e.name, path: childRel });
        }
      }
      return out;
    }
    return walk(NOTEBOOK_DIR, "");
  }

  // Every library path, one per line — what Ask Dash is given to work from when
  // no file is open, so it can say where a thing lives without reading anything.
  async function libraryListing() {
    const paths = [];
    (function collect(node) {
      for (const f of node.files) paths.push(f.path);
      for (const d of node.dirs) collect(d);
    })(await listLibrary());
    return paths.sort().join("\n");
  }

  function libraryItemPath(relPath) {
    if (!isValidLibraryRelPath(relPath)) return null;
    const filePath = join(NOTEBOOK_DIR, relPath);
    if (!filePath.startsWith(NOTEBOOK_DIR)) return null;
    return filePath;
  }

  function broadcastLibrary(event, data) {
    for (const res of libraryClients) sseSend(res, event, data);
  }

  // Watch dashbook whole: the list refresh is cheap and covers adds, removes and
  // renames, and a text file that changed goes back out with its new contents so
  // an open file redraws itself. Debounced per path — one save fires the watcher
  // more than once.
  function start() {
    const libraryWatchDebounce = new Map();
    let libraryListDebounce = null;
    try {
      fsWatch(NOTEBOOK_DIR, { recursive: true, persistent: false }, (eventType, filename) => {
        clearTimeout(libraryListDebounce);
        libraryListDebounce = setTimeout(async () => {
          broadcastLibrary("items", { tree: await listLibrary() });
        }, 120);

        if (!filename) return;
        const relPath = filename.split(sep).join("/");
        if (!isLibraryTextPath(relPath) || !isValidLibraryRelPath(relPath)) return;
        clearTimeout(libraryWatchDebounce.get(relPath));
        libraryWatchDebounce.set(
          relPath,
          setTimeout(async () => {
            libraryWatchDebounce.delete(relPath);
            const filePath = libraryItemPath(relPath);
            if (!filePath) return;
            try {
              broadcastLibrary("content", { path: relPath, content: await fsReadFile(filePath, "utf-8") });
            } catch { /* file may have been deleted */ }
          }, 120)
        );
      });
    } catch (err) {
      console.warn(`   ⚠️  Could not watch ${NOTEBOOK_DIR}: ${err.message}`);
    }
  }

  // Images a markdown file references by relative path. Every one of them
  // resolves against dashbook/ — the viewer does that arithmetic before asking.
  async function asset(req, res, url) {
    const rel = decodeURIComponent(url.replace("/api/dashbook/assets/", "").split("?")[0]);
    const safeRel = normalize(rel).replace(/^(\.\.[/\\])+/, "");
    const filePath = join(NOTEBOOK_DIR, safeRel);
    if (!filePath.startsWith(NOTEBOOK_DIR)) {
      res.writeHead(403).end();
      return;
    }
    const ext = extname(filePath).toLowerCase();
    if (!NOTE_ASSET_EXTS.has(ext)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const buf = await fsReadFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "public, max-age=2592000, immutable",
      });
      res.end(buf);
    } catch {
      res.writeHead(404).end();
    }
  }

  async function items(req, res) {
    const tree = await listLibrary();
    res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
    res.end(JSON.stringify({ tree }));
  }

  function stream(req, res) {
    openSse(res);
    listLibrary().then((tree) => sseSend(res, "items", { tree }));
    libraryClients.add(res);
    req.on("close", () => libraryClients.delete(res));
  }

  // One endpoint for everything the Library shows: text comes back as text for
  // the viewer to render, images and PDFs as themselves for <img> and pdf.js.
  async function file(req, res, url) {
    const rel = decodeURIComponent(url.replace("/api/library/file/", "").split("?")[0]);
    const filePath = libraryItemPath(rel);
    if (!filePath) {
      res.writeHead(400).end("Invalid path");
      return;
    }
    try {
      const buf = await fsReadFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[extname(filePath).toLowerCase()] || "application/octet-stream",
        // Text is edited in place and re-pushed over the stream, so it can
        // never come from cache. A binary only changes by being replaced.
        "Cache-Control": isLibraryTextPath(rel) ? "no-cache" : "public, max-age=300",
      });
      res.end(buf);
    } catch {
      res.writeHead(404).end("Not found");
    }
  }

  function save(req, res) {
    onJsonBody(req, res, async (parsed) => {
      const { path: relPath, content } = parsed || {};
      if (!relPath || typeof content !== "string") {
        sendJson(res, 400, { error: "Missing path or content" });
        return;
      }
      const filePath = libraryItemPath(relPath);
      // Text is the only thing the viewer can edit, so it's the only thing
      // this writes — an image or a PDF arriving here is a bug, not a save.
      if (!filePath || !isLibraryTextPath(relPath)) {
        sendJson(res, 400, { error: "Invalid path" });
        return;
      }
      if (relPath.toLowerCase().endsWith(".json")) {
        try { JSON.parse(content); }
        catch (e) {
          sendJson(res, 400, { error: `Invalid JSON: ${e.message}` });
          return;
        }
      }
      try {
        await fsWriteFile(filePath, content, "utf-8");
        sendJson(res, 200, { success: true });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
    });
  }

  // Library: the same helper over whatever file the browser has open. The file
  // is read here rather than posted, so the model works from what's on disk;
  // an open image is handed over as an image. Writes nothing — a proposed file
  // comes back for review and is saved through /api/library/save.
  function assist(req, res) {
    handleAssistRequest(req, res, "library assist", async ({ text, imagePaths, parsed, signal }) => {
      const relPath = String(parsed?.path || "");
      if (!relPath) {
        return libraryAssist({ question: text, imagePaths, listing: await libraryListing(), signal });
      }
      const filePath = libraryItemPath(relPath);
      if (!filePath) throw new Error("Invalid path");
      const ext = extname(relPath).toLowerCase();
      if (isLibraryTextPath(relPath)) {
        let content = "";
        try {
          content = await fsReadFile(filePath, "utf-8");
        } catch (err) {
          if (err.code !== "ENOENT") throw err; // no file yet is an empty one
        }
        return libraryAssist({ question: text, imagePaths, file: relPath, content, kind: "text", signal });
      }
      return libraryAssist({
        question: text,
        imagePaths,
        file: relPath,
        kind: LIBRARY_VIEWABLE_IMAGE_EXTS.has(ext) ? "image" : ext === ".pdf" ? "PDF" : "file",
        // Never pushed onto imagePaths: handleAssistRequest deletes every path
        // in that array once the run is done, and this one is Steve's own file.
        openImagePath: LIBRARY_VIEWABLE_IMAGE_EXTS.has(ext) ? filePath : "",
        signal,
      });
    });
  }

  return {
    start,
    routes: [
      { method: "GET", prefix: "/api/dashbook/assets/", name: "library.asset", handler: asset },
      { method: "GET", path: "/api/library/items", name: "library.items", handler: items },
      { method: "GET", path: "/api/library/stream", name: "library.stream", handler: stream },
      { method: "GET", prefix: "/api/library/file/", name: "library.file", handler: file },
      { method: "POST", path: "/api/library/save", name: "library.save", handler: save },
      { method: "POST", path: "/api/library/assist", name: "library.assist", handler: assist },
    ],
  };
}
