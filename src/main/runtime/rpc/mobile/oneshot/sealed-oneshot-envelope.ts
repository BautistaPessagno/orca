// Seals and opens one-shot bodies (see sealed-oneshot-contract). GCM, not ChaCha: Electron's
// BoringSSL has no chacha20-poly1305 in createCipheriv, and CryptoKit has AES.GCM natively.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import nacl from 'tweetnacl'
import {
  isSealedOneshotObject,
  SEALED_ONESHOT_HKDF_INFO,
  SEALED_ONESHOT_REQUEST_AAD,
  SEALED_ONESHOT_RESPONSE_AAD,
  type SealedOneshotRequest,
  type SealedOneshotResponse
} from '../../../../../shared/remote-runtime/oneshot/sealed-oneshot-contract'

const GCM_NONCE_BYTES = 12
const GCM_TAG_BYTES = 16
const MAX_ENCODED_BYTES = 64 * 1024

export type SealedOneshotHostKeypair = { publicKey: Uint8Array; secretKey: Uint8Array }

export type OpenedSealedOneshot = {
  kid: string
  /** The sender's ephemeral key; a signature over the body binds to it. */
  epk: Buffer
  /** Seals the reply; only this request's sender can open it. */
  key: Buffer
  plaintext: string
}

function decodeBase64(value: unknown, expectedBytes?: number): Buffer | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ENCODED_BYTES) {
    return null
  }
  const decoded = Buffer.from(value, 'base64')
  // Why: Buffer.from silently skips junk; a non-canonical encoding is a malformed envelope.
  if (decoded.toString('base64') !== value) {
    return null
  }
  return expectedBytes === undefined || decoded.length === expectedBytes ? decoded : null
}

export function deriveSealedOneshotKey(
  sharedSecret: Uint8Array,
  ephemeralPublicKey: Uint8Array,
  hostPublicKey: Uint8Array
): Buffer {
  const salt = Buffer.concat([Buffer.from(ephemeralPublicKey), Buffer.from(hostPublicKey)])
  return Buffer.from(hkdfSync('sha256', sharedSecret, salt, SEALED_ONESHOT_HKDF_INFO, 32))
}

function seal(key: Buffer, plaintext: string, aad: string): { nonce: string; ct: string } {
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

function open(key: Buffer, nonceB64: unknown, ctB64: unknown, aad: string): string | null {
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

function sharedSecret(secretKey: Uint8Array, publicKey: Uint8Array): Uint8Array | null {
  const shared = nacl.scalarMult(new Uint8Array(secretKey), new Uint8Array(publicKey))
  // Why: a low-order peer key yields an all-zero secret, which an attacker could predict.
  return shared.every((byte) => byte === 0) ? null : shared
}

/** Null for anything that does not decrypt; the caller answers without a sealed body. */
export function openSealedOneshotRequest(
  body: unknown,
  host: SealedOneshotHostKeypair
): OpenedSealedOneshot | null {
  if (!isSealedOneshotObject(body)) {
    return null
  }
  const request = body
  if (
    request.v !== 1 ||
    typeof request.kid !== 'string' ||
    request.kid.length === 0 ||
    request.kid.length > 128
  ) {
    return null
  }
  const ephemeral = decodeBase64(request.epk, 32)
  const shared = ephemeral ? sharedSecret(host.secretKey, ephemeral) : null
  if (!ephemeral || !shared) {
    return null
  }
  const key = deriveSealedOneshotKey(shared, ephemeral, host.publicKey)
  const plaintext = open(key, request.nonce, request.ct, SEALED_ONESHOT_REQUEST_AAD)
  return plaintext === null ? null : { kid: request.kid, epk: ephemeral, key, plaintext }
}

export function sealSealedOneshotResponse(key: Buffer, plaintext: string): SealedOneshotResponse {
  return { v: 1, ...seal(key, plaintext, SEALED_ONESHOT_RESPONSE_AAD) }
}

/** The client half, as the Watch does it in Swift; used by tests and Node clients. */
export function sealSealedOneshotRequest(input: {
  kid: string
  hostPublicKey: Uint8Array
  plaintext: string
  /** A signed body must name this key, so a signing client chooses it first. */
  ephemeral?: nacl.BoxKeyPair
}): { request: SealedOneshotRequest; key: Buffer } {
  const ephemeral = input.ephemeral ?? nacl.box.keyPair()
  const shared = nacl.scalarMult(ephemeral.secretKey, new Uint8Array(input.hostPublicKey))
  const key = deriveSealedOneshotKey(shared, ephemeral.publicKey, input.hostPublicKey)
  return {
    request: {
      v: 1,
      kid: input.kid,
      epk: Buffer.from(ephemeral.publicKey).toString('base64'),
      ...seal(key, input.plaintext, SEALED_ONESHOT_REQUEST_AAD)
    },
    key
  }
}

export function openSealedOneshotResponse(key: Buffer, body: unknown): string | null {
  if (!isSealedOneshotObject(body)) {
    return null
  }
  const response = body
  return response.v === 1
    ? open(key, response.nonce, response.ct, SEALED_ONESHOT_RESPONSE_AAD)
    : null
}
