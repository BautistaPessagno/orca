import ExpoModulesCore
import WatchConnectivity

private let STATE_EVENT = "onWatchStateChange"
private let REQUEST_EVENT = "onWatchRequest"
// Key the Watch app reads from applicationContext; latest context wins, delivered when the Watch wakes.
private let CONTEXT_KEY = "orca.watch.credentials.v1"
private let HINT_KEY = "orca.watch.hint.v1"

public class ExpoWatchConnectivityModule: Module {
  private var delegate: SessionDelegate?

  public func definition() -> ModuleDefinition {
    Name("ExpoWatchConnectivity")
    Events(STATE_EVENT, REQUEST_EVENT)

    OnCreate {
      guard WCSession.isSupported() else { return }
      let delegate = SessionDelegate(
        onState: { [weak self] in self?.sendEvent(STATE_EVENT, Self.state()) },
        onRequest: { [weak self] payload in self?.sendEvent(REQUEST_EVENT, payload) }
      )
      self.delegate = delegate
      WCSession.default.delegate = delegate
      WCSession.default.activate()
    }

    Function("getState") { () -> [String: Any] in
      Self.state()
    }

    // Credentials ride applicationContext: encrypted by the system in transit, replaced not queued.
    AsyncFunction("updateCredentials") { (json: String) in
      guard WCSession.isSupported(), WCSession.default.activationState == .activated else {
        throw WatchSessionUnavailable()
      }
      try WCSession.default.updateApplicationContext([CONTEXT_KEY: json])
    }

    // A refresh hint for the complication and agent list; the Watch then fetches over HTTPS.
    Function("sendRefreshHint") { (json: String) -> Bool in
      guard WCSession.isSupported(), WCSession.default.activationState == .activated,
        WCSession.default.isWatchAppInstalled
      else { return false }
      let payload: [String: Any] = [HINT_KEY: json]
      if WCSession.default.isComplicationEnabled
        && WCSession.default.remainingComplicationUserInfoTransfers > 0
      {
        WCSession.default.transferCurrentComplicationUserInfo(payload)
      } else if WCSession.default.isReachable {
        WCSession.default.sendMessage(payload, replyHandler: nil, errorHandler: nil)
      } else {
        WCSession.default.transferUserInfo(payload)
      }
      return true
    }
  }

  static func state() -> [String: Any] {
    guard WCSession.isSupported() else {
      return ["supported": false, "paired": false, "watchAppInstalled": false, "activated": false]
    }
    let session = WCSession.default
    return [
      "supported": true,
      "paired": session.isPaired,
      "watchAppInstalled": session.isWatchAppInstalled,
      "activated": session.activationState == .activated,
    ]
  }
}

struct WatchSessionUnavailable: Error, CustomStringConvertible {
  var description: String { "watch_session_unavailable" }
}

private final class SessionDelegate: NSObject, WCSessionDelegate {
  private let onState: () -> Void
  private let onRequest: ([String: Any]) -> Void

  init(onState: @escaping () -> Void, onRequest: @escaping ([String: Any]) -> Void) {
    self.onState = onState
    self.onRequest = onRequest
  }

  func session(
    _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    onState()
  }

  func sessionDidBecomeInactive(_ session: WCSession) {}

  func sessionDidDeactivate(_ session: WCSession) {
    // Why: switching to another paired Watch deactivates; reactivate so the new one gets credentials.
    session.activate()
  }

  func sessionWatchStateDidChange(_ session: WCSession) {
    onState()
  }

  // The Watch asks for (re-)enrollment, e.g. after the host answered `unauthorized`.
  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    onRequest(message)
  }

  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    onRequest(userInfo)
  }
}
