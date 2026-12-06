import nacl from 'tweetnacl'
import { describe, expect, it } from 'vitest'
import {
  openSealedOneshotRequest,
  openSealedOneshotResponse,
  sealSealedOneshotRequest,
  sealSealedOneshotResponse
} from './sealed-oneshot-envelope'

// Produced by Apple CryptoKit (Curve25519.KeyAgreement + hkdfDerivedSymmetricKey + AES.GCM) with
// fixed keys and nonce, so a Watch client and this host agree byte for byte.
const CRYPTOKIT_VECTOR = {
  hostSecretKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=',
  hostPublicKey: 'B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=',
  epk: 'ja/P7q6QRe6aeNeKmfzzLneB5EHrBzCWw0K44tzDthI=',
  nonce: Buffer.alloc(12, 7).toString('base64'),
  ct: 'QoezvD+5SrQO8JlVgYStXCEn7r1Slke6gLMt1qjSQnMpvA9RJltq',
  plaintext: '{"method":"status.get"}'
}

function hostKeys() {
  return nacl.box.keyPair()
}

describe('sealed one-shot envelope', () => {
  it('opens a request sealed by CryptoKit', () => {
    const host = {
      publicKey: Buffer.from(CRYPTOKIT_VECTOR.hostPublicKey, 'base64'),
      secretKey: Buffer.from(CRYPTOKIT_VECTOR.hostSecretKey, 'base64')
    }

    const opened = openSealedOneshotRequest(
      {
        v: 1,
        kid: 'watch-1',
        epk: CRYPTOKIT_VECTOR.epk,
        nonce: CRYPTOKIT_VECTOR.nonce,
        ct: CRYPTOKIT_VECTOR.ct
      },
      host
    )

    expect(opened?.plaintext).toBe(CRYPTOKIT_VECTOR.plaintext)
    expect(opened?.kid).toBe('watch-1')
  })

  it('round-trips a request and seals the reply so only that sender can open it', () => {
    const host = hostKeys()
    const { request, key } = sealSealedOneshotRequest({
      kid: 'watch-1',
      hostPublicKey: host.publicKey,
      plaintext: 'hello'
    })

    const opened = openSealedOneshotRequest(request, host)
    const reply = sealSealedOneshotResponse(opened!.key, 'world')

    expect(opened?.plaintext).toBe('hello')
    expect(openSealedOneshotResponse(key, reply)).toBe('world')
    const other = sealSealedOneshotRequest({
      kid: 'x',
      hostPublicKey: host.publicKey,
      plaintext: ''
    })
    expect(openSealedOneshotResponse(other.key, reply)).toBeNull()
  })

  it('refuses a request sealed to another host key', () => {
    const { request } = sealSealedOneshotRequest({
      kid: 'watch-1',
      hostPublicKey: hostKeys().publicKey,
      plaintext: 'hello'
    })

    expect(openSealedOneshotRequest(request, hostKeys())).toBeNull()
  })

  it('refuses a tampered ciphertext, a reply used as a request, and a low-order key', () => {
    const host = hostKeys()
    const { request } = sealSealedOneshotRequest({
      kid: 'w',
      hostPublicKey: host.publicKey,
      plaintext: 'hi'
    })
    const flipped = Buffer.from(request.ct, 'base64')
    flipped[0] ^= 1
    const opened = openSealedOneshotRequest(request, host)!
    const reply = sealSealedOneshotResponse(opened.key, 'hi')

    expect(
      openSealedOneshotRequest({ ...request, ct: flipped.toString('base64') }, host)
    ).toBeNull()
    expect(openSealedOneshotRequest({ ...reply, kid: 'w', epk: request.epk }, host)).toBeNull()
    expect(
      openSealedOneshotRequest({ ...request, epk: Buffer.alloc(32).toString('base64') }, host)
    ).toBeNull()
  })

  it('refuses malformed envelopes without throwing', () => {
    const host = hostKeys()

    for (const body of [
      null,
      'x',
      {},
      { v: 2 },
      { v: 1, kid: '', epk: 'a', nonce: 'b', ct: 'c' },
      { v: 1, kid: 'k', epk: 'not base64!', nonce: '', ct: '' }
    ]) {
      expect(openSealedOneshotRequest(body, host)).toBeNull()
    }
  })
})
