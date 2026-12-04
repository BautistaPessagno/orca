import Foundation

// Mirrors src/shared/watch-oneshot-protocol.ts. Keep field names in sync.

struct PromptOption: Codable, Hashable {
  let id: String
  let label: String
}

struct PendingPrompt: Codable, Hashable {
  let sessionId: String
  let itemId: String
  let revision: Int
  let fence: Int
  let kind: String
  let title: String
  let detail: String?
  let options: [PromptOption]

  /// The option a one-tap Allow/Deny maps to, by id first, then by label.
  func option(matching words: [String]) -> PromptOption? {
    options.first { option in
      words.contains { option.id.lowercased() == $0 || option.label.lowercased().hasPrefix($0) }
    }
  }
}

enum AgentState: String, Codable {
  case needsYou = "needs-you"
  case working
  case done
  case idle
}

struct WatchAgent: Codable, Hashable, Identifiable {
  let id: String
  let worktreeId: String?
  let worktreeName: String
  let agentType: String?
  let state: AgentState
  let title: String?
  let lastUpdate: String?
  let pendingTool: String?
  let stateStartedAt: Double
  let prompt: PendingPrompt?

  var agentLabel: String {
    guard let type = agentType, !type.isEmpty else { return "Agent" }
    return type.prefix(1).uppercased() + type.dropFirst()
  }

  var isTerminal: Bool { id.hasPrefix("pane:") }
}

struct Counts: Codable, Hashable {
  let needsYou: Int
  let working: Int
  let done: Int
}

struct WatchSnapshot: Codable, Hashable {
  let hostName: String
  let generatedAt: Double
  let counts: Counts
  let agents: [WatchAgent]
}

/// One paired desktop, as handed over by the phone after `watch.enroll`.
struct HostCredential: Codable, Hashable, Identifiable {
  struct Relay: Codable, Hashable {
    let cellUrl: String
    let relayHostId: String
  }

  let hostId: String
  let name: String
  let watchId: String
  let token: String
  let hostPublicKeyB64: String
  let lanUrls: [String]
  let relay: Relay?

  var id: String { hostId }
}

struct CredentialContext: Codable {
  let v: Int
  let issuedAt: Double
  let hosts: [HostCredential]
}

/// An agent tagged with the host it lives on; ids are only unique per host.
struct HostAgent: Hashable, Identifiable {
  let host: HostCredential
  let agent: WatchAgent

  var id: String { "\(host.hostId)|\(agent.id)" }
}
