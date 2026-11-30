// Small HTTP helpers shared by the route modules.
import { timingSafeEqual } from "node:crypto";

export const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
};

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * The server binds 0.0.0.0 so the MBP voice agent can reach it over the LAN, which
 * also means anything on the same network can reach it. Loopback is trusted: that is
 * the local voice listener and Tailscale Serve (the iPhone/dashapp path), which proxies
 * tailnet traffic in from 127.0.0.1. Every other caller must send DASH_HTTP_TOKEN in
 * the X-Dash-Token header. If the token is unset, non-loopback requests are refused.
 */
export function createAuthCheck({ token = "" } = {}) {
  return function isAuthorizedRequest(req) {
    if (LOOPBACK.has(req.socket.remoteAddress)) return true;
    if (!token) return false;
    const given = Buffer.from(String(req.headers["x-dash-token"] || ""));
    const expected = Buffer.from(token);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
}

export function readJsonRequest(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

export function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
}

/**
 * Collect the whole body, parse it as JSON and hand it to `fn`. An unparseable
 * body (an empty one included) is answered with 400 {"error":"Invalid JSON"}.
 * Returns straight away; `fn` runs when the body has arrived.
 */
export function onJsonBody(req, res, fn) {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", async () => {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      sendJson(res, 400, { error: "Invalid JSON" });
      return;
    }
    await fn(parsed);
  });
}

export function openSse(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write(": connected\n\n");
}

export function sseSend(res, event, data) {
  const payload = typeof data === "string" ? data : JSON.stringify(data);
  try {
    res.write(`event: ${event}\ndata: ${payload.replace(/\n/g, "\\n")}\n\n`);
  } catch { /* ignore */ }
}

// Write one pre-built SSE payload to every client, ignoring any that have gone.
export function broadcastRaw(clients, payload) {
  for (const res of clients) {
    try { res.write(payload); } catch { /* ignore */ }
  }
}
