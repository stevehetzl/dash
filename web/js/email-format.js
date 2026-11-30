// Pure helpers for the Email tabs (web/js/email.js): no DOM, so node --test can
// cover them (test/web-email-format.test.js).

/** "Some One <a@b.c>" → "Some One"; a bare address stays as it is. */
export function emailFromLabel(raw) {
  const m = (raw || "").match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (!m) return (raw || "").trim() || "(unknown sender)";
  const name = m[1].replace(/^["']|["']$/g, "").trim();
  return name || m[2];
}

/** Clock for today, month and day for this year, and the year when older. */
export function fmtEmailDate(ms, now = new Date()) {
  if (!ms) return "";
  const d = new Date(ms);
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  return d.toLocaleDateString([], { month: "numeric", day: "numeric", year: "2-digit" });
}

export function fmtEmailSize(bytes) {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB"];
  let n = bytes, i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

/** The subject a reply goes out under: "Re: " once, never "Re: Re: ". */
export function replySubject(subject) {
  return /^\s*re:/i.test(subject || "") ? subject : `Re: ${subject || ""}`.trim();
}

/** The quoted original under a reply: at most 4,000 characters, each line "> ". */
export function quoteForReply(text) {
  return (text || "").slice(0, 4000).split("\n").map((l) => `> ${l}`).join("\n");
}

/** The messages a filter box leaves on screen: from, subject or snippet contains it. */
export function filterEmails(messages, query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return messages;
  return messages.filter((m) =>
    `${m.from} ${m.subject} ${m.snippet}`.toLowerCase().includes(q));
}
