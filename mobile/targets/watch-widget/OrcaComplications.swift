import SwiftUI
import WidgetKit

// Screen 7: circular "need you" / "running" counts and a Smart Stack card. The Watch app writes
// the summary to the shared App Group after each refresh and reloads these timelines; no polling.

private let accent = Color(red: 0x64 / 255, green: 0xA8 / 255, blue: 0xFF / 255)
private let orange = Color(red: 1, green: 0x9F / 255, blue: 0x0A / 255)
private let secondary = Color(white: 0xA1 / 255)

struct OrcaSummary: TimelineEntry {
  let date: Date
  let needsYou: Int
  let working: Int
  let headline: String
  let detail: String

  static let placeholder = OrcaSummary(
    date: Date(), needsYou: 2, working: 4, headline: "hornero · run tests?", detail: "bianca-app working")

  static func load() -> OrcaSummary {
    let suite = UserDefaults(suiteName: "group.com.stably.orca.mobile.watch")
    guard let raw = suite?.dictionary(forKey: "orca.watch.summary.v1") else {
      return OrcaSummary(date: Date(), needsYou: 0, working: 0, headline: "", detail: "")
    }
    return OrcaSummary(
      date: Date(),
      needsYou: raw["needsYou"] as? Int ?? 0,
      working: raw["working"] as? Int ?? 0,
      headline: raw["headline"] as? String ?? "",
      detail: raw["detail"] as? String ?? ""
    )
  }
}

struct OrcaProvider: TimelineProvider {
  func placeholder(in context: Context) -> OrcaSummary { .placeholder }

  func getSnapshot(in context: Context, completion: @escaping (OrcaSummary) -> Void) {
    completion(context.isPreview ? .placeholder : .load())
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<OrcaSummary>) -> Void) {
    // `.never`: the app reloads timelines when the phone forwards a desktop event.
    completion(Timeline(entries: [.load()], policy: .never))
  }
}

struct CountRing: View {
  let count: Int
  let label: String
  let color: Color

  var body: some View {
    ZStack {
      Circle().stroke(color, lineWidth: 4)
      VStack(spacing: -2) {
        Text("\(count)").font(.system(.title3, design: .rounded).weight(.bold))
        Text(label).font(.system(size: 8, weight: .semibold)).foregroundStyle(color)
      }
    }
    .widgetAccentable()
  }
}

struct NeedYouComplication: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "orca.need-you", provider: OrcaProvider()) { entry in
      CountRing(count: entry.needsYou, label: "NEED", color: orange)
        .containerBackground(.black, for: .widget)
        .accessibilityLabel("Orca: \(entry.needsYou) agents need you")
    }
    .configurationDisplayName("Need you")
    .description("Agents waiting for you.")
    .supportedFamilies([.accessoryCircular, .accessoryCorner])
  }
}

struct RunningComplication: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "orca.running", provider: OrcaProvider()) { entry in
      CountRing(count: entry.working, label: "RUN", color: accent)
        .containerBackground(.black, for: .widget)
        .accessibilityLabel("Orca: \(entry.working) agents working")
    }
    .configurationDisplayName("Running")
    .description("Agents at work.")
    .supportedFamilies([.accessoryCircular, .accessoryCorner])
  }
}

struct SmartStackCard: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "orca.smart-stack", provider: OrcaProvider()) { entry in
      VStack(alignment: .leading, spacing: 2) {
        HStack {
          Text("ORCA").font(.caption2.weight(.bold)).foregroundStyle(accent)
          Spacer()
          Text("\(entry.needsYou) need you").font(.caption2.weight(.semibold)).foregroundStyle(orange)
        }
        Text(entry.headline.isEmpty ? "All quiet" : entry.headline).font(.headline).lineLimit(1)
        Text(entry.detail.isEmpty ? "\(entry.working) working" : entry.detail)
          .font(.caption2)
          .foregroundStyle(secondary)
          .lineLimit(1)
      }
      .containerBackground(.black, for: .widget)
    }
    .configurationDisplayName("Orca")
    .description("The oldest open request, one tap away.")
    .supportedFamilies([.accessoryRectangular])
  }
}

@main
struct OrcaComplications: WidgetBundle {
  var body: some Widget {
    NeedYouComplication()
    RunningComplication()
    SmartStackCard()
  }
}
