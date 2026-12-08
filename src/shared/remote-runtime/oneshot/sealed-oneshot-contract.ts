// Wire shape for one sealed request/response, for paired clients that cannot hold a WebSocket
// (watchOS blocks them for non-audio apps, TN3135; Siri App Intents get one short HTTP call).
// X25519 + HKDF-SHA256 + AES-256-GCM: every primitive is native in Apple's CryptoKit.

export const SEALED_ONESHOT_VERSION = 1
export const SEALED_ONESHOT_HKDF_INFO = 'orca-sealed-oneshot-v1'
export const SEALED_ONESHOT_REQUEST_AAD = 'orca-sealed-oneshot-v1:req'
export const SEALED_ONESHOT_RESPONSE_AAD = 'orca-sealed-oneshot-v1:res'
export const SEALED_ONESHOT_MAX_BODY_BYTES = 16 * 1024
// Why: wide enough for a Watch clock that drifted while asleep, narrow enough to bound the replay cache.
export const SEALED_ONESHOT_CLOCK_SKEW_MS = 90_000

/** `epk` is a fresh X25519 public key per request; `kid` names the sending credential. */
export type SealedOneshotRequest = {
  v: 1
  kid: string
  epk: string
  nonce: string
  ct: string
}

export type SealedOneshotResponse = {
  v: 1
  nonce: string
  ct: string
}

export const SEALED_ONESHOT_PATH = '/v1/oneshot'

/** The opened envelope: `body` is the exact JSON the sender signed, so nothing is re-serialized. */
export type SealedOneshotSignedRequest = {
  body: string
  /** Ed25519 over sha256(epk || utf8(body)), purpose `oneshot` (device-key-proof). */
  sig: string
}

/** What `body` carries. `rid` is unique per request. */
export type SealedOneshotPlainRequest = {
  ts: number
  rid: string
  method: string
  params?: unknown
}

/** Narrows a parsed JSON body before reading its fields. */
export function isSealedOneshotObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
