import Foundation
import WidgetKit

@MainActor
final class AgentStore: ObservableObject {
  @Published private(set) var hosts: [HostCredential] = []
  @Published private(set) var snapshots: [String: WatchSnapshot] = [:]
  @Published private(set) var errors: [String: String] = [:]
  @Published private(set) var loading = false

  private let client = OneshotClient.shared

  init() {
    hosts = CredentialStore.load()
    PhoneLink.shared.onCredentials = { [weak self] incoming in
      guard let self else { return }
      self.hosts = CredentialStore.merge(incoming, into: self.hosts)
      CredentialStore.save(self.hosts)
      Task { await self.refresh() }
    }
    PhoneLink.shared.onRefreshHint = { [weak self] _ in
      Task { await self?.refresh() }
    }
    PhoneLink.shared.activate()
  }

  var agents: [HostAgent] {
    hosts.flatMap { host in
      (snapshots[host.hostId]?.agents ?? []).map { HostAgent(host: host, agent: $0) }
    }
  }

  var needsYou: [HostAgent] { agents.filter { $0.agent.state == .needsYou } }

  var totals: Counts {
    let all = snapshots.values
    return Counts(
      needsYou: all.reduce(0) { $0 + $1.counts.needsYou },
      working: all.reduce(0) { $0 + $1.counts.working },
      done: all.reduce(0) { $0 + $1.counts.done }
    )
  }

  var headerHostName: String {
    hosts.count == 1 ? (snapshots[hosts[0].hostId]?.hostName ?? hosts[0].name) : "\(hosts.count) Macs"
  }

  /// Pull-only: refreshed on launch, on foreground, and when the phone forwards a hint. No polling.
  func refresh() async {
    loading = true
    defer { loading = false }
    await withTaskGroup(of: (String, Result<WatchSnapshot, Error>).self) { group in
      for host in hosts {
        group.addTask {
          do {
            return (host.hostId, .success(try await self.client.call("watch.snapshot", host: host)))
          } catch {
            return (host.hostId, .failure(error))
          }
        }
      }
      for await (hostId, result) in group {
        switch result {
        case .success(let snapshot):
          snapshots[hostId] = snapshot
          errors[hostId] = nil
        case .failure(let error):
          errors[hostId] = error.localizedDescription
          if (error as? OneshotError)?.isUnauthorized == true {
            PhoneLink.shared.requestEnrollment(hostId: hostId)
          }
        }
      }
    }
    SnapshotCache.write(totals: totals, top: needsYou.first ?? agents.first)
  }

  func respond(_ item: HostAgent, optionId: String) async throws {
    guard let prompt = item.agent.prompt else {
      throw OneshotError(code: "unsupported", message: "Answer this one on your Mac.")
    }
    let params: [String: Any] = [
      "sessionId": prompt.sessionId,
      "itemId": prompt.itemId,
      "expectedRevision": prompt.revision,
      "expectedFence": prompt.fence,
      "optionId": optionId,
    ]
    defer { Task { await refresh() } }
    _ = try await client.call("watch.respond", params: params, host: item.host, as: Ignored.self)
  }

  func send(_ item: HostAgent, text: String) async throws {
    defer { Task { await refresh() } }
    _ = try await client.call(
      "watch.send", params: ["agentId": item.agent.id, "text": text], host: item.host, as: Ignored.self)
  }

  func stop(_ item: HostAgent) async throws {
    defer { Task { await refresh() } }
    _ = try await client.call("watch.stop", params: ["agentId": item.agent.id], host: item.host, as: Ignored.self)
  }

  /// Notification actions carry ids, not a snapshot row; answer straight from them.
  func respond(hostId: String, prompt: PendingPrompt, optionId: String) async throws {
    guard let host = hosts.first(where: { $0.hostId == hostId }) else {
      throw OneshotError(code: "not_found", message: "This Watch isn't set up for that Mac.")
    }
    let agent = WatchAgent(
      id: "session:\(prompt.sessionId)", worktreeId: nil, worktreeName: "", agentType: nil,
      state: .needsYou, title: nil, lastUpdate: nil, pendingTool: nil, stateStartedAt: 0, prompt: prompt)
    try await respond(HostAgent(host: host, agent: agent), optionId: optionId)
  }

  func find(_ id: String) -> HostAgent? { agents.first { $0.id == id } }
}

/// What the complication shows; written by the app after each refresh.
enum SnapshotCache {
  static let suite = UserDefaults(suiteName: "group.com.stably.orca.mobile.watch") ?? .standard

  static func write(totals: Counts, top: HostAgent?) {
    let summary: [String: Any] = [
      "needsYou": totals.needsYou,
      "working": totals.working,
      "headline": top.map { "\($0.agent.worktreeName) · \($0.agent.state == .needsYou ? "needs you" : $0.agent.state.rawValue)" } ?? "",
      "detail": top?.agent.pendingTool ?? top?.agent.prompt?.title ?? top?.agent.lastUpdate ?? "",
      "updatedAt": Date().timeIntervalSince1970,
    ]
    suite.set(summary, forKey: "orca.watch.summary.v1")
    WidgetCenter.shared.reloadAllTimelines()
  }
}
