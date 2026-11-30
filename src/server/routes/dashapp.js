// The dashapp itself: index.html, its static files, avatars and Telegram images,
// and the page fallback that hands any app route (/planner, /library/…) back
// the app.
import { readFile as fsReadFile, stat as fsStat } from "node:fs/promises";
import { join, extname, normalize, resolve } from "node:path";
import { MIME } from "../http.js";

export function createDashappArea({ rootDir, onedrivePath }) {
  const WEB_DIR = resolve(rootDir, "web");
  const AVATARS_DIR = resolve(rootDir, "avatars");
  const TELEGRAM_IMAGES_DIR = join(onedrivePath, "dashbook", "images", "telegram");

  async function serveStatic(req, res, urlPath, baseDir, prefix) {
    const rel = urlPath.replace(prefix, "").split("?")[0];
    const safeRel = normalize(rel).replace(/^(\.\.[/\\])+/, "");
    const filePath = join(baseDir, safeRel);
    if (!filePath.startsWith(baseDir)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const buf = await fsReadFile(filePath);
      const ct = MIME[extname(filePath).toLowerCase()] || "application/octet-stream";
      res.writeHead(200, { "Content-Type": ct, "Cache-Control": "no-cache" });
      res.end(buf);
    } catch {
      res.writeHead(404).end("Not found");
    }
  }

  // The dashapp is one page whatever the URL says — the routes (/planner,
  // /library/notes/foo.md, "/" for home) are the app's own, resolved in the browser.
  async function serveIndexHtml(res) {
    try {
      let html = (await fsReadFile(join(WEB_DIR, "index.html"))).toString();
      // Cache-bust /web/app.js and /web/styles.css with their mtime so iOS
      // PWAs (which keep WebKit's disk cache across force-quits) always
      // pick up new JS/CSS as soon as the file changes on disk. The modules
      // app.js imports from web/js/ can't carry a ?v=; they rely on the
      // no-cache that serveStatic sends, which makes the browser revalidate.
      const versioned = await Promise.all(
        ["app.js", "styles.css"].map(async (f) => {
          const st = await fsStat(join(WEB_DIR, f)).catch(() => null);
          return [f, st ? Math.floor(st.mtimeMs).toString(36) : Date.now().toString(36)];
        })
      );
      for (const [f, v] of versioned) {
        html = html.replaceAll(`/web/${f}`, `/web/${f}?v=${v}`);
      }
      res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store, must-revalidate" });
      res.end(html);
    } catch {
      res.writeHead(500).end("Dashapp not built");
    }
  }

  const index = (req, res) => serveIndexHtml(res);
  const staticDir = (baseDir, prefix) => (req, res, url) => serveStatic(req, res, url, baseDir, prefix);

  return {
    routes: [
      { method: "GET", path: "/", name: "dashapp.index", handler: index },
      { method: "GET", path: "/index.html", name: "dashapp.index", handler: index },
      { method: "GET", prefix: "/web/", name: "dashapp.web", handler: staticDir(WEB_DIR, "/web/") },
      { method: "GET", prefix: "/avatars/", name: "dashapp.avatars", handler: staticDir(AVATARS_DIR, "/avatars/") },
      { method: "GET", prefix: "/telegram-images/", name: "dashapp.telegramImages", handler: staticDir(TELEGRAM_IMAGES_DIR, "/telegram-images/") },
    ],
    // Anything left that a browser is asking for as a page is a dashapp route —
    // /planner, /library/notes/some/file.md — so hand back the app and let its router read
    // the path. Matching on Accept rather than on the shape of the path is what
    // lets a route carry a filename (/library/notes/foo.md) without being mistaken for a
    // missing static file. Sub-resource requests and unknown /api/ paths don't
    // ask for HTML, so they still 404. This one goes last in the table.
    fallback: {
      method: "GET",
      name: "dashapp.page",
      test: (url, req) => !url.startsWith("/api/") && (req.headers.accept || "").includes("text/html"),
      handler: index,
    },
  };
}
