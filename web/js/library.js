// The Library tab: one browser over the whole of dashbook — notes, dash files,
// reports, images, everything. A path here is relative to dashbook itself:
// "notes/food/x.md". Also the editor for its text files (with the mobile edit
// bar) and its Ask Dash helper.
//
// web/app.js connects the stream at start-up; setTab in web/js/nav.js calls
// loadLibraryItems when the tab opens, updateMdFooterVisible on every tab
// change, and reads currentLibraryPath for the URL; composer.js reads
// getActiveFile.
import { escapeHtml, attrEscape, encodePath } from "./format.js";
import { currentTab } from "./current-tab.js";
import { clearAiPanelWhenAllApplied, createAiPanel } from "./ai-panel.js";
import {
  LIBRARY_IMAGE_EXTS, findLibraryInTree, highlightJson, isJsonPath, isLibraryTextPath, isPdfPath, libraryAncestors,
  libraryExt, countLibraryFiles, renderCsvTable, renderLibraryTree, resolveLibraryImageSrc,
} from "./library-format.js";
import { routeLibraryPath } from "./route.js";

const mainEl = document.querySelector("main");
const libraryListEl = document.getElementById("library-list");
const libraryBodyEl = document.getElementById("library-body");
const libraryContentEl = document.getElementById("library-content");
const libraryPlaceholderEl = document.getElementById("library-placeholder");
const libraryEditBtn = document.getElementById("library-edit-btn");
const libraryFileNameEl = document.getElementById("library-file-name");
const librarySidebar = document.getElementById("library-sidebar");
const librarySidebarToggle = document.getElementById("library-sidebar-toggle");
const libraryExpandAllBtn = document.getElementById("library-expand-all");

// Sidebar collapse — expanded by default, and on mobile it folds itself away
// as soon as a file is opened.
let librarySidebarExpanded = true;
function applyLibrarySidebarState() {
  librarySidebar.classList.toggle("collapsed", !librarySidebarExpanded);
  librarySidebarToggle.classList.toggle("collapsed", !librarySidebarExpanded);
  librarySidebarToggle.setAttribute("aria-expanded", String(librarySidebarExpanded));
  libraryListEl.hidden = !librarySidebarExpanded;
  libraryExpandAllBtn.hidden = !librarySidebarExpanded;
}
applyLibrarySidebarState();
librarySidebarToggle.addEventListener("click", () => {
  librarySidebarExpanded = !librarySidebarExpanded;
  applyLibrarySidebarState();
});

// Expand/collapse all folders
function updateLibraryExpandAllIcon() {
  const allDirs = libraryListEl.querySelectorAll(".notes-dir-toggle");
  const anyExpanded = allDirs.length > 0 && [...allDirs].some((btn) => libraryExpandedDirs.has(btn.dataset.dir));
  const plusLine = libraryExpandAllBtn.querySelector(".library-expand-plus");
  if (plusLine) plusLine.style.display = anyExpanded ? "none" : "";
  libraryExpandAllBtn.title = anyExpanded ? "Collapse all" : "Expand all";
}
libraryExpandAllBtn.addEventListener("click", () => {
  const allDirs = libraryListEl.querySelectorAll(".notes-dir-toggle");
  const anyExpanded = [...allDirs].some((btn) => libraryExpandedDirs.has(btn.dataset.dir));
  if (!anyExpanded) {
    allDirs.forEach((btn) => libraryExpandedDirs.add(btn.dataset.dir));
  } else {
    libraryExpandedDirs.clear();
  }
  persistLibraryExpanded();
  renderLibraryList(knownLibraryTree);
  updateLibraryExpandAllIcon();
});

// The open library file, relative to dashbook: "notes/food/chili.md".
export let currentLibraryPath = null;
let libraryLoaded = false;
let knownLibraryTree = { dirs: [], files: [] };
// Which folders are open. Remembered across visits — the tree is the whole
// notebook, and reopening it fully collapsed every time buries everything.
const libraryExpandedDirs = new Set();
try {
  const saved = JSON.parse(localStorage.getItem("library-expanded-dirs") || "[]");
  if (Array.isArray(saved)) for (const d of saved) libraryExpandedDirs.add(d);
} catch {}
function persistLibraryExpanded() {
  try { localStorage.setItem("library-expanded-dirs", JSON.stringify([...libraryExpandedDirs])); } catch {}
}
// The open file's text as it is on disk — what Edit starts from and what
// Cancel puts back. Empty for anything that isn't text.
let libraryRawText = "";

function enterEditMode(bodyEl, editBtn, rawMd, onSave) {
  const ta = document.createElement("textarea");
  ta.className = "md-edit-textarea";
  ta.value = rawMd;
  bodyEl.innerHTML = "";
  bodyEl.appendChild(ta);
  ta.style.height = "0";
  ta.style.height = Math.max(300, ta.scrollHeight) + "px";
  ta.addEventListener("input", () => {
    ta.style.height = "0";
    ta.style.height = Math.max(300, ta.scrollHeight) + "px";
  });

  const actions = editBtn.parentElement;
  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = "Cancel";
  cancelBtn.className = "md-edit-btn";
  const saveBtn = document.createElement("button");
  saveBtn.textContent = "Save";
  saveBtn.className = "md-edit-btn md-save-btn";
  editBtn.hidden = true;
  actions.appendChild(cancelBtn);
  actions.appendChild(saveBtn);
  setMdMobileEditingState(true);

  function cleanup() {
    cancelBtn.remove();
    saveBtn.remove();
    editBtn.hidden = false;
    setMdMobileEditingState(false);
  }
  cancelBtn.addEventListener("click", () => {
    cleanup();
    onSave(null);
  });
  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    cancelBtn.disabled = true;
    saveBtn.textContent = "Saving…";
    const ok = await onSave(ta.value);
    if (ok) {
      cleanup();
    } else {
      saveBtn.disabled = false;
      cancelBtn.disabled = false;
      saveBtn.textContent = "Save";
    }
  });
}

const mdMobileFooterEl = document.getElementById("md-mobile-footer");
const mdMobileFooterNameEl = document.getElementById("md-mobile-footer-name");
const mdMobileCloseBtn = document.getElementById("md-mobile-close-btn");
const mdMobileEditBtn = document.getElementById("md-mobile-edit-btn");
const mdMobileCancelBtn = document.getElementById("md-mobile-cancel-btn");
const mdMobileSaveBtn = document.getElementById("md-mobile-save-btn");

function setMdMobileEditingState(editing) {
  mdMobileCloseBtn.hidden = editing;
  mdMobileEditBtn.hidden = editing;
  mdMobileCancelBtn.hidden = !editing;
  mdMobileSaveBtn.hidden = !editing;
}

// The mobile edit bar stands in for the in-tab one, so it's on screen exactly
// when there's something to edit — an open text file, never an image or a PDF.
// Editability, not the Edit button's own `hidden`: that goes down while the
// editor is open, and the bar has to stay up through it.
function activeMdContext() {
  if (currentTab !== "library" || !currentLibraryPath) return null;
  if (!isLibraryTextPath(currentLibraryPath)) return null;
  return { name: currentLibraryPath, editBtn: libraryEditBtn };
}

export function updateMdFooterVisible() {
  const ctx = activeMdContext();
  document.body.classList.toggle("md-footer-visible", !!ctx);
  if (ctx) {
    mdMobileFooterEl.hidden = false;
    mdMobileFooterNameEl.textContent = ctx.name;
    setMdMobileEditingState(!!ctx.editBtn.parentElement.querySelector(".md-edit-btn:not(#library-edit-btn)"));
  } else {
    mdMobileFooterEl.hidden = true;
    setMdMobileEditingState(false);
  }
}

mdMobileCloseBtn.addEventListener("click", () => {
  if (currentTab !== "library") return;
  deselectLibraryItem();
  // Closing a file puts the browser back — otherwise you'd be left staring at
  // the placeholder with no way back to the list but the toggle.
  if (!librarySidebarExpanded) {
    librarySidebarExpanded = true;
    applyLibrarySidebarState();
  }
});
mdMobileEditBtn.addEventListener("click", () => {
  const ctx = activeMdContext();
  if (ctx) ctx.editBtn.click();
});
mdMobileCancelBtn.addEventListener("click", () => {
  const ctx = activeMdContext();
  if (!ctx) return;
  const cancel = [...ctx.editBtn.parentElement.querySelectorAll(".md-edit-btn")]
    .find((b) => b !== ctx.editBtn && b.textContent === "Cancel");
  cancel?.click();
});
mdMobileSaveBtn.addEventListener("click", () => {
  const ctx = activeMdContext();
  if (!ctx) return;
  const save = ctx.editBtn.parentElement.querySelector(".md-edit-btn.md-save-btn");
  save?.click();
});

// Let a textarea grow with its content instead of scrolling inside a fixed box.
function autoGrowTextarea(ta) {
  const fit = () => {
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
  };
  ta.addEventListener("input", fit);
  fit();
  return fit;
}

let pdfJsConfigured = false;
function configurePdfJs() {
  if (pdfJsConfigured || !window.pdfjsLib) return;
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  pdfJsConfigured = true;
}

async function renderPdf(path) {
  if (!window.pdfjsLib) {
    libraryBodyEl.innerHTML = `<div class="empty">PDF viewer failed to load.</div>`;
    return;
  }
  configurePdfJs();
  const url = `/api/library/file/${encodePath(path)}`;
  try {
    const pdf = await window.pdfjsLib.getDocument(url).promise;
    if (currentLibraryPath !== path) return;
    libraryBodyEl.innerHTML = "";
    const pages = document.createElement("div");
    pages.className = "pdf-pages";
    libraryBodyEl.appendChild(pages);
    const targetWidth = pages.clientWidth || libraryBodyEl.clientWidth || 800;
    const dpr = window.devicePixelRatio || 1;
    for (let i = 1; i <= pdf.numPages; i++) {
      if (currentLibraryPath !== path) return;
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const scale = targetWidth / base.width;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.className = "pdf-page";
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      pages.appendChild(canvas);
      const ctx = canvas.getContext("2d");
      await page.render({
        canvasContext: ctx,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      }).promise;
    }
  } catch (err) {
    if (currentLibraryPath === path) {
      libraryBodyEl.innerHTML = `<div class="empty">Failed to load PDF: ${escapeHtml(err.message)}</div>`;
    }
  }
}

// Images a markdown file names by relative path go through the dashbook asset
// endpoint (see resolveLibraryImageSrc); anything it can't resolve is left alone.
function rewriteRelativeImages(container, filePath) {
  container.querySelectorAll("img").forEach((img) => {
    const src = resolveLibraryImageSrc(img.getAttribute("src") || "", filePath);
    if (!src) return;
    img.setAttribute("src", src);
    img.setAttribute("loading", "lazy");
  });
}

function sizeReportTable() {
  const wrap = libraryBodyEl.querySelector(".report-table-wrap");
  if (!wrap) return;
  // On narrow screens the sidebar/content stack vertically; let the table
  // grow to its natural height and rely on page scroll instead.
  if (window.innerWidth < 800) {
    wrap.style.maxHeight = "";
    return;
  }
  const wrapTop = wrap.getBoundingClientRect().top;
  const mainBottom = mainEl.getBoundingClientRect().bottom;
  const cardPad = 24;
  const available = mainBottom - wrapTop - cardPad;
  wrap.style.maxHeight = Math.max(200, available) + "px";
}

let reportResizeHandler = null;
function installReportResizeHandler() {
  if (reportResizeHandler) return;
  reportResizeHandler = () => {
    clearTimeout(reportResizeHandler._t);
    reportResizeHandler._t = setTimeout(sizeReportTable, 80);
  };
  window.addEventListener("resize", reportResizeHandler);
}

function renderLibraryList(tree) {
  knownLibraryTree = tree || { dirs: [], files: [] };
  // Preserve sidebar collapsed state across re-renders
  libraryListEl.hidden = !librarySidebarExpanded;
  if (countLibraryFiles(knownLibraryTree) === 0) {
    libraryListEl.innerHTML = `<li class="empty">Nothing here.</li>`;
  } else {
    libraryListEl.innerHTML = renderLibraryTree(knownLibraryTree, 0, {
      expandedDirs: libraryExpandedDirs,
      activePath: currentLibraryPath,
    });
    libraryListEl.querySelectorAll(".note-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (isLibraryEditing() && !confirm("Discard unsaved changes?")) return;
        if (btn.dataset.path === currentLibraryPath) {
          deselectLibraryItem();
        } else {
          loadLibraryItem(btn.dataset.path);
          if (window.matchMedia("(max-width: 799px)").matches) {
            if (librarySidebarExpanded) {
              librarySidebarExpanded = false;
              applyLibrarySidebarState();
            }
            mainEl.scrollTo({ top: 0, behavior: "smooth" });
          }
        }
      });
    });
    libraryListEl.querySelectorAll(".notes-dir-toggle").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = btn.dataset.dir;
        const wasExpanded = libraryExpandedDirs.has(p);
        const isMobile = window.matchMedia("(max-width: 799px)").matches;
        if (wasExpanded) {
          libraryExpandedDirs.delete(p);
        } else if (isMobile) {
          // Mobile: only one branch open at a time. Keep ancestors of the
          // newly-expanded folder so it stays visible; collapse everything else.
          libraryExpandedDirs.clear();
          const parts = p.split("/");
          for (let i = 1; i <= parts.length; i++) {
            libraryExpandedDirs.add(parts.slice(0, i).join("/"));
          }
        } else {
          libraryExpandedDirs.add(p);
        }
        persistLibraryExpanded();
        if (!wasExpanded && isMobile) {
          renderLibraryList(knownLibraryTree);
        } else {
          const sublist = btn.parentElement.querySelector(":scope > .notes-sublist");
          btn.classList.toggle("expanded", !wasExpanded);
          btn.setAttribute("aria-expanded", String(!wasExpanded));
          btn.querySelector(".notes-dir-caret").textContent = wasExpanded ? "▸" : "▾";
          if (sublist) sublist.hidden = wasExpanded;
        }
        updateLibraryExpandAllIcon();
      });
    });
  }
  updateLibraryExpandAllIcon();
  updateLibraryActiveDirs();
  // First time we have data, honor any file deep-linked in the URL
  if (!libraryLoaded) {
    libraryLoaded = true;
    const deep = routeLibraryPath(location.pathname);
    if (deep && findLibraryInTree(knownLibraryTree, deep)) loadLibraryItem(deep);
  }
}

function expandLibraryAncestorsFor(path) {
  let changed = false;
  for (const acc of libraryAncestors(path)) {
    if (!libraryExpandedDirs.has(acc)) {
      libraryExpandedDirs.add(acc);
      changed = true;
    }
  }
  if (changed) persistLibraryExpanded();
  return changed;
}

function updateLibraryActiveDirs() {
  libraryListEl.querySelectorAll(".notes-dir-toggle").forEach((btn) => {
    btn.classList.remove("has-active");
  });
  if (!currentLibraryPath) return;
  for (const acc of libraryAncestors(currentLibraryPath)) {
    const btn = libraryListEl.querySelector(`.notes-dir-toggle[data-dir="${CSS.escape(acc)}"]`);
    if (btn) btn.classList.add("has-active");
  }
}

function renderLibraryContent(path, content) {
  libraryRawText = content;
  const ext = libraryExt(path);
  if (ext === ".csv") {
    libraryBodyEl.innerHTML = renderCsvTable(content);
    installReportResizeHandler();
    // Measure after layout settles.
    requestAnimationFrame(sizeReportTable);
    return;
  }
  if (ext === ".json") {
    try {
      JSON.parse(content);
      libraryBodyEl.innerHTML = `<pre class="json-viewer">${highlightJson(content)}</pre>`;
    } catch (err) {
      libraryBodyEl.innerHTML = `<pre class="json-viewer json-invalid">${escapeHtml(content)}</pre><div class="empty">⚠ Invalid JSON: ${escapeHtml(err.message)}</div>`;
    }
    return;
  }
  if (ext === ".jsonl") {
    const blocks = content.split("\n").map((line, i) => {
      if (!line.trim()) return "";
      try {
        JSON.parse(line);
        return `<pre class="json-viewer">${highlightJson(line)}</pre>`;
      } catch (err) {
        return `<pre class="json-viewer json-invalid">${escapeHtml(line)}</pre><div class="empty">⚠ Line ${i + 1}: ${escapeHtml(err.message)}</div>`;
      }
    });
    libraryBodyEl.innerHTML = blocks.join("");
    return;
  }
  if (ext === ".txt") {
    libraryBodyEl.innerHTML = `<pre class="text-viewer">${escapeHtml(content)}</pre>`;
    return;
  }
  // markdown
  libraryBodyEl.innerHTML = window.marked ? window.marked.parse(content) : `<pre>${escapeHtml(content)}</pre>`;
  rewriteRelativeImages(libraryBodyEl, path);
}

export async function loadLibraryItems() {
  // SSE delivers the list, so this is a fallback if the stream hasn't populated yet
  if (libraryLoaded) return;
  try {
    const res = await fetch("/api/library/items", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    renderLibraryList(data.tree || { dirs: [], files: [] });
  } catch (err) {
    libraryListEl.innerHTML = `<li class="empty">Failed to load: ${escapeHtml(err.message)}</li>`;
  }
}

function isLibraryEditing() {
  return !!libraryBodyEl.querySelector(".md-edit-textarea");
}

function exitLibraryEditMode() {
  const actions = libraryEditBtn.parentElement;
  actions.querySelectorAll(".md-edit-btn:not(#library-edit-btn)").forEach((b) => b.remove());
  libraryEditBtn.hidden = true;
  libraryBodyEl.innerHTML = "";
  setMdMobileEditingState(false);
}

function deselectLibraryItem() {
  if (isLibraryEditing()) exitLibraryEditMode();
  currentLibraryPath = null;
  libraryRawText = "";
  libraryListEl.querySelectorAll(".note-item").forEach((b) => b.classList.remove("active"));
  libraryContentEl.hidden = true;
  libraryPlaceholderEl.hidden = false;
  libraryBodyEl.innerHTML = "";
  libraryFileNameEl.textContent = "";
  libraryEditBtn.hidden = true;
  updateLibraryActiveDirs();
  updateMdFooterVisible();
  history.replaceState(null, "", "/library");
}

async function loadLibraryItem(path) {
  if (isLibraryEditing()) exitLibraryEditMode();
  currentLibraryPath = path;
  // Expand ancestor dirs so the active file is visible, then re-render
  // highlighting without refetching data.
  if (expandLibraryAncestorsFor(path)) {
    renderLibraryList(knownLibraryTree);
  } else {
    libraryListEl.querySelectorAll(".note-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.path === path);
    });
    updateLibraryActiveDirs();
  }
  libraryPlaceholderEl.hidden = true;
  libraryContentEl.hidden = false;
  libraryFileNameEl.textContent = path;
  // Update the URL without scrolling
  history.replaceState(null, "", `/library/${encodePath(path)}`);

  // Only text is editable, so only text gets the Edit button — and only it
  // puts the mobile edit bar on screen.
  libraryEditBtn.hidden = !isLibraryTextPath(path);
  libraryEditBtn.textContent = "Edit";
  updateMdFooterVisible();

  if (isPdfPath(path)) {
    libraryRawText = "";
    libraryBodyEl.innerHTML = `<div class="empty">Loading PDF…</div>`;
    renderPdf(path);
    return;
  }
  if (LIBRARY_IMAGE_EXTS.has(libraryExt(path))) {
    libraryRawText = "";
    const src = `/api/library/file/${encodePath(path)}`;
    libraryBodyEl.innerHTML = `<div class="image-viewer"><img src="${attrEscape(src)}" alt="${attrEscape(path.split("/").pop())}" /></div>`;
    return;
  }
  libraryBodyEl.innerHTML = `<div class="empty">Loading…</div>`;
  try {
    const res = await fetch(`/api/library/file/${encodePath(path)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const content = await res.text();
    // A second click while this was in flight already moved on.
    if (currentLibraryPath !== path) return;
    renderLibraryContent(path, content);
  } catch (err) {
    if (currentLibraryPath === path) {
      libraryBodyEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
    }
  }
}

async function saveLibraryFile(path, content) {
  const res = await fetch("/api/library/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, content }),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j && j.error) msg = j.error; } catch {}
    throw new Error(msg);
  }
}

export function connectLibraryStream() {
  const es = new EventSource("/api/library/stream");
  es.addEventListener("items", (e) => {
    try {
      const { tree } = JSON.parse(e.data);
      const nextTree = tree || { dirs: [], files: [] };
      renderLibraryList(nextTree);
      // The open file was deleted or renamed out from under us.
      if (currentLibraryPath && !findLibraryInTree(nextTree, currentLibraryPath)) {
        deselectLibraryItem();
      }
    } catch (err) { console.error("library stream parse error", err); }
  });
  es.addEventListener("content", (e) => {
    try {
      const { path, content } = JSON.parse(e.data);
      if (path !== currentLibraryPath) return;
      // Don't overwrite what's being typed — keep the new text for Cancel.
      if (isLibraryEditing()) { libraryRawText = content; return; }
      renderLibraryContent(path, content);
    } catch (err) { console.error("library content parse error", err); }
  });
  es.addEventListener("error", () => { /* auto-reconnect */ });
}

// ── Library helper ────────────────────────────────────
// The Ask Dash helper (as on the Food tab), over whatever the Library has open — the file is
// named to the server by path, not posted, so the model reads what's on disk.
// A text file can come back rewritten; an image or a PDF can only be asked
// about. With nothing open it answers from the file list.
//
// The question and its answer outlive the selection — you can open something
// else while a run is in flight — so the file a proposal belongs to is pinned
// at the moment it's asked, and that's the file Apply writes.
let libraryAiProposal = null;
let libraryAiProposalPath = "";
let libraryAiAskedPath = "";

function renderLibraryAiResult(answer) {
  const body = answer
    ? window.marked
      ? window.marked.parse(answer)
      : `<pre>${escapeHtml(answer)}</pre>`
    : `<p class="muted">No answer came back.</p>`;
  return `
    <div class="nutrition-ai-answer">${body}</div>
    ${libraryAiProposal == null ? "" : `<div class="nutrition-ai-proposals">
      <h4 class="nutrition-ai-proposals-title">Proposed ${escapeHtml(libraryAiProposalPath)} — nothing is saved until you apply it</h4>
      <div class="nutrition-diff doc-proposal">
        <textarea class="doc-proposal-text" rows="1"></textarea>
        <div class="nutrition-review-actions">
          <button class="nutrition-save-btn doc-proposal-apply" type="button">Save file</button>
          <span class="nutrition-add-status" data-status="doc"></span>
        </div>
      </div>
    </div>`}`;
}

async function applyLibraryAiProposal(resultEl) {
  const card = resultEl.querySelector(".doc-proposal");
  if (!card) return;
  const btn = card.querySelector(".doc-proposal-apply");
  const statusEl = card.querySelector('[data-status="doc"]');
  const path = libraryAiProposalPath;
  const content = card.querySelector(".doc-proposal-text").value;
  btn.disabled = true;
  statusEl.textContent = "Saving…";
  try {
    await saveLibraryFile(path, content);
    // The watcher pushes the new text back for the open file, but only if it's
    // still the one on screen — redraw here so applying is never a no-op look.
    if (path === currentLibraryPath && !isLibraryEditing()) renderLibraryContent(path, content);
    statusEl.textContent = "Saved.";
    btn.textContent = "Saved";
    card.classList.add("is-applied");
    clearAiPanelWhenAllApplied(libraryAiPanel, resultEl);
  } catch (err) {
    btn.disabled = false;
    statusEl.textContent = err.message;
  }
}

const libraryAiPanel = createAiPanel({
  prefix: "library-ai",
  endpoint: "/api/library/assist",
  busyText: "Reading the notebook — this can take a minute.",
  body: () => {
    libraryAiAskedPath = currentLibraryPath || "";
    return { path: libraryAiAskedPath };
  },
  onData: (data) => {
    const proposed = data?.content;
    libraryAiProposal = typeof proposed === "string" ? proposed : null;
    libraryAiProposalPath = libraryAiAskedPath;
  },
  render: (data) => renderLibraryAiResult(data.answer || ""),
  onRendered: (resultEl) => {
    const ta = resultEl.querySelector(".doc-proposal-text");
    if (!ta) return;
    // Set as text, never as markup, and grown to fit like the note editor.
    ta.value = libraryAiProposal || "";
    autoGrowTextarea(ta);
  },
  onApply: (e, resultEl) => {
    if (e.target.closest(".doc-proposal-apply")) applyLibraryAiProposal(resultEl);
  },
});

/** The open Library file for the Dash composer to send along, or null. */
export function getActiveFile() {
  return currentTab === "library" && currentLibraryPath ? `dashbook/${currentLibraryPath}` : null;
}

// --- Markdown edit buttons ---
// Only text files get here — loadLibraryItem hides the button for anything
// else — so the editor is always looking at something it can write back.
libraryEditBtn.addEventListener("click", () => {
  if (!currentLibraryPath) return;
  enterEditMode(libraryBodyEl, libraryEditBtn, libraryRawText, async (newContent) => {
    if (newContent === null) {
      renderLibraryContent(currentLibraryPath, libraryRawText);
      return true;
    }
    if (isJsonPath(currentLibraryPath)) {
      try { JSON.parse(newContent); }
      catch (err) { alert("Invalid JSON: " + err.message); return false; }
    }
    try {
      await saveLibraryFile(currentLibraryPath, newContent);
      renderLibraryContent(currentLibraryPath, newContent);
      return true;
    } catch (err) {
      alert("Save failed: " + err.message);
      return false;
    }
  });
});
