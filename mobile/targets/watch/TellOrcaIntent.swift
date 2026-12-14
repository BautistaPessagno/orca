import AppIntents
import Foundation

enum SiriChat {
  static let storageKey = "orca.siri.sessionKey"

  /// The pinned chat, else the first bot's Home Chat (`bot:["<id>",null]`).
  static func resolve(_ snapshot: WatchSnapshot?, pinned: String?) -> WatchSession? {
    guard let snapshot else {
      return nil
    }
    let sendable = snapshot.sessions.filter(\.canSend)
    if let pinned, let match = sendable.first(where: { $0.key == pinned }) {
      return match
    }
    let homes = Set((snapshot.bots ?? []).flatMap { $0.threadKeys ?? [] }.filter { $0.hasSuffix(",null]") })
    return sendable.first { homes.contains($0.key) }
  }
}

struct TellOrcaIntent: AppIntent {
  static let title: LocalizedStringResource = "Tell Orca"
  static let description = IntentDescription("Sends what you say to your Siri chat in Orca.")

  @Parameter(title: "Message", requestValueDialog: "What should I send?")
  var message: String

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let defaults = WatchAppGroup.defaults()
    let cache = WatchSnapshotCache(defaults: defaults)
    guard let chat = SiriChat.resolve(cache.read(), pinned: defaults.string(forKey: SiriChat.storageKey)) else {
      return .result(dialog: "Open a chat in Orca on your Watch and tap Use with Siri.")
    }
    let phone = PhoneWatchTransport.shared
    await phone.ready()
    let command = WatchCommand.send(id: UUID().uuidString, sessionKey: chat.key, text: message)
    let reply = await DirectWatchLink.shared.send(command, phone: phone, base: { cache.read() })
    if reply.ok {
      return .result(dialog: "Sent to \(chat.title).")
    }
    if reply.reason == "unknown" {
      return .result(dialog: "Sent to \(chat.title), but Orca didn't confirm it.")
    }
    return .result(dialog: "Couldn't reach Orca through your iPhone.")
  }
}

struct OrcaShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: TellOrcaIntent(),
      phrases: ["Tell \(.applicationName)", "Message \(.applicationName)", "Ask \(.applicationName)"],
      shortTitle: "Tell Orca",
      systemImageName: "bubble.left"
    )
  }
}
