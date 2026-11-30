// Reading the app's route off a URL path. Pure, so node --test can cover it
// (test/web-route.test.js); web/js/nav.js and web/js/library.js pass in
// location.pathname.

// Routes are real paths — the server hands back the app for any of them — so
// the current one is read off the pathname. Segments are decoded one at a time:
// they were encoded that way, and a file name is free to contain a "%2F".
export function routeSegments(pathname) {
  return pathname.split("/").filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch { return s; }
  });
}

// Each retired tab's root, for reading its old links: /reports/pnc/x.csv is
// the library's data/reports/pnc/x.csv.
const LEGACY_LIBRARY_ROOTS = {
  notes: "notes",
  dash: "dash",
  images: "images",
  reports: "data/reports",
};

/** The file the route deep-links to: /library/notes/a/b.md → "notes/a/b.md". */
export function routeLibraryPath(pathname) {
  const parts = routeSegments(pathname);
  if (!parts.length || parts.length === 1) return "";
  if (parts[0] === "library") return parts.slice(1).join("/");
  const root = LEGACY_LIBRARY_ROOTS[parts[0]];
  return root ? [root, ...parts.slice(1)].join("/") : "";
}
