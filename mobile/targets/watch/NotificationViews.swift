import SwiftUI
import UserNotifications
import WatchKit

/// Screen 5: long look for an agent prompt. Payload: `aps.category = ORCA_AGENT_PROMPT` and an
/// `orca` dictionary with hostId, agentName, command and the PendingPrompt.
enum AgentPromptNotification {
  static let category = "ORCA_AGENT_PROMPT"
  static let allow = "ORCA_ALLOW"
  static let deny = "ORCA_DENY"
  static let reply = "ORCA_REPLY"

  /// Why `.foreground`: on watchOS a background action gets runtime but no network (#42627),
  /// so the answer would time out. Foreground opens the app, which then has network.
  static func register() {
    let actions = [
      UNNotificationAction(identifier: allow, title: "Allow", options: [.foreground]),
      UNNotificationAction(identifier: deny, title: "Deny", options: [.foreground, .destructive]),
      UNTextInputNotificationAction(
        identifier: reply, title: "Reply", options: [.foreground], textInputButtonTitle: "Send",
        textInputPlaceholder: "Reply to the agent"),
    ]
    let category = UNNotificationCategory(
      identifier: category, actions: actions, intentIdentifiers: [], options: [])
    UNUserNotificationCenter.current().setNotificationCategories([category])
  }

  struct Payload {
    let hostId: String
    let agentName: String
    let command: String?
    let prompt: PendingPrompt?
  }

  static func payload(from userInfo: [AnyHashable: Any]) -> Payload? {
    guard let orca = userInfo["orca"] as? [String: Any], let hostId = orca["hostId"] as? String else {
      return nil
    }
    let prompt = (orca["prompt"] as? [String: Any]).flatMap { raw -> PendingPrompt? in
      guard let data = try? JSONSerialization.data(withJSONObject: raw) else { return nil }
      return try? JSONDecoder().decode(PendingPrompt.self, from: data)
    }
    return Payload(
      hostId: hostId, agentName: orca["agentName"] as? String ?? "Agent",
      command: orca["command"] as? String, prompt: prompt)
  }
}

final class NotificationController: WKUserNotificationHostingController<AgentPromptLongLook> {
  private var title = ""
  private var bodyText = ""

  override var body: AgentPromptLongLook { AgentPromptLongLook(title: title, bodyText: bodyText) }

  override func didReceive(_ notification: UNNotification) {
    title = notification.request.content.title
    bodyText = notification.request.content.body
  }
}

struct AgentPromptLongLook: View {
  let title: String
  let bodyText: String

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 6) {
        Image(systemName: "terminal.fill")
          .font(.caption2.weight(.bold))
          .foregroundStyle(.black)
          .frame(width: 22, height: 22)
          .background(Theme.accent, in: Circle())
        Text("ORCA · NOW").font(.caption2.weight(.semibold)).foregroundStyle(Theme.secondary)
      }
      Text(title).font(.headline)
      Text(bodyText).font(.footnote).foregroundStyle(Color(white: 0.82))
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Theme.card, in: RoundedRectangle(cornerRadius: 22))
  }
}

#if DEBUG
  /// The long look plus the action buttons watchOS adds below it, for unattended simulator screenshots.
  struct NotificationPreview: View {
    let item: HostAgent

    var body: some View {
      ScrollView {
        VStack(spacing: 6) {
          AgentPromptLongLook(
            title: "\(item.agent.worktreeName) needs you",
            bodyText: "\(item.agent.agentLabel) wants to run “\(item.agent.pendingTool ?? item.agent.prompt?.title ?? "")”")
          Button("Allow") {}.buttonStyle(CapsuleButtonStyle(fill: Theme.done, foreground: .black))
          Button("Deny") {}.buttonStyle(CapsuleButtonStyle(fill: Theme.control, foreground: .white))
          Button("Reply") {}.buttonStyle(CapsuleButtonStyle(fill: Color(white: 0x2C / 255), foreground: Theme.accent))
        }
      }
      .toolbar(.hidden, for: .navigationBar)
    }
  }
#endif
