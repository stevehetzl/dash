// The live/offline pill in the header. The Jobs tab's stream drives it; the
// System tab's restart button flips it to "restarting…".
const statusEl = document.getElementById("status");

export function setStatus(text, cls) {
  statusEl.textContent = text;
  statusEl.className = "status" + (cls ? " " + cls : "");
}
