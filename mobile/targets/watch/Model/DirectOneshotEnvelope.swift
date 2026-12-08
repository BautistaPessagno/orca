import CryptoKit
import Foundation

/// One sealed request straight to the Mac, for when the phone is out of reach. Matches the host's
/// sealed-oneshot-envelope.ts: X25519 (fresh per request) → HKDF-SHA256 → AES-256-GCM, and an
/// Ed25519 signature over sha256(epk || body) in the host's `orca-device-proof/v1` framing.
enum DirectOneshotEnvelope {
  static let info = Data("orca-sealed-oneshot-v1".utf8)
  static let requestAAD = Data("orca-sealed-oneshot-v1:req".utf8)
  static let responseAAD = Data("orca-sealed-oneshot-v1:res".utf8)
  static let proofPrefix = Data("orca-device-proof/v1\u{0}oneshot\u{0}".utf8)

  struct Sealed {
    let body: Data
    let key: SymmetricKey
  }

  enum Failure: Error {
    case badHostKey
    case badReply
  }

  static func seal(
    body: Data,
    watchId: String,
    hostPublicKeyB64: String,
    signer: Curve25519.Signing.PrivateKey,
    ephemeral: Curve25519.KeyAgreement.PrivateKey = .init()
  ) throws -> Sealed {
    guard let hostKey = Data(base64Encoded: hostPublicKeyB64), hostKey.count == 32 else {
      throw Failure.badHostKey
    }
    let epk = ephemeral.publicKey.rawRepresentation
    let digest = Data(SHA256.hash(data: epk + body))
    let signature = try signer.signature(for: proofPrefix + digest)
    let signed: [String: Any] = [
      "body": String(decoding: body, as: UTF8.self),
      "sig": signature.base64EncodedString(),
    ]
    let shared = try ephemeral.sharedSecretFromKeyAgreement(
      with: Curve25519.KeyAgreement.PublicKey(rawRepresentation: hostKey))
    let key = shared.hkdfDerivedSymmetricKey(
      using: SHA256.self, salt: epk + hostKey, sharedInfo: info, outputByteCount: 32)
    let box = try AES.GCM.seal(
      try JSONSerialization.data(withJSONObject: signed), using: key, authenticating: requestAAD)
    let envelope: [String: Any] = [
      "v": 1,
      "kid": watchId,
      "epk": epk.base64EncodedString(),
      "nonce": Data(box.nonce).base64EncodedString(),
      "ct": (box.ciphertext + box.tag).base64EncodedString(),
    ]
    return Sealed(body: try JSONSerialization.data(withJSONObject: envelope), key: key)
  }

  static func open(reply: Data, key: SymmetricKey) throws -> Data {
    guard
      let json = try JSONSerialization.jsonObject(with: reply) as? [String: Any],
      json["v"] as? Int == 1,
      let nonce = (json["nonce"] as? String).flatMap({ Data(base64Encoded: $0) }),
      let ct = (json["ct"] as? String).flatMap({ Data(base64Encoded: $0) })
    else {
      throw Failure.badReply
    }
    return try AES.GCM.open(
      AES.GCM.SealedBox(combined: nonce + ct), using: key, authenticating: responseAAD)
  }
}
