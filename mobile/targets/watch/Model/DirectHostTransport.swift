import CryptoKit
import Foundation

/// The phone-free path: sealed one-shot requests to each enrolled Mac, LAN first, then the relay.
/// Racing both with the same sealed body is safe: the Mac runs a request id once and answers the
/// other copy `replayed`, which this skips.
final class DirectHostTransport: @unchecked Sendable {
  typealias Post = @Sendable (URL, Data) async throws -> (Data, Int)

  private let routes: @Sendable () -> [DirectHostRoute]
  private let signer: @Sendable () -> Curve25519.Signing.PrivateKey?
  private let post: Post
  private let now: @Sendable () -> Date

  init(
    routes: @escaping @Sendable () -> [DirectHostRoute],
    signer: @escaping @Sendable () -> Curve25519.Signing.PrivateKey?,
    post: @escaping Post = DirectHostTransport.urlSessionPost,
    now: @escaping @Sendable () -> Date = Date.init
  ) {
    self.routes = routes
    self.signer = signer
    self.post = post
    self.now = now
  }

  var available: Bool { !routes().isEmpty && signer() != nil }

  static let urlSessionPost: Post = { url, body in
    var request = URLRequest(url: url, timeoutInterval: 10)
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    let (data, response) = try await URLSession.shared.data(for: request)
    return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
  }

  /// One RPC on one Mac. Throws when no route answered with a sealed reply.
  func call(_ method: String, params: [String: Any], route: DirectHostRoute) async throws -> Any {
    guard let signer = signer() else { throw DirectOneshotEnvelope.Failure.badHostKey }
    let body = try JSONSerialization.data(withJSONObject: [
      "ts": Int(now().timeIntervalSince1970 * 1000),
      "rid": UUID().uuidString,
      "method": method,
      "params": params,
    ])
    let sealed = try DirectOneshotEnvelope.seal(
      body: body, watchId: route.watchId, hostPublicKeyB64: route.hostPublicKeyB64, signer: signer)
    let reply = try await race(route.urls(), sealed: sealed)
    guard let json = try JSONSerialization.jsonObject(with: reply) as? [String: Any] else {
      throw DirectOneshotEnvelope.Failure.badReply
    }
    if json["ok"] as? Bool == true, let result = json["result"] {
      return result
    }
    let code = (json["error"] as? [String: Any])?["code"] as? String ?? "unknown"
    throw DirectCallError(code: code)
  }

  private func race(_ urls: [(url: URL, delay: Double)], sealed: DirectOneshotEnvelope.Sealed) async throws -> Data {
    let post = self.post
    return try await withThrowingTaskGroup(of: Data?.self) { group in
      for entry in urls {
        group.addTask {
          if entry.delay > 0 { try await Task.sleep(nanoseconds: UInt64(entry.delay * 1_000_000_000)) }
          guard let (data, status) = try? await post(entry.url, sealed.body), status == 200 else { return nil }
          return try? DirectOneshotEnvelope.open(reply: data, key: sealed.key)
        }
      }
      var replayed: Data?
      for try await result in group {
        guard let result else { continue }
        if (try? JSONSerialization.jsonObject(with: result) as? [String: Any])
          .flatMap({ ($0["error"] as? [String: Any])?["code"] as? String }) == "replayed" {
          replayed = result
          continue
        }
        group.cancelAll()
        return result
      }
      if let replayed { return replayed }
      throw DirectCallError(code: "unreachable")
    }
  }
}

struct DirectCallError: Error, Equatable {
  let code: String
}
