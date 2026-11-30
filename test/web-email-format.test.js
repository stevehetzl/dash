import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emailFromLabel,
  filterEmails,
  fmtEmailDate,
  fmtEmailSize,
  quoteForReply,
  replySubject,
} from "../web/js/email-format.js";

test("emailFromLabel keeps the display name and drops the address", () => {
  assert.equal(emailFromLabel("Some One <a@example.com>"), "Some One");
  assert.equal(emailFromLabel('"Quoted Name" <a@example.com>'), "Quoted Name");
});

test("emailFromLabel falls back to the address, then to a placeholder", () => {
  assert.equal(emailFromLabel("<a@example.com>"), "a@example.com");
  assert.equal(emailFromLabel("a@example.com"), "a@example.com");
  assert.equal(emailFromLabel(""), "(unknown sender)");
  assert.equal(emailFromLabel(undefined), "(unknown sender)");
});

test("fmtEmailDate shows a clock today, month and day this year, the year when older", () => {
  const now = new Date(2026, 5, 15, 12, 0);
  const today = new Date(2026, 5, 15, 9, 5).getTime();
  const thisYear = new Date(2026, 1, 3, 9, 5).getTime();
  const older = new Date(2024, 1, 3, 9, 5).getTime();
  assert.equal(
    fmtEmailDate(today, now),
    new Date(today).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
  );
  assert.equal(
    fmtEmailDate(thisYear, now),
    new Date(thisYear).toLocaleDateString([], { month: "short", day: "numeric" }),
  );
  assert.equal(
    fmtEmailDate(older, now),
    new Date(older).toLocaleDateString([], { month: "numeric", day: "numeric", year: "2-digit" }),
  );
  assert.equal(fmtEmailDate(0, now), "");
});

test("fmtEmailSize picks a unit and keeps one decimal under ten", () => {
  assert.equal(fmtEmailSize(0), "");
  assert.equal(fmtEmailSize(512), "512 B");
  assert.equal(fmtEmailSize(1536), "1.5 KB");
  assert.equal(fmtEmailSize(20 * 1024), "20 KB");
  assert.equal(fmtEmailSize(3 * 1024 * 1024), "3.0 MB");
});

test("replySubject adds Re: once", () => {
  assert.equal(replySubject("Lunch"), "Re: Lunch");
  assert.equal(replySubject("RE: Lunch"), "RE: Lunch");
  assert.equal(replySubject(""), "Re:");
  assert.equal(replySubject(undefined), "Re:");
});

test("quoteForReply prefixes every line and caps the length", () => {
  assert.equal(quoteForReply("a\nb"), "> a\n> b");
  assert.equal(quoteForReply(""), "> ");
  assert.equal(quoteForReply("x".repeat(5000)), `> ${"x".repeat(4000)}`);
});

test("filterEmails matches sender, subject or snippet, case-insensitively", () => {
  const messages = [
    { from: "Alice <a@example.com>", subject: "Invoice", snippet: "due Friday" },
    { from: "Bob <b@example.com>", subject: "Lunch", snippet: "tacos?" },
  ];
  assert.equal(filterEmails(messages, ""), messages);
  assert.deepEqual(filterEmails(messages, "  alice "), [messages[0]]);
  assert.deepEqual(filterEmails(messages, "TACOS"), [messages[1]]);
  assert.deepEqual(filterEmails(messages, "nothing"), []);
});
