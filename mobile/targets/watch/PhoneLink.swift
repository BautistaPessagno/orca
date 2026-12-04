import Foundation
import WatchConnectivity

/// Receives host credentials and refresh hints from the iPhone (expo-watch-connectivity).
final class PhoneLink: NSObject, WCSessionDelegate {
  static let shared = PhoneLink()

  private static let credentialsKey = "orca.watch.credentials.v1"
  private static let hintKey = "orca.watch.hint.v1"

  var onCredentials: (([HostCredential]) -> Void)?
  var onRefreshHint: ((String?) -> Void)?

  func activate() {
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  /// After a host answers `unauthorized` (the phone re-paired, or rotated our token).
  func requestEnrollment(hostId: String) {
    guard WCSession.default.activationState == .activated else { return }
    let message: [String: Any] = ["type": "enroll-request", "hostId": hostId]
    if WCSession.default.isReachable {
      WCSession.default.sendMessage(message, replyHandler: nil) { _ in
        WCSession.default.transferUserInfo(message)
      }
    } else {
      WCSession.default.transferUserInfo(message)
    }
  }

  func session(
    _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    if activationState == .activated { receive(session.receivedApplicationContext) }
  }

  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    receive(applicationContext)
  }

  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    receive(userInfo)
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    receive(message)
  }

  private func receive(_ payload: [String: Any]) {
    if let raw = payload[Self.credentialsKey] as? String, let data = raw.data(using: .utf8),
      let context = try? JSONDecoder().decode(CredentialContext.self, from: data)
    {
      DispatchQueue.main.async { self.onCredentials?(context.hosts) }
    }
    if let hint = payload[Self.hintKey] as? String {
      let hostId = (try? JSONSerialization.jsonObject(with: Data(hint.utf8)) as? [String: Any])?["hostId"]
      DispatchQueue.main.async { self.onRefreshHint?(hostId as? String) }
    }
  }
}
