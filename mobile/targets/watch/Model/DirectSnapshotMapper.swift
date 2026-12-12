import Foundation

/// Builds the sessions and prompts for one Mac from `worktree.ps` and `agentPrompt.listPending`,
/// keyed exactly as the phone keys them (`host|term|paneKey`, `host|chat|sessionId`).
enum DirectSnapshotMapper {
  private static let chatPanePrefix = "structured-agent-session-"

  struct AgentRow: Decodable {
    var paneKey: String
    var terminalHandle: String?
    var state: String
    var agentType: String?
    var prompt: String?
    var taskTitle: String?
    var displayName: String?
    var conversationName: String?
    var lastAssistantMessage: String?
    var toolName: String?
    var updatedAt: Double
  }

  struct WorktreeRow: Decodable {
    var worktreeId: String
    var displayName: String?
    var agents: [AgentRow]?
  }

  struct Catalog: Decodable {
    var worktrees: [WorktreeRow]
  }

  struct PendingPrompt: Decodable {
    struct Target: Decodable {
      var type: String
      var sessionId: String?
      var terminal: String?
    }
    struct Option: Decodable {
      var optionId: String
      var label: String
      var role: String
    }
    var promptId: String
    var kind: String
    var target: Target
    var title: String
    var detail: String?
    var options: [Option]
    var createdAt: Double
  }

  struct Pending: Decodable {
    var prompts: [PendingPrompt]
  }

  static func chatSessionId(paneKey: String) -> String? {
    guard paneKey.hasPrefix(chatPanePrefix), let colon = paneKey.lastIndex(of: ":") else {
      return nil
    }
    let id = paneKey[paneKey.index(paneKey.startIndex, offsetBy: chatPanePrefix.count)..<colon]
    return id.isEmpty ? nil : String(id)
  }

  static func sessionKey(hostId: String, row: AgentRow) -> String {
    if let chat = chatSessionId(paneKey: row.paneKey) {
      return "\(hostId)|chat|\(chat)"
    }
    return "\(hostId)|term|\(row.paneKey)"
  }

  static func map(hostId: String, catalog: Catalog, pending: Pending) -> ([WatchSession], [WatchPrompt]) {
    var keyByTerminal: [String: String] = [:]
    var sessions: [WatchSession] = []
    for worktree in catalog.worktrees {
      for row in worktree.agents ?? [] {
        let key = sessionKey(hostId: hostId, row: row)
        if let handle = row.terminalHandle { keyByTerminal[handle] = key }
        let status: WatchSessionStatus =
          row.state == "blocked" || row.state == "waiting" ? .needsInput
          : row.state == "working" ? .working : row.state == "done" ? .done : .idle
        let title = [row.conversationName, row.taskTitle, row.displayName, row.prompt, row.agentType]
          .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
          .first { !$0.isEmpty } ?? row.paneKey
        sessions.append(WatchSession(
          key: key, hostId: hostId, title: String(title.prefix(120)),
          agent: row.agentType ?? "agent",
          workspace: worktree.displayName ?? worktree.worktreeId, status: status,
          latest: (row.lastAssistantMessage ?? row.prompt).map { String($0.prefix(280)) },
          toolName: row.toolName, updatedAt: Int64(row.updatedAt),
          // Sending text and stopping go through the phone; without it only prompts are answerable.
          canSend: false, pendingPromptId: nil))
      }
    }
    let prompts: [WatchPrompt] = pending.prompts.compactMap { prompt in
      let key: String?
      if prompt.target.type == "chat", let id = prompt.target.sessionId {
        key = "\(hostId)|chat|\(id)"
      } else if let terminal = prompt.target.terminal {
        key = keyByTerminal[terminal] ?? "\(hostId)|term|\(terminal)"
      } else {
        key = nil
      }
      guard let key else { return nil }
      return WatchPrompt(
        hostId: hostId, promptId: prompt.promptId, sessionKey: key, kind: prompt.kind,
        title: prompt.title, detail: prompt.detail,
        // The Mac lets a Watch key allow once or deny a permission, so nothing else is offered without the phone.
        options: prompt.options.map {
          WatchPromptOption(optionId: $0.optionId, label: $0.label, role: WatchOptionRole(rawValue: $0.role) ?? .other)
        }.filter { prompt.kind == "question" ? $0.role != .approveAlways : $0.role == .approve || $0.role == .deny },
        createdAt: Int64(prompt.createdAt))
    }
    for prompt in prompts {
      if let index = sessions.firstIndex(where: { $0.key == prompt.sessionKey }), sessions[index].pendingPromptId == nil {
        sessions[index].pendingPromptId = prompt.promptId
        sessions[index].status = .needsInput
      }
    }
    return (sessions, prompts)
  }

  /// Replaces only this host's sessions and prompts; the phone's feed, bots and usage stay as last seen.
  static func merge(
    into base: WatchSnapshot?, hostId: String, hostName: String,
    sessions: [WatchSession], prompts: [WatchPrompt], now: Int64
  ) -> WatchSnapshot {
    var snapshot = base ?? WatchSnapshot(v: 1, generatedAt: now, hosts: [], sessions: [], prompts: [], feed: [])
    snapshot.generatedAt = now
    snapshot.sessions = snapshot.sessions.filter { $0.hostId != hostId } + sessions
    snapshot.prompts = snapshot.prompts.filter { $0.hostId != hostId } + prompts
    if let needs = snapshot.needsYou {
      snapshot.needsYou = mergeNeeds(needs, hostId: hostId, sessions: sessions, prompts: prompts)
    }
    if let index = snapshot.hosts.firstIndex(where: { $0.hostId == hostId }) {
      snapshot.hosts[index].connection = .connected
    } else {
      snapshot.hosts.append(WatchHost(hostId: hostId, name: hostName, connection: .connected))
    }
    return snapshot
  }

  /// The phone's inbox, rebuilt for this host the way watch-needs.ts builds it: prompts first, then
  /// sessions waiting without one. Bot rows stay as the phone last sent them, since only it reads bots.
  static func mergeNeeds(
    _ needs: [WatchNeed], hostId: String, sessions: [WatchSession], prompts: [WatchPrompt]
  ) -> [WatchNeed] {
    let mine = needs.filter { $0.hostId == hostId }
    let botBySession = Dictionary(
      mine.compactMap { row in row.sessionKey.flatMap { key in row.botId.map { (key, $0) } } },
      uniquingKeysWith: { first, _ in first })
    let prompted = Set(prompts.map(\.sessionKey))
    let waiting = Set(sessions.filter { $0.status == .needsInput && !prompted.contains($0.key) }.map(\.key))
    var rows = needs.filter { row in
      guard row.hostId == hostId else { return true }
      if row.key.hasPrefix("prompt:") || row.key.hasPrefix("session:") { return false }
      return row.sessionKey.map { !prompted.contains($0) && !waiting.contains($0) } ?? true
    }
    rows += prompts.map { prompt in
      WatchNeed(hostId: hostId, key: "prompt:\(prompt.promptId)", title: prompt.title,
                botId: botBySession[prompt.sessionKey], sessionKey: prompt.sessionKey,
                promptId: prompt.promptId, updatedAt: prompt.createdAt)
    }
    rows += sessions.filter { waiting.contains($0.key) }.map { session in
      WatchNeed(hostId: hostId, key: "session:\(session.key)", title: session.title,
                botId: botBySession[session.key], sessionKey: session.key, updatedAt: session.updatedAt)
    }
    return rows.sorted { $0.updatedAt > $1.updatedAt }
  }
}
