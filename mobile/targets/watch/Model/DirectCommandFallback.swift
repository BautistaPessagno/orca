import Foundation

/// What the Watch can still do when its phone is out of reach: refresh sessions and prompts, and
/// answer a prompt (chat or terminal; the Mac refuses a stale one). Everything else waits for the phone.
struct DirectCommandFallback: Sendable {
  let transport: DirectHostTransport
  let routes: @Sendable () -> [DirectHostRoute]

  static func handles(_ command: WatchCommand) -> Bool {
    command.type == "refresh" || command.type == "respond"
  }

  func send(_ command: WatchCommand, base: WatchSnapshot?) async -> WatchReply? {
    guard Self.handles(command), transport.available else { return nil }
    if command.type == "respond" {
      return await respond(command, base: base)
    }
    let snapshot = await refresh(base: base)
    return snapshot.map { WatchReply(v: 1, id: command.id, ok: true, snapshot: $0, reason: nil) }
  }

  private func refresh(base: WatchSnapshot?) async -> WatchSnapshot? {
    var snapshot = base
    var reached = false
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
      let name = snapshot?.hosts.first { $0.hostId == route.hostId }?.name ?? route.hostId
      snapshot = DirectSnapshotMapper.merge(
        into: snapshot, hostId: route.hostId, hostName: name, sessions: sessions, prompts: prompts,
        now: Int64(Date().timeIntervalSince1970 * 1000))
      reached = true
    }
    return reached ? snapshot : nil
  }

  private func respond(_ command: WatchCommand, base: WatchSnapshot?) async -> WatchReply? {
    guard let hostId = command.hostId, let promptId = command.promptId, let optionId = command.optionId,
          let route = routes().first(where: { $0.hostId == hostId })
    else {
      return nil
    }
    let params = ["promptId": promptId, "optionId": optionId, "clientOperationId": command.id]
    guard let result = try? await transport.call("agentPrompt.respond", params: params, route: route) as? [String: Any]
    else {
      return nil
    }
    guard result["ok"] as? Bool == true else {
      return WatchReply(v: 1, id: command.id, ok: false, snapshot: nil, reason: result["reason"] as? String ?? "unknown")
    }
    return WatchReply(v: 1, id: command.id, ok: true, snapshot: await refresh(base: base) ?? base, reason: nil)
  }

  private func decode<T: Decodable>(_ type: T.Type, from json: Any) -> T? {
    guard JSONSerialization.isValidJSONObject(json), let data = try? JSONSerialization.data(withJSONObject: json) else {
      return nil
    }
    return try? JSONDecoder().decode(type, from: data)
  }
}
