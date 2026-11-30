import { writeTempImage, removeTempImage } from "../nutrition.js";

// A food lookup takes several photos of the same item (package front, nutrition
// panel, ingredients). Capped so one request can't blow past the body limit.
export const MAX_LOOKUP_PHOTOS = 6;

/**
 * The dashapp's AI helpers share a request shape: a text prompt plus up to
 * MAX_LOOKUP_PHOTOS photos as data URLs, a body far past readJsonRequest's
 * 1 MB cap, and temp image files that have to be cleaned up whichever way the
 * run ends.
 *
 * They're also cancellable: the browser aborts the fetch, which closes the
 * socket, which aborts the run — the model subprocess is killed rather than
 * left to finish into nothing.
 *
 * `run({ text, imagePaths, parsed, signal })` returns the JSON to send back.
 */
export function handleAssistRequest(req, res, label, run) {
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
      res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Invalid JSON" }));
      return;
    }
    const { text = "", images = [] } = parsed || {};
    const photos = (Array.isArray(images) ? images : []).filter(Boolean).slice(0, MAX_LOOKUP_PHOTOS);
    if (!String(text).trim() && !photos.length) {
      res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Ask a question, attach a photo, or both" }));
      return;
    }
    const imagePaths = [];
    const controller = new AbortController();
    // The browser hanging up is the cancel: nobody is waiting for this answer,
    // so stop paying for it.
    const onClose = () => { if (!res.writableFinished) controller.abort(); };
    res.on("close", onClose);
    try {
      for (const photo of photos) imagePaths.push(await writeTempImage(photo));
      const result = await run({ text: String(text), imagePaths, parsed, signal: controller.signal });
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
    } catch (err) {
      if (controller.signal.aborted) console.log(`   ⏹  ${label} cancelled`);
      else {
        console.error(`   ⚠️  ${label} failed: ${err.message}`);
        if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" }).end(JSON.stringify({ error: err.message }));
      }
    } finally {
      res.off("close", onClose);
      for (const p of imagePaths) await removeTempImage(p);
    }
  });
  req.on("error", () => {
    if (!res.headersSent) res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Request too large" }));
  });
}
