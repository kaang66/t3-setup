// Calendar helper: prints the Mac's calendar events (iPhone/iCloud synced) as JSON.
// Built by build-helpers.sh; started with `open -g -W` so macOS
// asks for calendar access in the helper's own name.
//
//   AssistantCalendar --out FILE [--days 7] [--back 0] [--request]
//
// Without --request it never shows the permission prompt; it reports "notDetermined" instead.
import EventKit
import Foundation

let args = CommandLine.arguments
func value(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}
guard let out = value("--out") else {
  FileHandle.standardError.write("missing --out\n".data(using: .utf8)!)
  exit(2)
}
let days = Int(value("--days") ?? "7") ?? 7
let back = Int(value("--back") ?? "0") ?? 0
let request = args.contains("--request")

func write(_ object: [String: Any]) -> Never {
  let data = try! JSONSerialization.data(withJSONObject: object, options: [])
  try! data.write(to: URL(fileURLWithPath: out), options: .atomic)
  exit(0)
}

func statusName(_ s: EKAuthorizationStatus) -> String {
  switch s {
  case .fullAccess: return "fullAccess"
  case .writeOnly: return "writeOnly"
  case .denied: return "denied"
  case .restricted: return "restricted"
  case .notDetermined: return "notDetermined"
  @unknown default: return "unknown"
  }
}

let store = EKEventStore()
var status = EKEventStore.authorizationStatus(for: .event)
if status == .notDetermined && request {
  let done = DispatchSemaphore(value: 0)
  store.requestFullAccessToEvents { _, _ in done.signal() }
  // An ignored prompt must not leave one more waiting helper behind on every refresh.
  _ = done.wait(timeout: .now() + 110)
  status = EKEventStore.authorizationStatus(for: .event)
}
guard status == .fullAccess else { write(["status": statusName(status), "events": []]) }

let iso = ISO8601DateFormatter()
let today = Calendar.current.startOfDay(for: Date())
let start = Calendar.current.date(byAdding: .day, value: -back, to: today)!
let end = Calendar.current.date(byAdding: .day, value: days, to: today)!
let predicate = store.predicateForEvents(withStart: start, end: end, calendars: nil)
let events: [[String: Any]] = store.events(matching: predicate).map { e in
  [
    "id": (e.eventIdentifier ?? UUID().uuidString) + "@" + iso.string(from: e.startDate),
    "title": e.title ?? "",
    "start": iso.string(from: e.startDate),
    "end": iso.string(from: e.endDate),
    "allDay": e.isAllDay,
    "location": e.location ?? NSNull(),
    "calendar": e.calendar?.title ?? NSNull(),
  ]
}
write(["status": "fullAccess", "events": events])
