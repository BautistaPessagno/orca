import CryptoKit
import Foundation

struct OneshotError: Error, LocalizedError {
  let code: String
  let message: String

  var errorDescription: String? { message }
  var isStale: Bool { code == "stale_prompt" }
  var isUnauthorized: Bool { code == "unauthorized" }
}

/// One sealed HTTPS request per call. watchOS blocks WebSockets for non-audio apps (TN3135).
///
/// The same sealed body goes to the LAN listener first and, if that has not answered shortly
/// after, to the relay too. That is safe for mutations: the host applies a request id once and
/// answers a duplicate with `replayed`, which this client skips in favour of the other path.
final class OneshotClient {
  static let shared = OneshotClient()

  private let session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.waitsForConnectivity = false
    configuration.timeoutIntervalForRequest = 12
    configuration.urlCache = nil
    return URLSession(configuration: configuration)
  }()

  /// Relay joins the race after this delay; a cellular-only Watch shouldn't wait out LAN timeouts.
  private let relayHeadStart: UInt64 = 700_000_000

  func call<Result: Decodable>(
    _ method: String,
    params: [String: Any]? = nil,
    host: HostCredential,
    as _: Result.Type = Result.self
  ) async throws -> Result {
    var plain: [String: Any] = [
      "token": host.token,
      "ts": Int(Date().timeIntervalSince1970 * 1000),
      "rid": UUID().uuidString,
      "method": method,
    ]
    if let params { plain["params"] = params }
    let sealed = try OneshotCrypto.seal(
      plaintext: try JSONSerialization.data(withJSONObject: plain),
      hostPublicKeyB64: host.hostPublicKeyB64,
      watchId: host.watchId
    )
    let plaintext = try await race(routes(for: host), body: sealed.body, key: sealed.key)
    return try decodeResult(plaintext)
  }

  private func routes(for host: HostCredential) -> [(url: URL, delay: UInt64)] {
    var routes: [(URL, UInt64)] = host.lanUrls.compactMap { origin in
      URL(string: origin + "/v1/watch/oneshot").map { ($0, 0) }
    }
    if let relay = host.relay, let url = URL(string: "\(relay.cellUrl)/v1/oneshot/\(relay.relayHostId)") {
      routes.append((url, routes.isEmpty ? 0 : relayHeadStart))
    }
    return routes
  }

  private func race(_ routes: [(url: URL, delay: UInt64)], body: Data, key: SymmetricKey) async throws
    -> Data
  {
    guard !routes.isEmpty else {
      throw OneshotError(code: "no_route", message: "Open Orca on your iPhone to connect this Watch.")
    }
    return try await withThrowingTaskGroup(of: Data?.self) { group in
      for route in routes {
        group.addTask { [self] in
          if route.delay > 0 { try await Task.sleep(nanoseconds: route.delay) }
          return try? await self.post(route.url, body: body, key: key)
        }
      }
      var lastReplay: Data?
      for try await result in group {
        guard let plaintext = result else { continue }
        if isReplayed(plaintext) {
          lastReplay = plaintext
          continue
        }
        group.cancelAll()
        return plaintext
      }
      if let lastReplay { return lastReplay }
      throw OneshotError(code: "unreachable", message: "Can't reach your Mac right now.")
    }
  }

  private func post(_ url: URL, body: Data, key: SymmetricKey) async throws -> Data {
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    let (data, response) = try await session.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else {
      throw OneshotError(code: "http", message: "Host answered \((response as? HTTPURLResponse)?.statusCode ?? 0)")
    }
    return try OneshotCrypto.open(response: data, key: key)
  }

  private func isReplayed(_ plaintext: Data) -> Bool {
    guard let json = try? JSONSerialization.jsonObject(with: plaintext) as? [String: Any],
      let error = json["error"] as? [String: Any]
    else { return false }
    return error["code"] as? String == "replayed"
  }

  private func decodeResult<Result: Decodable>(_ plaintext: Data) throws -> Result {
    let envelope = try JSONDecoder().decode(Envelope<Result>.self, from: plaintext)
    if envelope.ok, let result = envelope.result { return result }
    let failure = envelope.error
    throw OneshotError(code: failure?.code ?? "bad_response", message: failure?.message ?? "Unexpected reply")
  }
}

private struct Envelope<Value: Decodable>: Decodable {
  struct Failure: Decodable {
    let code: String
    let message: String
  }
  let ok: Bool
  let result: Value?
  let error: Failure?
}

/// For calls whose result the Watch ignores.
struct Ignored: Decodable {
  init(from decoder: Decoder) throws {}
}
