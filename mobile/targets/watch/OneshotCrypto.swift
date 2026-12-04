import CryptoKit
import Foundation

/// Sealed one-shot envelope. Must match src/main/runtime/watch/watch-oneshot-envelope.ts:
/// X25519 (fresh key per request) → HKDF-SHA256(salt = epk || hostPub) → AES-256-GCM.
enum OneshotCrypto {
  static let info = Data("orca-watch-oneshot-v1".utf8)
  static let requestAAD = Data("orca-watch-oneshot-v1:req".utf8)
  static let responseAAD = Data("orca-watch-oneshot-v1:res".utf8)

  struct Sealed {
    let body: Data
    let key: SymmetricKey
  }

  enum Failure: Error {
    case badHostKey
    case badResponse
  }

  static func seal(plaintext: Data, hostPublicKeyB64: String, watchId: String) throws -> Sealed {
    guard let hostPublicKey = Data(base64Encoded: hostPublicKeyB64), hostPublicKey.count == 32 else {
      throw Failure.badHostKey
    }
    let ephemeral = Curve25519.KeyAgreement.PrivateKey()
    let host = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: hostPublicKey)
    let shared = try ephemeral.sharedSecretFromKeyAgreement(with: host)
    let ephemeralPublic = ephemeral.publicKey.rawRepresentation
    let key = shared.hkdfDerivedSymmetricKey(
      using: SHA256.self,
      salt: ephemeralPublic + hostPublicKey,
      sharedInfo: info,
      outputByteCount: 32
    )
    let box = try AES.GCM.seal(plaintext, using: key, authenticating: requestAAD)
    let envelope: [String: Any] = [
      "v": 1,
      "wid": watchId,
      "epk": ephemeralPublic.base64EncodedString(),
      "nonce": Data(box.nonce).base64EncodedString(),
      "ct": (box.ciphertext + box.tag).base64EncodedString(),
    ]
    return Sealed(body: try JSONSerialization.data(withJSONObject: envelope), key: key)
  }

  static func open(response: Data, key: SymmetricKey) throws -> Data {
    guard
      let json = try JSONSerialization.jsonObject(with: response) as? [String: Any],
      json["v"] as? Int == 1,
      let nonceB64 = json["nonce"] as? String, let nonce = Data(base64Encoded: nonceB64),
      let ctB64 = json["ct"] as? String, let ct = Data(base64Encoded: ctB64)
    else {
      throw Failure.badResponse
    }
    let box = try AES.GCM.SealedBox(combined: nonce + ct)
    return try AES.GCM.open(box, using: key, authenticating: responseAAD)
  }
}
