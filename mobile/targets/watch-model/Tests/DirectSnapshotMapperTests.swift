import XCTest
@testable import OrcaWatchModel

final class DirectSnapshotMapperTests: XCTestCase {
  // Keys must match the phone's, or a direct refresh duplicates sessions the phone already listed.
  func testKeysSessionsLikeThePhoneAndAttachesTerminalPromptsByHandle() throws {
    let catalog = try JSONDecoder().decode(DirectSnapshotMapper.Catalog.self, from: Data(#"""
      {"worktrees":[{"worktreeId":"wt-1","displayName":"hornero","agents":[
        {"paneKey":"tab-1:leaf-1","terminalHandle":"term_7","state":"waiting","agentType":"claude","updatedAt":5},
        {"paneKey":"structured-agent-session-s-9:0a1b2c3d-0000-4000-a000-000000000000","state":"working","agentType":"codex","updatedAt":6}
      ]}]}
      """#.utf8))
    let pending = try JSONDecoder().decode(DirectSnapshotMapper.Pending.self, from: Data(#"""
      {"prompts":[
        {"promptId":"p-term","kind":"permission","target":{"type":"terminal","terminal":"term_7"},"title":"Run tests?",
         "options":[{"optionId":"1","label":"Yes","role":"approve"},{"optionId":"3","label":"No","role":"deny"}],"createdAt":7},
        {"promptId":"p-chat","kind":"permission","target":{"type":"chat","sessionId":"s-9"},"title":"Fetch?",
         "options":[{"optionId":"allow","label":"Allow","role":"approve"}],"createdAt":8}
      ]}
      """#.utf8))

    let (sessions, prompts) = DirectSnapshotMapper.map(hostId: "h", catalog: catalog, pending: pending)

    XCTAssertEqual(sessions.map(\.key), ["h|term|tab-1:leaf-1", "h|chat|s-9"])
    XCTAssertEqual(prompts.map(\.sessionKey), ["h|term|tab-1:leaf-1", "h|chat|s-9"])
    XCTAssertEqual(sessions.map(\.pendingPromptId), ["p-term", "p-chat"])
    XCTAssertTrue(sessions.allSatisfy { $0.status == .needsInput && !$0.canSend })
  }

  func testMergeReplacesOnlyThatHost() {
    let other = WatchSession(key: "x|term|1", hostId: "x", title: "t", agent: "a", workspace: "w",
                             status: .working, latest: nil, toolName: nil, updatedAt: 1, canSend: true, pendingPromptId: nil)
    // The phone's inbox wins over prompts on screen, so a stale row there hides the fresh prompt.
    let stale = WatchNeed(hostId: "h", key: "prompt:old", title: "old", promptId: "old", updatedAt: 1)
    let bot = WatchNeed(hostId: "h", key: "bot:x", title: "bot", botId: "b", updatedAt: 1)
    var base = WatchSnapshot(v: 1, generatedAt: 1, hosts: [], sessions: [other], prompts: [], feed: [])
    base.needsYou = [stale, bot]
    let fresh = WatchPrompt(hostId: "h", promptId: "new", sessionKey: "h|term|2", kind: "permission",
                            title: "new", detail: nil, options: [], createdAt: 3)

    let merged = DirectSnapshotMapper.merge(into: base, hostId: "h", hostName: "Mac", sessions: [], prompts: [fresh], now: 2)

    XCTAssertEqual(merged.sessions, [other])
    XCTAssertEqual(merged.hosts.map(\.hostId), ["h"])
    XCTAssertEqual(merged.needsYou?.map(\.key), ["prompt:new", "bot:x"])
  }
}
