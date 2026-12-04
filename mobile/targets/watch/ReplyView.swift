import SwiftUI

/// Screen 3: dictate a reply and send it to the agent. The system text input offers dictation.
struct ReplyView: View {
  @EnvironmentObject private var store: AgentStore
  @Environment(\.dismiss) private var dismiss
  let item: HostAgent
  var initialText = ""
  @State private var text = ""
  @State private var sending = false
  @State private var message: String?

  var body: some View {
    ScrollView {
      VStack(spacing: 10) {
        if text.isEmpty {
          TextField("Dictate a reply", text: $text)
            .textContentType(.none)
        } else {
          Text("“\(text)”")
            .font(.system(.body).weight(.medium))
            .frame(maxWidth: .infinity, alignment: .leading)
            .onTapGesture { text = "" }
        }
        Waveform(active: text.isEmpty)
        Text(text.isEmpty ? "Tap to dictate" : "Tap the text to redo it")
          .font(.caption2)
          .foregroundStyle(Theme.secondary)
        if let message {
          Text(message).font(.footnote).foregroundStyle(Theme.needsYou)
        }
        Button(sending ? "Sending…" : "Send to agent", action: send)
          .buttonStyle(CapsuleButtonStyle(fill: Theme.accent, foreground: .black))
          .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
      }
    }
    .navigationTitle("Reply to \(item.agent.worktreeName)")
    .onAppear { if text.isEmpty { text = initialText } }
  }

  private func send() {
    sending = true
    Task {
      defer { sending = false }
      do {
        try await store.send(item, text: text)
        dismiss()
      } catch {
        message = error.localizedDescription
      }
    }
  }
}

private struct Waveform: View {
  let active: Bool
  private let heights: [CGFloat] = [10, 22, 32, 18, 38, 26, 14, 28, 18, 8]

  var body: some View {
    HStack(spacing: 4) {
      ForEach(heights.indices, id: \.self) { index in
        Capsule().fill(Theme.accent.opacity(active ? 0.35 : 1)).frame(width: 4, height: heights[index])
      }
    }
    .frame(height: 40)
    .accessibilityHidden(true)
  }
}
