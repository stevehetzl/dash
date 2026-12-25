// dash-eventkit: prints Apple Calendar events and Reminders as JSON.
//
// Reads through EventKit, so Calendar.app and Reminders.app are never opened.
// Read-only by design: nothing here saves, completes or removes anything.
//
//   dash-eventkit status
//   dash-eventkit request                 ask macOS for access (shows its prompt)
//   dash-eventkit calendars
//   dash-eventkit events <startISO> <endISO>
//   dash-eventkit event <uid>
//   dash-eventkit lists
//   dash-eventkit reminders [--open]
import EventKit
import Foundation

let store = EKEventStore()

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

func emit(_ value: Any) {
  guard let data = try? JSONSerialization.data(withJSONObject: value) else { fail("could not encode JSON") }
  FileHandle.standardOutput.write(data)
}

let isoOut: ISO8601DateFormatter = {
  let f = ISO8601DateFormatter()
  f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return f
}()

func iso(_ date: Date?) -> Any { date.map { isoOut.string(from: $0) } ?? NSNull() }

func parseDate(_ s: String) -> Date {
  if let d = isoOut.date(from: s) ?? ISO8601DateFormatter().date(from: s) { return d }
  fail("invalid date: \(s)")
}

func accessName(_ type: EKEntityType) -> String {
  switch EKEventStore.authorizationStatus(for: type) {
  case .fullAccess: return "full"
  case .writeOnly: return "write-only"
  case .denied: return "denied"
  case .restricted: return "restricted"
  case .notDetermined: return "not-determined"
  @unknown default: return "unknown"
  }
}

func requireFullAccess(_ type: EKEntityType) {
  let access = accessName(type)
  if access != "full" {
    fail("no full access to \(type == .event ? "calendars" : "reminders") (\(access)); allow it in System Settings > Privacy & Security")
  }
}

func eventJson(_ e: EKEvent) -> [String: Any] {
  [
    "uid": e.calendarItemIdentifier,
    "summary": e.title ?? "",
    "startDate": iso(e.startDate),
    "endDate": iso(e.endDate),
    "location": e.location ?? NSNull(),
    "description": e.notes ?? NSNull(),
    "url": e.url?.absoluteString ?? NSNull(),
    "allDay": e.isAllDay,
    "recurring": e.hasRecurrenceRules,
    "calendar": e.calendar?.title ?? "",
  ]
}

let args = Array(CommandLine.arguments.dropFirst())

switch args.first {
case "status":
  emit(["calendars": accessName(.event), "reminders": accessName(.reminder)])

case "request":
  let done = DispatchSemaphore(value: 0)
  store.requestFullAccessToEvents { _, _ in done.signal() }
  done.wait()
  store.requestFullAccessToReminders { _, _ in done.signal() }
  done.wait()
  emit(["calendars": accessName(.event), "reminders": accessName(.reminder)])

case "calendars":
  requireFullAccess(.event)
  emit(store.calendars(for: .event).map { ["name": $0.title] })

case "events":
  requireFullAccess(.event)
  guard args.count == 3 else { fail("usage: events <startISO> <endISO>") }
  let predicate = store.predicateForEvents(withStart: parseDate(args[1]), end: parseDate(args[2]), calendars: nil)
  // EventKit expands recurring events itself, moved and cancelled occurrences included.
  emit(store.events(matching: predicate).filter { $0.status != .canceled }.map(eventJson))

case "event":
  requireFullAccess(.event)
  guard args.count == 2 else { fail("usage: event <uid>") }
  let event = store.calendarItem(withIdentifier: args[1]) as? EKEvent
  emit(["event": event.map { eventJson($0) as Any } ?? NSNull()])

case "lists":
  requireFullAccess(.reminder)
  emit(store.calendars(for: .reminder).map { ["name": $0.title, "id": $0.calendarIdentifier] })

case "reminders":
  requireFullAccess(.reminder)
  let predicate = args.contains("--open")
    ? store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: nil)
    : store.predicateForReminders(in: nil)
  let done = DispatchSemaphore(value: 0)
  var found: [EKReminder]?
  store.fetchReminders(matching: predicate) { found = $0; done.signal() }
  done.wait()
  guard let reminders = found else { fail("reminders fetch failed") }
  emit(reminders.map { r -> [String: Any] in
    [
      // The form Reminders' scripting ids have, which the saved task history is keyed by.
      "id": "x-apple-reminder://\(r.calendarItemIdentifier)",
      "name": r.title ?? "",
      "list": r.calendar?.title ?? "",
      "completed": r.isCompleted,
      "completionDate": iso(r.completionDate),
      "dueDate": iso(r.dueDateComponents.flatMap { Calendar.current.date(from: $0) }),
      "priority": r.priority,
      "body": r.notes ?? "",
    ]
  })

default:
  fail("usage: dash-eventkit status | request | calendars | events <startISO> <endISO> | event <uid> | lists | reminders [--open]")
}
