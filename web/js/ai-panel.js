// The "Ask Dash" helper panels the Food and Meal Log tabs (and the Library)
// carry, and the photo handling they share with "Add a food". Moved out of app.js.
import { escapeHtml } from "./format.js";

// Matches the server's MAX_LOOKUP_PHOTOS — more than this and the request body
// outgrows the endpoint's cap.
export const NUTRITION_MAX_PHOTOS = 6;

// Phone photos are 5–10 MB; downscale before base64-ing them into the request.
export function downscaleImage(file, maxDim = 1600) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Could not decode that image"));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ── AI helper panels ──────────────────────────────────
// The Food and Meal Log tabs each carry one beside their add button. Both are
// the same thing — a textarea, up to NUTRITION_MAX_PHOTOS photos, one submit,
// and a result area — over a different endpoint; only what comes back and what
// it means to apply it differ, so those are the caller's.
//
// Neither writes anything on its own: an answer may carry proposals, and a
// proposal is written only when its Apply is pressed.
//
// The elements are found by convention from `prefix`: `<prefix>` is the panel,
// `<prefix>-btn` the header toggle, then -text, -file, -photo-name,
// -photo-clear, -photo-list, -submit, -cancel, -clear, -status and -result.
//
// A run can take minutes, so it's cancellable: aborting the fetch closes the
// socket, and the server kills the model process off the back of that.
//
// @param {object}   opts
// @param {string}   opts.prefix    Id prefix shared by the panel's elements.
// @param {string}   opts.endpoint  Where the question is posted.
// @param {string}   opts.busyText  Shown while the model is working.
// @param {Function} [opts.body]    () => extra fields for the request.
// @param {Function} opts.render    (data) => HTML for the result area.
// @param {Function} [opts.onData]  (data) => void, before the render.
// @param {Function} [opts.onRendered] (resultEl) => void, after the render — for
//                                  result markup that needs wiring up.
// @param {Function} [opts.onApply] (event, resultEl) => void, clicks in the result.
// @param {Function} [opts.onOpen]  () => void as the panel opens — where the tab
//                                  closes whatever else it has open.
export function createAiPanel({ prefix, endpoint, busyText, body = () => ({}), render, onData, onRendered, onApply, onOpen }) {
  const el = (suffix) => document.getElementById(`${prefix}-${suffix}`);
  const panelEl = document.getElementById(prefix);
  const btnEl = el("btn");
  const textEl = el("text");
  const fileEl = el("file");
  const photoNameEl = el("photo-name");
  const photoClearEl = el("photo-clear");
  const photoListEl = el("photo-list");
  const submitEl = el("submit");
  const cancelEl = el("cancel");
  const clearEl = el("clear");
  const statusEl = el("status");
  const resultEl = el("result");
  if (!panelEl || !btnEl) return null;

  let photos = [];
  let busy = false;
  let inFlight = null; // AbortController for the run on the wire

  const syncSubmit = () => {
    submitEl.disabled = busy || !(textEl.value.trim() || photos.length);
    cancelEl.hidden = !busy;
    // Clear is for putting the panel back to empty — pointless when it already is.
    clearEl.hidden = busy || !(textEl.value.trim() || photos.length || !resultEl.hidden);
  };
  const setBusy = (isBusy, msg = "") => {
    busy = isBusy;
    syncSubmit();
    submitEl.textContent = isBusy ? "Thinking…" : "Submit";
    statusEl.textContent = msg;
  };
  const renderPhotos = () => {
    photoListEl.innerHTML = photos
      .map(
        (p, i) => `<div class="nutrition-photo-thumb">
          <img src="${escapeHtml(p.data)}" alt="${escapeHtml(p.name)}" />
          <button class="nutrition-photo-remove" type="button" data-index="${i}" title="Remove ${escapeHtml(p.name)}" aria-label="Remove ${escapeHtml(p.name)}">×</button>
        </div>`
      )
      .join("");
    photoListEl.hidden = photos.length === 0;
    photoNameEl.textContent = photos.length ? `${photos.length} photo${photos.length === 1 ? "" : "s"}` : "";
    photoClearEl.hidden = photos.length === 0;
    syncSubmit();
  };

  // Collapsing keeps the question, the photos and the answer — reopening picks
  // up where it left off, and a run in flight keeps running.
  const setOpen = (open) => {
    panelEl.hidden = !open;
    btnEl.classList.toggle("open", open);
    if (!open) return;
    onOpen?.();
    textEl.focus();
  };

  btnEl.addEventListener("click", () => setOpen(panelEl.hidden));

  textEl.addEventListener("input", syncSubmit);

  // Picks append rather than replace, same as the Add food panel — so a camera
  // shot and a gallery pick can be combined.
  fileEl.addEventListener("change", async () => {
    const files = [...(fileEl.files || [])];
    fileEl.value = "";
    if (!files.length) return;
    const room = NUTRITION_MAX_PHOTOS - photos.length;
    if (room <= 0) {
      statusEl.dataset.kind = "error";
      setBusy(false, `Up to ${NUTRITION_MAX_PHOTOS} photos.`);
      return;
    }
    try {
      for (const file of files.slice(0, room)) {
        photos.push({ name: file.name, data: await downscaleImage(file) });
      }
      statusEl.dataset.kind = "";
      setBusy(false, files.length > room ? `Only the first ${room} were added — max ${NUTRITION_MAX_PHOTOS} photos.` : "");
    } catch (err) {
      statusEl.dataset.kind = "error";
      setBusy(false, err.message);
    }
    renderPhotos();
  });

  photoClearEl.addEventListener("click", () => {
    photos = [];
    fileEl.value = "";
    renderPhotos();
  });

  photoListEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".nutrition-photo-remove");
    if (!btn) return;
    photos.splice(Number(btn.dataset.index), 1);
    renderPhotos();
  });

  if (onApply) resultEl.addEventListener("click", (e) => onApply(e, resultEl));

  // Aborting the fetch is what the server watches for, so this cancels the run
  // itself rather than just stopping waiting for it.
  cancelEl.addEventListener("click", () => {
    inFlight?.abort();
  });

  // Back to an empty panel — question, photos and answer together. The question
  // that produced an answer is usually the thing in the way of the next one.
  // `focus` is for the Clear button: applying a proposal clears the panel too,
  // and pulling the caret into it there would yank the page back up.
  const clear = ({ focus = false } = {}) => {
    textEl.value = "";
    photos = [];
    fileEl.value = "";
    resultEl.innerHTML = "";
    resultEl.hidden = true;
    statusEl.dataset.kind = "";
    statusEl.textContent = "";
    onData?.(null);
    renderPhotos();
    if (focus) textEl.focus();
  };

  clearEl.addEventListener("click", () => clear({ focus: true }));

  submitEl.addEventListener("click", async () => {
    resultEl.hidden = true;
    statusEl.dataset.kind = "";
    const controller = new AbortController();
    inFlight = controller;
    setBusy(true, busyText);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: textEl.value.trim(), images: photos.map((p) => p.data), ...body() }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      onData?.(data);
      resultEl.innerHTML = render(data);
      resultEl.hidden = false;
      onRendered?.(resultEl);
      setBusy(false, "");
    } catch (err) {
      const cancelled = err.name === "AbortError";
      statusEl.dataset.kind = cancelled ? "" : "error";
      setBusy(false, cancelled ? "Cancelled." : err.message);
    } finally {
      inFlight = null;
      syncSubmit();
    }
  });

  syncSubmit();
  return { panelEl, resultEl, statusEl, clear, close: () => setOpen(false) };
}

// Applying is the end of a helper's run, so the panel empties itself once
// there's nothing left to apply — the question and the answer that produced it
// are only in the way of the next one. A panel that proposed several things
// stays put until the last of them is in: clearing on the first Apply would
// take the others with it. Left on screen long enough to read the "Saved".
const AI_APPLIED_LINGER_MS = 900;

export function clearAiPanelWhenAllApplied(panel, resultEl) {
  if (!panel) return;
  const cards = resultEl.querySelectorAll(".nutrition-diff");
  if (![...cards].every((c) => c.classList.contains("is-applied"))) return;
  setTimeout(() => {
    // A new run during the wait replaces the result with un-applied cards, and
    // that answer is not the one this apply finished — leave it alone.
    if (resultEl.querySelector(".is-applied")) panel.clear();
  }, AI_APPLIED_LINGER_MS);
}
