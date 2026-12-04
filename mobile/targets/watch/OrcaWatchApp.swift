import SwiftUI
import UserNotifications
import WatchKit

@main
struct OrcaWatchApp: App {
  @WKApplicationDelegateAdaptor private var delegate: AppDelegate
  @StateObject private var store = AppModel.store
  @Environment(\.scenePhase) private var scenePhase

  var body: some Scene {
    WindowGroup {
      RootView().environmentObject(store)
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { Task { await store.refresh() } }
    }
    WKNotificationScene(controller: NotificationController.self, category: AgentPromptNotification.category)
  }
}

@MainActor
enum AppModel {
  /// Shared with the notification delegate, which answers actions without a view.
  static let store = AgentStore()
}

struct RootView: View {
  @EnvironmentObject private var store: AgentStore
  @State private var path: [String] = []

  var body: some View {
    NavigationStack(path: $path) {
      AgentsView(path: $path)
        .navigationDestination(for: String.self) { id in
          if id == "notification-preview", let item = store.needsYou.first {
            NotificationPreview(item: item)
          } else if id == "reply", let item = store.needsYou.first {
            ReplyView(item: item, initialText: DevReplyText.value)
          } else if let item = store.find(id) {
            if item.agent.state == .needsYou {
              ApprovalView(item: item)
            } else {
              AgentDetailView(item: item)
            }
          } else {
            Text("This agent is gone.").foregroundStyle(Theme.secondary)
          }
        }
    }
    .tint(Theme.accent)
    .task {
      await store.refresh()
      #if DEBUG
        openDevScreen()
      #endif
    }
  }

  #if DEBUG
    /// Simulator screenshots: ORCA_WATCH_DEV_SCREEN=approval|detail opens that screen on launch.
    private func openDevScreen() {
      switch DevCredentials.demoScreen {
      case "approval": if let item = store.needsYou.first { path = [item.id] }
      case "detail": if let item = store.agents.first(where: { $0.agent.state == .working }) { path = [item.id] }
      case "reply": if let item = store.needsYou.first { path = [item.id, "reply"] }
      case "notification": path = ["notification-preview"]
      default: break
      }
    }
  #endif
}

final class AppDelegate: NSObject, WKApplicationDelegate, UNUserNotificationCenterDelegate {
  func applicationDidFinishLaunching() {
    AgentPromptNotification.register()
    UNUserNotificationCenter.current().delegate = self
    #if DEBUG
      // Simulator screenshots run unattended; the system prompt would cover every screen.
      if DevCredentials.fromLaunchEnvironment() != nil { return }
    #endif
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification
  ) async -> UNNotificationPresentationOptions {
    [.banner, .sound]
  }

  // Runs with the app in the foreground (all actions are `.foreground`), so the HTTPS call has network.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
  ) async {
    guard let payload = AgentPromptNotification.payload(from: response.notification.request.content.userInfo)
    else { return }
    await MainActor.run { () -> Void in
      let store = AppModel.store
      Task {
        switch response.actionIdentifier {
        case AgentPromptNotification.allow, AgentPromptNotification.deny:
          let words =
            response.actionIdentifier == AgentPromptNotification.allow
            ? ["allow", "yes", "approve", "accept"] : ["deny", "no", "reject", "decline"]
          if let prompt = payload.prompt, let option = prompt.option(matching: words) {
            try? await store.respond(hostId: payload.hostId, prompt: prompt, optionId: option.id)
          }
        case AgentPromptNotification.reply:
          let text = (response as? UNTextInputNotificationResponse)?.userText ?? ""
          await store.refresh()
          if let prompt = payload.prompt,
            let item = store.agents.first(where: { $0.agent.prompt?.itemId == prompt.itemId }), !text.isEmpty
          {
            try? await store.send(item, text: text)
          }
        default:
          await store.refresh()
        }
      }
    }
  }
}

enum DevReplyText {
  #if DEBUG
    static var value: String { ProcessInfo.processInfo.environment["ORCA_WATCH_DEV_REPLY"] ?? "" }
  #else
    static let value = ""
  #endif
}
