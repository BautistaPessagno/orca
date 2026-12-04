import SwiftUI

enum Theme {
  static let accent = Color(red: 0x64 / 255, green: 0xA8 / 255, blue: 0xFF / 255)
  static let needsYou = Color(red: 1, green: 0x9F / 255, blue: 0x0A / 255)
  static let needsYouSoft = Color(red: 1, green: 0xCC / 255, blue: 0x80 / 255)
  static let needsYouFill = Color(red: 0x3A / 255, green: 0x23 / 255, blue: 0)
  static let done = Color(red: 0x30 / 255, green: 0xD1 / 255, blue: 0x58 / 255)
  static let stop = Color(red: 1, green: 0x69 / 255, blue: 0x61 / 255)
  static let stopFill = Color(red: 0x3A / 255, green: 0x14 / 255, blue: 0x14 / 255)
  static let card = Color(white: 0x1C / 255)
  static let control = Color(white: 0x3A / 255)
  static let secondary = Color(white: 0xA1 / 255)

  static func color(for state: AgentState) -> Color {
    switch state {
    case .needsYou: return needsYou
    case .working: return accent
    case .done: return done
    case .idle: return secondary
    }
  }
}

func elapsed(since epochMs: Double, now: Date = Date()) -> String {
  guard epochMs > 0 else { return "" }
  let seconds = max(0, Int(now.timeIntervalSince1970 - epochMs / 1000))
  if seconds < 60 { return "\(seconds) s" }
  if seconds < 3600 { return "\(seconds / 60) min" }
  return "\(seconds / 3600) h \((seconds % 3600) / 60) min"
}

struct StatusDot: View {
  let state: AgentState

  var body: some View {
    Circle().fill(Theme.color(for: state)).frame(width: 8, height: 8).accessibilityHidden(true)
  }
}

/// Full-width capsule button in the canvas's colors.
struct CapsuleButtonStyle: ButtonStyle {
  let fill: Color
  let foreground: Color

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(.body, design: .rounded).weight(.semibold))
      .frame(maxWidth: .infinity, minHeight: 40)
      .background(fill.opacity(configuration.isPressed ? 0.7 : 1), in: Capsule())
      .foregroundStyle(foreground)
  }
}
