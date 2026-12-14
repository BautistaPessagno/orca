import Foundation

/// What the Watch can still do when its phone is out of reach: refresh sessions and prompts, and
/// answer a prompt (chat or terminal; the Mac refuses a stale one). Everything else waits for the phone.
struct DirectCommandFallback: Sendable {
  let transport: DirectHostTransport
  let routes: @Sendable () -> [DirectHostRoute]

  static func handles(_ command: WatchCommand) -> Bool {
    command.type == "refresh" || command.type == "respond"
  }

  func send(_ command: WatchCommand, base: @Sendable () -> WatchSnapshot?) async -> WatchReply? {
    guard Self.handles(command), transport.available else { return nil }
    if command.type == "respond" {
      return await respond(command, base: base)
    }
    let snapshot = await refresh(base: base)
    return snapshot.map { WatchReply(v: 1, id: command.id, ok: true, snapshot: $0, reason: nil) }
  }

  private func refresh(base: @Sendable () -> WatchSnapshot?) async -> WatchSnapshot? {
    var reached: [(hostId: String, sessions: [WatchSession], prompts: [WatchPrompt])] = []
    for route in routes() {
      guard
        let catalogJSON = try? await transport.call("worktree.ps", params: ["limit": 500], route: route),
        let pendingJSON = try? await transport.call("agentPrompt.listPending", params: [:], route: route),
        let catalog = decode(DirectSnapshotMapper.Catalog.self, from: catalogJSON),
        let pending = decode(DirectSnapshotMapper.Pending.self, from: pendingJSON)
      else {
        continue
      }
      let (sessions, prompts) = DirectSnapshotMapper.map(hostId: route.hostId, catalog: catalog, pending: pending)
      reached.append((route.hostId, sessions, prompts))
    }
    // Read after the network: merging into a snapshot from before it would undo what landed meanwhile.
    var snapshot = base()
    for host in reached {
      let name = snapshot?.hosts.first { $0.hostId == host.hostId }?.name ?? host.hostId
      snapshot = DirectSnapshotMapper.merge(
        into: snapshot, hostId: host.hostId, hostName: name, sessions: host.sessions, prompts: host.prompts,
        now: Int64(Date().timeIntervalSince1970 * 1000))
    }
    return reached.isEmpty ? nil : snapshot
  }

  private func respond(_ command: WatchCommand, base: @Sendable () -> WatchSnapshot?) async -> WatchReply? {
    guard let hostId = command.hostId, let promptId = command.promptId, let optionId = command.optionId,
          let route = routes().first(where: { $0.hostId == hostId })
    else {
      return nil
    }
    let params = ["promptId": promptId, "optionId": optionId, "clientOperationId": command.id]
    let result: [String: Any]
    do {
      guard let answer = try await transport.call("agentPrompt.respond", params: params, route: route) as? [String: Any]
      else {
        return nil
      }
      result = answer
    } catch let refused as DirectCallError where refused.code == "forbidden" {
      // The Mac heard and said no: report that, not a phone that never answered.
      return WatchReply(v: 1, id: command.id, ok: false, snapshot: nil, reason: "needs_phone")
    } catch {
      return nil
    }
    guard result["ok"] as? Bool == true else {
      return WatchReply(v: 1, id: command.id, ok: false, snapshot: nil, reason: result["reason"] as? String ?? "unknown")
    }
    return WatchReply(v: 1, id: command.id, ok: true, snapshot: await refresh(base: base) ?? base(), reason: nil)
  }

  private func decode<T: Decodable>(_ type: T.Type, from json: Any) -> T? {
    guard JSONSerialization.isValidJSONObject(json), let data = try? JSONSerialization.data(withJSONObject: json) else {
      return nil
    }
    return try? JSONDecoder().decode(type, from: data)
  }
}
