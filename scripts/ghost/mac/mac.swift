// Mac control helper: reads and operates another app's window through macOS accessibility,
// without bringing it to the front. Built by build-helpers.sh and started with
// `open -g -n -W` so macOS asks for the permissions in the helper's own name and
// keeps them when the app itself changes.
//
//   AssistantControl --in REQUEST.json --out ANSWER.json
import AppKit
import ApplicationServices
import ScreenCaptureKit

func argument(_ name: String) -> String? {
  let args = CommandLine.arguments
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}
guard let inFile = argument("--in"), let outFile = argument("--out"),
  let data = FileManager.default.contents(atPath: inFile),
  let request = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
else {
  FileHandle.standardError.write("missing --in or --out\n".data(using: .utf8)!)
  exit(2)
}

func finish(_ answer: [String: Any]) -> Never {
  let data = try! JSONSerialization.data(withJSONObject: answer)
  try! data.write(to: URL(fileURLWithPath: outFile), options: .atomic)
  exit(0)
}
func fail(_ message: String) -> Never { finish(["error": message]) }
func text(_ key: String) -> String? { request[key] as? String }

// Passwords, system settings, other shells and the AI apps' own permission prompts stay the user's.
let blocked: Set<String> = [
  "com.apple.keychainaccess", "com.apple.Passwords", "com.apple.systempreferences",
  "com.apple.SecurityAgent", "com.apple.LocalAuthentication.UIAgent", "com.apple.UserNotificationCenter",
  "com.apple.Terminal", "com.googlecode.iterm2", "com.apple.ScriptEditor2",
  "com.1password.1password", "com.agilebits.onepassword7", "com.bitwarden.desktop",
  "com.anthropic.claudefordesktop", "community.t3setup.app", "community.t3setup.control",
]
func isBlocked(_ app: NSRunningApplication) -> Bool {
  guard let id = app.bundleIdentifier else { return true }
  return blocked.contains(id) || id.hasPrefix("com.1password.") || id.hasPrefix("com.bitwarden.")
}
let paying = try! NSRegularExpression(
  pattern:
    "\\b(kaufen|bezahlen|zahlen|zahlungspflichtig|überweisen|abonnieren|bestellen|buy|pay|purchase|checkout|subscribe|place order|transfer)\\b",
  options: .caseInsensitive)

func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
  var value: AnyObject?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func string(_ element: AXUIElement, _ name: String) -> String {
  guard let value = attribute(element, name) else { return "" }
  if let s = value as? String { return s }
  if let n = value as? NSNumber { return n.stringValue }
  return ""
}
func children(_ element: AXUIElement) -> [AXUIElement] {
  attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
}
func actions(_ element: AXUIElement) -> [String] {
  var names: CFArray?
  return AXUIElementCopyActionNames(element, &names) == .success ? (names as? [String] ?? []) : []
}
func isSecret(_ element: AXUIElement) -> Bool {
  string(element, kAXSubroleAttribute) == kAXSecureTextFieldSubrole
    || string(element, kAXRoleAttribute) == "AXSecureTextField"
}
func oneLine(_ s: String) -> String {
  let flat = s.split(whereSeparator: \.isWhitespace).joined(separator: " ")
  return flat.count > 160 ? String(flat.prefix(160)) + "…" : flat
}
/// The name the model sees and has to repeat, so a moved element is noticed before it is used.
func label(_ element: AXUIElement) -> String {
  for name in [kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute, kAXHelpAttribute] {
    let found = oneLine(string(element, name))
    if !found.isEmpty { return found }
  }
  return string(element, kAXRoleAttribute) == kAXStaticTextRole
    ? oneLine(string(element, kAXValueAttribute)) : ""
}

func findApp() -> NSRunningApplication {
  guard let wanted = text("app"), !wanted.isEmpty else { fail("app is missing") }
  let running = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy != .prohibited }
  let clean = { (s: String?) in
    (s ?? "").replacingOccurrences(of: "\u{200E}", with: "").lowercased()
  }
  let hit = running.first {
    clean($0.bundleIdentifier) == wanted.lowercased() || clean($0.localizedName) == wanted.lowercased()
  }
  guard let app = hit else { fail("\(wanted) is not running. Check with action=apps or use action=open.") }
  if isBlocked(app) { fail("\(wanted) is off limits. The user does that themselves.") }
  return app
}

func roots(_ app: NSRunningApplication) -> [(String, AXUIElement)] {
  let element = AXUIElementCreateApplication(app.processIdentifier)
  AXUIElementSetMessagingTimeout(element, 3)
  var windows = attribute(element, kAXWindowsAttribute) as? [AXUIElement] ?? []
  // Electron and Chromium build their tree only once a client asks for it.
  if AXUIElementSetAttributeValue(element, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success {
    Thread.sleep(forTimeInterval: 0.6)
    windows = attribute(element, kAXWindowsAttribute) as? [AXUIElement] ?? windows
  }
  var found = windows.enumerated().map { ("w\($0.offset)", $0.element) }
  if let menu = attribute(element, kAXMenuBarAttribute) { found.append(("m", menu as! AXUIElement)) }
  return found
}

func resolve(_ app: NSRunningApplication) -> AXUIElement {
  guard let path = text("path") else { fail("path is missing. Use action=read first.") }
  let parts = path.split(separator: ".").map(String.init)
  guard let first = parts.first, var element = roots(app).first(where: { $0.0 == first })?.1 else {
    fail("Window \(path) is gone. Read again.")
  }
  for part in parts.dropFirst() {
    let below = children(element)
    guard let i = Int(part), below.indices.contains(i) else { fail("\(path) is gone. Read again.") }
    element = below[i]
  }
  let now = label(element)
  guard now == oneLine(text("name") ?? "") else {
    fail("\(path) is now '\(now)', not '\(text("name") ?? "")'. Read again.")
  }
  return element
}

func read(_ app: NSRunningApplication) -> [String: Any] {
  let limit = 350
  let search = text("search")?.lowercased()
  let window = text("window")
  let deadline = Date().addingTimeInterval(12)
  var lines: [String] = []
  var cut = false
  func walk(_ element: AXUIElement, _ path: String, _ depth: Int) {
    if lines.count >= limit || Date() > deadline { cut = true; return }
    let role = string(element, kAXRoleAttribute)
    let name = label(element)
    let secret = isSecret(element)
    let value = secret ? "" : oneLine(string(element, kAXValueAttribute))
    let canPress = actions(element).contains(kAXPressAction)
    let editable = [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole, "AXSearchField"].contains(role)
    if !name.isEmpty || canPress || editable || path.count <= 2 {
      var line = "\(path) \(role.replacingOccurrences(of: "AX", with: "")) \"\(name)\""
      if !value.isEmpty && value != name { line += " = \"\(value)\"" }
      if secret { line += " (Passwortfeld, gesperrt)" }
      if canPress { line += " [press]" }
      if editable && !secret { line += " [write]" }
      if (attribute(element, kAXEnabledAttribute) as? Bool) == false { line += " (aus)" }
      if search == nil || line.lowercased().contains(search!) { lines.append(line) }
    }
    if depth < 60 { for (i, child) in children(element).enumerated() { walk(child, "\(path).\(i)", depth + 1) } }
  }
  for (path, element) in roots(app) where window == nil ? path != "m" : path == window {
    walk(element, path, 0)
  }
  return ["text": lines.isEmpty ? "Nothing found." : lines.joined(separator: "\n"), "cut": cut]
}

let keys: [String: CGKeyCode] = [
  "return": 36, "tab": 48, "space": 49, "delete": 51, "escape": 53, "left": 123, "right": 124,
  "down": 125, "up": 126, "home": 115, "end": 119, "page_up": 116, "page_down": 121,
  "a": 0, "c": 8, "f": 3, "n": 45, "s": 1, "v": 9, "w": 13, "x": 7, "z": 6,
]
func refusePaying(_ name: String) {
  if paying.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)) != nil {
    fail("'\(name)' looks like money. The user clicks that themselves.")
  }
}
func pressKey(_ pid: pid_t, _ combination: String) {
  let parts = combination.lowercased().split(separator: "+").map(String.init)
  guard let name = parts.last, let code = keys[name] else {
    fail("Unknown key. Possible: \(keys.keys.sorted().joined(separator: ", ")), with cmd+, shift+, alt+, ctrl+")
  }
  var flags: CGEventFlags = []
  for part in parts.dropLast() {
    switch part {
    case "cmd": flags.insert(.maskCommand)
    case "shift": flags.insert(.maskShift)
    case "alt": flags.insert(.maskAlternate)
    case "ctrl": flags.insert(.maskControl)
    default: fail("Unknown modifier '\(part)'")
    }
  }
  for down in [true, false] {
    let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
    event?.flags = flags
    event?.postToPid(pid)
  }
}

let imageSize: CGFloat = 1400
func scale(_ frame: CGRect) -> CGFloat { min(1, imageSize / max(frame.width, frame.height)) }
/// The app's main window, from the window server so it also works for a covered window.
func mainWindow(_ app: NSRunningApplication) -> (id: CGWindowID, frame: CGRect)? {
  let list = CGWindowListCopyWindowInfo([.excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  let windows = list.compactMap { info -> (id: CGWindowID, frame: CGRect, shown: Bool)? in
    guard info[kCGWindowOwnerPID as String] as? pid_t == app.processIdentifier,
      info[kCGWindowLayer as String] as? Int == 0, let id = info[kCGWindowNumber as String] as? CGWindowID,
      let bounds = info[kCGWindowBounds as String] as? NSDictionary,
      let frame = CGRect(dictionaryRepresentation: bounds), frame.width > 80, frame.height > 80
    else { return nil }
    return (id, frame, info[kCGWindowIsOnscreen as String] as? Bool ?? false)
  }
  let shown = windows.filter(\.shown)
  let best = (shown.isEmpty ? windows : shown).max {
    $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height
  }
  return best.map { ($0.id, $0.frame) }
}

/// Posts a click to one process without moving the real pointer.
/// SkyLight route adapted from openclaw/Peekaboo, BackgroundInputDriver.swift (MIT, (c) 2025 Peter Steinberger).
typealias PostToPid = @convention(c) (pid_t, CGEvent) -> Void
let skyLightPost: PostToPid? = {
  guard let handle = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY),
    let symbol = dlsym(handle, "SLEventPostToPid")
  else { return nil }
  return unsafeBitCast(symbol, to: PostToPid.self)
}()
func postClick(_ pid: pid_t, _ point: CGPoint, _ window: CGWindowID) {
  for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
    guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)
    else { continue }
    event.setIntegerValueField(.eventTargetUnixProcessID, value: Int64(pid))
    event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window))
    event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window))
    if type != .mouseMoved { event.setIntegerValueField(.mouseEventClickState, value: 1) }
    if let skyLightPost { skyLightPost(pid, event) } else { event.postToPid(pid) }
    Thread.sleep(forTimeInterval: 0.03)
  }
}

func screenshot(_ app: NSRunningApplication) async -> [String: Any] {
  guard CGPreflightScreenCaptureAccess() else {
    return ["error": "AssistantControl lacks the Screen Recording permission. action=status with ask=true asks for it."]
  }
  do {
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
    guard let target = mainWindow(app), let window = content.windows.first(where: { $0.windowID == target.id })
    else { return ["error": "No window found."] }
    let configuration = SCStreamConfiguration()
    let scale = scale(window.frame)
    configuration.width = Int(window.frame.width * scale)
    configuration.height = Int(window.frame.height * scale)
    configuration.showsCursor = false
    let image = try await SCScreenshotManager.captureImage(
      contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: configuration)
    guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
      return ["error": "The picture could not be saved."]
    }
    return ["image": png.base64EncodedString()]
  } catch { return ["error": "No picture: \(error.localizedDescription)"] }
}

/// Some apps pull themselves forward when a button opens a window; hand the front back.
func keepFront(_ target: NSRunningApplication, _ work: () -> Void) -> String {
  let front = NSWorkspace.shared.frontmostApplication
  work()
  Thread.sleep(forTimeInterval: 0.4)
  RunLoop.current.run(until: Date().addingTimeInterval(0.05))
  guard let front, front.processIdentifier != target.processIdentifier, target.isActive else { return "" }
  front.activate()
  return " (the app came to the front by itself and was sent back)"
}

let action = text("action") ?? ""
if action == "status" {
  let ask = request["ask"] as? Bool ?? false
  let trusted = AXIsProcessTrustedWithOptions(
    [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: ask] as CFDictionary)
  let screen = ask ? CGRequestScreenCaptureAccess() : CGPreflightScreenCaptureAccess()
  finish(["text": "Accessibility: \(trusted ? "allowed" : "missing"). Screen Recording: \(screen ? "allowed" : "missing")."])
}
if action == "apps" {
  let lines = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.map {
    "\($0.localizedName ?? "?") (\($0.bundleIdentifier ?? "?"))\(isBlocked($0) ? " off limits" : "")"
  }
  finish(["text": lines.sorted().joined(separator: "\n")])
}
if action == "open" {
  guard let wanted = text("app") else { fail("app is missing") }
  let places = ["/Applications", "/System/Applications", "/System/Applications/Utilities", NSHomeDirectory() + "/Applications"]
  let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: wanted)
    ?? places.map { URL(fileURLWithPath: "\($0)/\(wanted).app") }.first {
      !wanted.contains("/") && FileManager.default.fileExists(atPath: $0.path)
    }
  guard let url else { fail("\(wanted) is not installed.") }
  if let id = Bundle(url: url)?.bundleIdentifier, blocked.contains(id) { fail("\(wanted) is off limits.") }
  let configuration = NSWorkspace.OpenConfiguration()
  configuration.activates = false
  Task {
    do {
      _ = try await NSWorkspace.shared.openApplication(at: url, configuration: configuration)
      finish(["text": "Started in the background."])
    } catch { fail(error.localizedDescription) }
  }
  RunLoop.main.run()
}

let app = findApp()
if action == "screenshot" {
  // Window capture needs a window server connection, which a plain process opens through NSApplication.
  _ = NSApplication.shared
  Task { finish(await screenshot(app)) }
  RunLoop.main.run()
}
guard AXIsProcessTrusted() else {
  fail("AssistantControl lacks the Accessibility permission. action=status with ask=true asks for it.")
}
switch action {
case "read": finish(read(app))
case "press":
  let element = resolve(app)
  let name = label(element)
  refusePaying(name)
  let wanted = text("axAction") ?? kAXPressAction
  var result = AXError.actionUnsupported
  let note = keepFront(app) {
    if actions(element).contains(wanted) {
      result = AXUIElementPerformAction(element, wanted as CFString)
    } else if wanted == kAXPressAction {
      result = AXUIElementSetAttributeValue(element, kAXSelectedAttribute as CFString, kCFBooleanTrue)
    }
  }
  if result != .success {
    fail("Did not work (\(result.rawValue)). Possible on this element: \(actions(element).joined(separator: ", "))")
  }
  finish(["text": "Pressed: '\(name)'\(note)"])
case "click":
  guard let x = request["x"] as? Double, let y = request["y"] as? Double, let window = mainWindow(app)
  else { fail("x and y from the last screenshot are missing, or the app has no window.") }
  let factor = scale(window.frame)
  let point = CGPoint(x: window.frame.minX + x / factor, y: window.frame.minY + y / factor)
  guard window.frame.contains(point) else { fail("The point is outside the window.") }
  var hit: AXUIElement?
  AXUIElementCopyElementAtPosition(
    AXUIElementCreateApplication(app.processIdentifier), Float(point.x), Float(point.y), &hit)
  var pressable: AXUIElement?
  var current = hit
  for _ in 0..<5 {
    guard let element = current else { break }
    if isSecret(element) { fail("Password fields are filled in by the user.") }
    refusePaying(label(element))
    if pressable == nil, actions(element).contains(kAXPressAction) { pressable = element }
    current = attribute(element, kAXParentAttribute).map { $0 as! AXUIElement }
  }
  var pressed = false
  let note = keepFront(app) {
    if let pressable { pressed = AXUIElementPerformAction(pressable, kAXPressAction as CFString) == .success }
    if !pressed { postClick(app.processIdentifier, point, window.id) }
  }
  finish(["text": (pressed ? "Pressed: '\(label(pressable!))'" : "Click sent") + note + ". Check with a screenshot."])
case "write":
  let element = resolve(app)
  if isSecret(element) { fail("Password fields are filled in by the user.") }
  let value = text("text") ?? ""
  let result = AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, value as CFString)
  Thread.sleep(forTimeInterval: 0.2)
  let now = string(element, kAXValueAttribute)
  if result != .success || now != value {
    fail("The field did not take the text. It now says: '\(oneLine(now))'")
  }
  finish(["text": "The text is in the field."])
case "key":
  let note = keepFront(app) { pressKey(app.processIdentifier, text("key") ?? "") }
  finish(["text": "Key sent\(note). Check with read whether it arrived."])
default: fail("unknown action")
}
