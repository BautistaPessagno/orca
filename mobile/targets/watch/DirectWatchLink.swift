import CryptoKit
import Foundation
import Security
import WatchConnectivity

/// Lets the Watch reach its Macs when the phone can't relay: an Ed25519 key that never leaves this
/// Watch (keychain, this device only, readable after first unlock so a locked wrist can answer),
/// and the routes the phone publishes once each Mac has enrolled that key.
final class DirectWatchLink: @unchecked Sendable {
  static let shared = DirectWatchLink()

  private static let keychainService = "dev.onorca.watch.direct"
  private static let routesKey = "orca.watch.directRoutes.v1"
  private let lock = NSLock()
  private var routes: [DirectHostRoute]
  private var signer: Curve25519.Signing.PrivateKey?
  private var enrollSent = false
  private let defaults = WatchAppGroup.defaults()

  private init() {
    routes = (defaults.data(forKey: Self.routesKey))
      .flatMap { try? JSONDecoder().decode([DirectHostRoute].self, from: $0) } ?? []
  }

  private var fallback: DirectCommandFallback {
    DirectCommandFallback(
      transport: DirectHostTransport(
        routes: { [unowned self] in self.currentRoutes() },
        signer: { [unowned self] in self.signingKey() }),
      routes: { [unowned self] in self.currentRoutes() })
  }

  func currentRoutes() -> [DirectHostRoute] {
    lock.withLock { routes }
  }

  func update(context: [String: Any]) {
    guard let next = DirectHostRoute.decode(context: context) else { return }
    lock.withLock { routes = next }
    defaults.set(try? JSONEncoder().encode(next), forKey: Self.routesKey)
  }

  /// The phone first; only when it is unreachable does a refresh or an answer go to the Mac directly.
  func send(
    _ command: WatchCommand, phone: PhoneWatchTransport, base: @Sendable () -> WatchSnapshot?
  ) async -> WatchReply {
    let reply = await phone.send(command)
    if reply.ok, currentRoutes().isEmpty {
      enrollWithPhone()
    }
    guard !reply.ok, reply.reason == WatchPhoneIssue.waiting.rawValue || reply.reason == WatchPhoneIssue.timedOut.rawValue
    else {
      return reply
    }
    return await fallback.send(command, base: base) ?? reply
  }

  /// Hands the phone this Watch's public key; the phone enrolls it on each paired Mac. Once per launch.
  func enrollWithPhone() {
    guard !lock.withLock({ enrollSent }), WCSession.default.activationState == .activated,
          WCSession.default.isReachable,
          let key = signingKey()?.publicKey.rawRepresentation.base64EncodedString()
    else {
      return
    }
    let message: [String: Any] = ["v": 1, "id": UUID().uuidString, "type": "enroll", "publicKey": key]
    lock.withLock { enrollSent = true }
    WCSession.default.sendMessage(message, replyHandler: { _ in }, errorHandler: { [weak self] _ in
      self?.lock.withLock { self?.enrollSent = false }
    })
  }

  func signingKey() -> Curve25519.Signing.PrivateKey? {
    lock.withLock {
      if let signer { return signer }
      signer = Self.loadKey() ?? Self.createKey()
      return signer
    }
  }

  private static func keyQuery() -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: "signing-key",
    ]
  }

  private static func loadKey() -> Curve25519.Signing.PrivateKey? {
    var query = keyQuery()
    query[kSecReturnData as String] = true
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else {
      return nil
    }
    return try? Curve25519.Signing.PrivateKey(rawRepresentation: data)
  }

  private static func createKey() -> Curve25519.Signing.PrivateKey? {
    let key = Curve25519.Signing.PrivateKey()
    var query = keyQuery()
    query[kSecValueData as String] = key.rawRepresentation
    query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    return SecItemAdd(query as CFDictionary, nil) == errSecSuccess ? key : nil
  }
}
