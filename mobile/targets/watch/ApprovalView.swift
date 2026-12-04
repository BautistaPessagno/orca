import SwiftUI

/// Screen 2: the agent's pending request, Allow / Deny / Reply.
struct ApprovalView: View {
  @EnvironmentObject private var store: AgentStore
  @Environment(\.dismiss) private var dismiss
  let item: HostAgent
  @State private var busy = false
  @State private var message: String?

  private var prompt: PendingPrompt? { item.agent.prompt }
  private var request: String {
    prompt?.detail ?? item.agent.pendingTool ?? prompt?.title ?? "Waiting for your input"
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        Text(prompt == nil && item.agent.pendingTool != nil ? "Wants to run a command:" : (prompt?.title ?? "Needs your input"))
          .font(.system(.body).weight(.medium))
        Text(request)
          .font(.system(.footnote, design: .monospaced))
          .foregroundStyle(Color(white: 0.82))
          .padding(10)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(Theme.card, in: RoundedRectangle(cornerRadius: 16))
        Text("asked \(elapsed(since: item.agent.stateStartedAt)) ago")
          .font(.caption2)
          .foregroundStyle(Theme.secondary)
        if let message {
          Text(message).font(.footnote).foregroundStyle(Theme.needsYou)
        }
        if prompt != nil {
          HStack(spacing: 6) {
            Button("Allow") { answer(["allow", "yes", "approve", "accept"]) }
              .buttonStyle(CapsuleButtonStyle(fill: Theme.done, foreground: .black))
            Button("Deny") { answer(["deny", "no", "reject", "decline"]) }
              .buttonStyle(CapsuleButtonStyle(fill: Theme.control, foreground: .white))
          }
          .disabled(busy)
        } else {
          // Why: terminal prompts have no host-side compare-and-set yet; typing keys into the
          // PTY could land on a different prompt than the one shown here.
          Text("Allow and Deny work for Orca chat sessions. Reply, or answer this one on your Mac.")
            .font(.caption2)
            .foregroundStyle(Theme.secondary)
        }
        NavigationLink {
          ReplyView(item: item)
        } label: {
          Label("Reply", systemImage: "mic.fill").frame(maxWidth: .infinity)
        }
        .buttonStyle(CapsuleButtonStyle(fill: Theme.card, foreground: Theme.accent))
      }
    }
    .navigationTitle {
      Text(item.agent.worktreeName).foregroundStyle(Theme.needsYou)
    }
  }

  private func answer(_ words: [String]) {
    // Never fall back to another option: a Deny must not land on Allow.
    guard let option = prompt?.option(matching: words) else {
      message = "No matching choice. Answer on your Mac."
      return
    }
    busy = true
    Task {
      defer { busy = false }
      do {
        try await store.respond(item, optionId: option.id)
        dismiss()
      } catch let error as OneshotError where error.isStale {
        message = "Already answered elsewhere."
      } catch {
        message = error.localizedDescription
      }
    }
  }
}
