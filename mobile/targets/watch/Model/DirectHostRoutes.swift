import Foundation

/// How to reach one Mac without the phone. The phone publishes these beside the snapshot.
struct DirectHostRoute: Codable, Equatable, Sendable {
  struct Relay: Codable, Equatable, Sendable {
    var cellUrl: String
    var relayHostId: String
  }

  var hostId: String
  var watchId: String
  var hostPublicKeyB64: String
  var lanOrigins: [String]
  var relay: Relay?

  /// LAN first; the relay joins after a head start so a cellular Watch doesn't wait out a LAN timeout.
  func urls() -> [(url: URL, delay: Double)] {
    var urls: [(URL, Double)] = lanOrigins.compactMap { origin in
      URL(string: origin + "/v1/oneshot").map { ($0, 0) }
    }
    if let relay, let url = URL(string: "\(relay.cellUrl)/v1/oneshot/\(relay.relayHostId)") {
      urls.append((url, urls.isEmpty ? 0 : 0.7))
    }
    return urls
  }

  static func decode(context: [String: Any]) -> [DirectHostRoute]? {
    guard let raw = context["direct"], JSONSerialization.isValidJSONObject(raw),
          let data = try? JSONSerialization.data(withJSONObject: raw)
    else {
      return nil
    }
    return try? JSONDecoder().decode([DirectHostRoute].self, from: data)
  }
}
