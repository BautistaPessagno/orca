import SwiftUI

/// Screen 4: last update, elapsed time, Message / Stop.
struct AgentDetailView: View {
  @EnvironmentObject private var store: AgentStore
  let item: HostAgent
  @State private var confirmStop = false
  @State private var message: String?

  private var agent: WatchAgent { item.agent }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 6) {
          StatusDot(state: agent.state)
          Text(statusLine)
            .font(.system(.footnote).weight(.semibold))
            .foregroundStyle(Theme.color(for: agent.state))
          Spacer()
          Text(agent.agentLabel).font(.footnote).foregroundStyle(Theme.secondary)
        }
        VStack(alignment: .leading, spacing: 4) {
          Text("LAST UPDATE").font(.caption2).foregroundStyle(Theme.secondary)
          Text(agent.lastUpdate ?? "No update yet.").font(.footnote)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
        if let title = agent.title {
          Text("Task: “\(title)”").font(.caption2).foregroundStyle(Theme.secondary).lineLimit(3)
        }
        if let message {
          Text(message).font(.footnote).foregroundStyle(Theme.needsYou)
        }
        HStack(spacing: 6) {
          NavigationLink("Message") { ReplyView(item: item) }
            .buttonStyle(CapsuleButtonStyle(fill: Theme.card, foreground: Theme.accent))
          Button("Stop") { confirmStop = true }
            .buttonStyle(CapsuleButtonStyle(fill: Theme.stopFill, foreground: Theme.stop))
            .disabled(agent.state != .working)
        }
      }
    }
    .navigationTitle(agent.worktreeName)
    .confirmationDialog("Stop \(agent.worktreeName)?", isPresented: $confirmStop) {
      Button("Stop agent", role: .destructive) { stop() }
    }
  }

  private var statusLine: String {
    switch agent.state {
    case .working: return "Working · \(elapsed(since: agent.stateStartedAt))"
    case .done: return "Done"
    case .needsYou: return "Needs you"
    case .idle: return "Idle"
    }
  }

  private func stop() {
    Task {
      do {
        try await store.stop(item)
      } catch {
        message = error.localizedDescription
      }
    }
  }
}
