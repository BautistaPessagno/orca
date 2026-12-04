import Foundation
import Security

/// Host credentials in the Watch keychain: device-only, readable after first unlock so a
/// notification action can answer while the wrist is locked (same trade-off as stablyai/orca#42634).
enum CredentialStore {
  private static let service = "com.stably.orca.watch.credentials"
  private static let account = "hosts.v1"

  static func load() -> [HostCredential] {
    #if DEBUG
      if let injected = DevCredentials.fromLaunchEnvironment() { return injected }
    #endif
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data
    else { return [] }
    return (try? JSONDecoder().decode([HostCredential].self, from: data)) ?? []
  }

  static func save(_ hosts: [HostCredential]) {
    guard let data = try? JSONEncoder().encode(hosts) else { return }
    let match: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
    let attributes: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    if SecItemUpdate(match as CFDictionary, attributes as CFDictionary) == errSecItemNotFound {
      SecItemAdd(match.merging(attributes) { $1 } as CFDictionary, nil)
    }
  }

  /// Phone contexts carry the hosts enrolled in that phone session; keep the others we already have.
  static func merge(_ incoming: [HostCredential], into existing: [HostCredential]) -> [HostCredential] {
    let incomingIds = Set(incoming.map(\.hostId))
    return existing.filter { !incomingIds.contains($0.hostId) } + incoming
  }
}

#if DEBUG
  /// Simulator-only: `SIMCTL_CHILD_ORCA_WATCH_DEV_CREDENTIALS='<json>' xcrun simctl launch …`
  /// stands in for a paired phone. See config/scripts/watch-dev-credentials.ts.
  enum DevCredentials {
    static func fromLaunchEnvironment() -> [HostCredential]? {
      guard let raw = ProcessInfo.processInfo.environment["ORCA_WATCH_DEV_CREDENTIALS"],
        let data = raw.data(using: .utf8)
      else { return nil }
      return (try? JSONDecoder().decode(CredentialContext.self, from: data))?.hosts
    }

    static var demoScreen: String? { ProcessInfo.processInfo.environment["ORCA_WATCH_DEV_SCREEN"] }
  }
#endif
