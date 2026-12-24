// t3-apple-speech fn-key <state-path> -> one line per event: "down", "up", "meeting" (fn-M),
// "other" (another key while fn is held). Runs until stdin closes. Needs Accessibility access, which the caller checks.
// Adapted from macos-globe-listener.swift in OpenWhispr (MIT, OpenWhispr Team).
import Cocoa

/// macOS opens the emoji viewer or its own dictation on fn before any app sees the key, so the
/// system action is off while the app listens. TISUpdateFnUsageType is what System Settings calls.
private enum FnSystemAction {
  private static let carbon = dlopen(
    "/System/Library/Frameworks/Carbon.framework/Carbon", RTLD_LAZY)
  private static let current = dlsym(carbon, "TISGetFnUsageType").map {
    unsafeBitCast($0, to: (@convention(c) () -> Int32).self)
  }
  private static let update = dlsym(carbon, "TISUpdateFnUsageType").map {
    unsafeBitCast($0, to: (@convention(c) (Int32) -> Void).self)
  }

  /// The user's choice is on disk before it changes, so a crash never loses it.
  static func suppress(_ state: URL) {
    guard let current, let update, current() != 0 else { return }
    guard (try? Data("\(current())".utf8).write(to: state, options: .atomic)) != nil else { return }
    update(0)
  }

  static func restore(_ state: URL) {
    guard let text = try? String(contentsOf: state, encoding: .utf8) else { return }
    // A choice made in System Settings meanwhile wins.
    if let original = Int32(text), let current, let update, current() == 0 { update(original) }
    try? FileManager.default.removeItem(at: state)
  }
}

@MainActor
enum FnKey {
  private static var isDown = false
  private static var signals: [DispatchSourceSignal] = []

  private static func emit(_ event: String) {
    FileHandle.standardOutput.write(Data((event + "\n").utf8))
  }

  private static var tap: CFMachPort?
  private static var swallowsM = false

  /// Only a tap can keep the M of fn-M from being typed into the app in front.
  private static func catchMeetingKey() {
    let mask = CGEventMask(1 << CGEventType.keyDown.rawValue | 1 << CGEventType.keyUp.rawValue)
    tap = CGEvent.tapCreate(
      tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap,
      eventsOfInterest: mask,
      callback: { _, type, event, _ in
        MainActor.assumeIsolated { FnKey.isMeetingKey(type, event) }
          ? nil : Unmanaged.passUnretained(event)
      }, userInfo: nil)
    guard let tap else { return }
    CFRunLoopAddSource(
      CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
  }

  private static func isMeetingKey(_ type: CGEventType, _ event: CGEvent) -> Bool {
    // macOS switches a tap off when it once answers too slowly.
    if type == .tapDisabledByTimeout, let tap { CGEvent.tapEnable(tap: tap, enable: true) }
    let mKeyCode: Int64 = 46
    guard type == .keyDown || type == .keyUp,
      event.getIntegerValueField(.keyboardEventKeycode) == mKeyCode
    else { return false }
    if type == .keyUp {
      defer { swallowsM = false }
      return swallowsM
    }
    if event.getIntegerValueField(.keyboardEventAutorepeat) != 0 { return swallowsM }
    let modifiers: CGEventFlags = [
      .maskSecondaryFn, .maskCommand, .maskControl, .maskAlternate, .maskShift,
    ]
    swallowsM = event.flags.intersection(modifiers) == .maskSecondaryFn
    if swallowsM { emit("meeting") }
    return swallowsM
  }

  static func listen(statePath: String) -> Never {
    let state = URL(fileURLWithPath: statePath)
    let fnKeyCode: UInt16 = 63
    NSEvent.addGlobalMonitorForEvents(matching: .flagsChanged) { event in
      let pressed = event.modifierFlags.contains(.function)
      // Arrow keys carry the fn flag too; only the key itself starts a press.
      if pressed, !isDown, event.keyCode == fnKeyCode {
        isDown = true
        // Another app may have switched the system action back on meanwhile.
        FnSystemAction.suppress(state)
        emit("down")
      } else if !pressed, isDown {
        isDown = false
        emit("up")
      } else if isDown {
        emit("other")
      }
    }
    NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { _ in
      if isDown { emit("other") }
    }
    catchMeetingKey()
    let stop: @MainActor @Sendable () -> Void = {
      FnSystemAction.restore(state)
      exit(0)
    }
    FileHandle.standardInput.readabilityHandler = { handle in
      if handle.availableData.isEmpty { DispatchQueue.main.async(execute: stop) }
    }
    signals = [SIGTERM, SIGINT].map { number in
      signal(number, SIG_IGN)
      let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
      source.setEventHandler(handler: stop)
      source.resume()
      return source
    }
    FnSystemAction.restore(state)
    FnSystemAction.suppress(state)
    NSApplication.shared.setActivationPolicy(.accessory)
    NSApplication.shared.run()
    exit(0)
  }
}
