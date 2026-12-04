// Seals and opens Watch one-shot bodies. X25519 + HKDF-SHA256 + AES-256-GCM because the Watch
// has all three in CryptoKit (no XSalsa20 there), and Electron's BoringSSL has GCM in createCipheriv.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import nacl from 'tweetnacl'
import {
  WATCH_ONESHOT_HKDF_INFO,
  WATCH_ONESHOT_REQUEST_AAD,
  WATCH_ONESHOT_RESPONSE_AAD,
  type WatchOneshotSealedRequest,
  type WatchOneshotSealedResponse
} from '../../../shared/watch-oneshot-protocol'

const GCM_NONCE_BYTES = 12
const GCM_TAG_BYTES = 16

export type WatchHostKeypair = { publicKey: Uint8Array; secretKey: Uint8Array }

function decodeBase64(value: unknown, expectedBytes?: number): Buffer | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64 * 1024) {
    return null
  }
  const decoded = Buffer.from(value, 'base64')
  if (decoded.toString('base64') !== value) {
    return null
  }
  return expectedBytes === undefined || decoded.length === expectedBytes ? decoded : null
}

export function deriveWatchOneshotKey(
  sharedSecret: Uint8Array,
  ephemeralPublicKey: Uint8Array,
  hostPublicKey: Uint8Array
): Buffer {
  const salt = Buffer.concat([Buffer.from(ephemeralPublicKey), Buffer.from(hostPublicKey)])
  return Buffer.from(hkdfSync('sha256', sharedSecret, salt, WATCH_ONESHOT_HKDF_INFO, 32))
}

function aesGcmSeal(key: Buffer, plaintext: string, aad: string): { nonce: string; ct: string } {
  const nonce = randomBytes(GCM_NONCE_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(aad, 'utf8'))
  const body = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
    cipher.getAuthTag()
  ])
  return { nonce: nonce.toString('base64'), ct: body.toString('base64') }
}

function aesGcmOpen(key: Buffer, nonceB64: unknown, ctB64: unknown, aad: string): string | null {
  const nonce = decodeBase64(nonceB64, GCM_NONCE_BYTES)
  const body = decodeBase64(ctB64)
  if (!nonce || !body || body.length < GCM_TAG_BYTES) {
    return null
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce)
    decipher.setAAD(Buffer.from(aad, 'utf8'))
    decipher.setAuthTag(body.subarray(body.length - GCM_TAG_BYTES))
    const plain = Buffer.concat([
      decipher.update(body.subarray(0, body.length - GCM_TAG_BYTES)),
      decipher.final()
    ])
    return plain.toString('utf8')
  } catch {
    return null
  }
}

export type OpenedWatchRequest = { watchId: string; key: Buffer; plaintext: string }

/** Returns null for anything that does not decrypt; callers answer that without a sealed body. */
export function openWatchOneshotRequest(
  body: unknown,
  host: WatchHostKeypair
): OpenedWatchRequest | null {
  if (!body || typeof body !== 'object') {
    return null
  }
  const request = body as Partial<WatchOneshotSealedRequest>
  if (request.v !== 1 || typeof request.wid !== 'string' || request.wid.length > 128) {
    return null
  }
  const ephemeral = decodeBase64(request.epk, 32)
  if (!ephemeral) {
    return null
  }
  const shared = nacl.scalarMult(new Uint8Array(host.secretKey), new Uint8Array(ephemeral))
  // Why: a low-order peer key yields an all-zero secret; refuse it rather than derive a public key.
  if (shared.every((byte) => byte === 0)) {
    return null
  }
  const key = deriveWatchOneshotKey(shared, ephemeral, host.publicKey)
  const plaintext = aesGcmOpen(key, request.nonce, request.ct, WATCH_ONESHOT_REQUEST_AAD)
  return plaintext === null ? null : { watchId: request.wid, key, plaintext }
}

export function sealWatchOneshotResponse(
  key: Buffer,
  plaintext: string
): WatchOneshotSealedResponse {
  return { v: 1, ...aesGcmSeal(key, plaintext, WATCH_ONESHOT_RESPONSE_AAD) }
}

/** Client half, used by tests and the CLI-side fixture; mirrors the Watch's Swift code. */
export function sealWatchOneshotRequest(input: {
  watchId: string
  hostPublicKey: Uint8Array
  plaintext: string
}): { request: WatchOneshotSealedRequest; key: Buffer } {
  const ephemeral = nacl.box.keyPair()
  const shared = nacl.scalarMult(ephemeral.secretKey, new Uint8Array(input.hostPublicKey))
  const key = deriveWatchOneshotKey(shared, ephemeral.publicKey, input.hostPublicKey)
  const sealed = aesGcmSeal(key, input.plaintext, WATCH_ONESHOT_REQUEST_AAD)
  return {
    request: {
      v: 1,
      wid: input.watchId,
      epk: Buffer.from(ephemeral.publicKey).toString('base64'),
      ...sealed
    },
    key
  }
}

export function openWatchOneshotResponse(key: Buffer, body: unknown): string | null {
  if (!body || typeof body !== 'object') {
    return null
  }
  const response = body as Partial<WatchOneshotSealedResponse>
  return response.v === 1
    ? aesGcmOpen(key, response.nonce, response.ct, WATCH_ONESHOT_RESPONSE_AAD)
    : null
}
