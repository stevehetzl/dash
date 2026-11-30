// Pure helpers for the Reminders tab (web/js/reminders.js): no DOM, so node
// --test can cover them (test/web-reminders-format.test.js).

/** "Today 3:00 PM", "Tomorrow", "Mar 4 9:30 AM" — midnight means no time was set. */
export function formatReminderDue(iso, now = new Date()) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow = d.toDateString() === tomorrow.toDateString();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const hasTime = !(d.getHours() === 0 && d.getMinutes() === 0);
  if (sameDay) return hasTime ? `Today ${time}` : "Today";
  if (isTomorrow) return hasTime ? `Tomorrow ${time}` : "Tomorrow";
  const date = d.toLocaleDateString([], { month: "short", day: "numeric" });
  return hasTime ? `${date} ${time}` : date;
}

/** Dated reminders first, soonest (so overdue) at the top, then the undated ones. */
export function sortReminders(reminders) {
  return [...reminders].sort((a, b) => {
    if (a.dueDate && b.dueDate) return new Date(a.dueDate) - new Date(b.dueDate);
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return 0;
  });
}

/** Past its due date and still open. */
export function isReminderOverdue(reminder, now = new Date()) {
  return !!reminder.dueDate && new Date(reminder.dueDate) < now;
}
