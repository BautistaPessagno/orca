import nacl from 'tweetnacl'
import { describe, expect, it, vi } from 'vitest'
import { encodeDeviceProofMessage } from '../../../../../shared/remote-runtime/pairing/device-key-proof'
import { openSealedOneshotResponse, sealSealedOneshotRequest } from './sealed-oneshot-envelope'
import { SealedOneshotHandler } from './sealed-oneshot-handler'
import { sealedOneshotTranscriptHashB64 } from './sealed-oneshot-signature'

const NOW = 1_800_000_000_000
const host = nacl.box.keyPair()
const watch = nacl.sign.keyPair()

function setup(answer: (method: string) => unknown = () => ({ prompts: [] })) {
  const dispatch = vi.fn(async (method: string) => {
    try {
      return { ok: true as const, result: answer(method) }
    } catch {
      return { ok: false as const, code: 'unavailable', message: 'failed' }
    }
  })
  const handler = new SealedOneshotHandler({
    keypair: () => host,
    signer: (kid) =>
      kid === 'watch-1'
        ? {
            deviceId: 'watch-1',
            watchPublicKeyB64: Buffer.from(watch.publicKey).toString('base64')
          }
        : null,
    dispatch,
    now: () => NOW
  })
  return { handler, dispatch }
}

type OneshotBody = { ts: number; rid: string; method: string; params?: unknown }

async function call(
  handler: SealedOneshotHandler,
  body: OneshotBody,
  options: { signingKey?: Uint8Array; resealUnderNewKey?: boolean } = {}
) {
  // The Watch signs the exact body bytes, bound to the envelope key the host will see.
  const bodyText = JSON.stringify(body)
  const ephemeral = nacl.box.keyPair()
  const signedEpk = options.resealUnderNewKey ? nacl.box.keyPair().publicKey : ephemeral.publicKey
  const hash = Buffer.from(sealedOneshotTranscriptHashB64(signedEpk, bodyText), 'base64')
  const sig = Buffer.from(
    nacl.sign.detached(
      encodeDeviceProofMessage('oneshot', hash),
      options.signingKey ?? watch.secretKey
    )
  ).toString('base64')
  const { request, key } = sealSealedOneshotRequest({
    kid: 'watch-1',
    hostPublicKey: host.publicKey,
    plaintext: JSON.stringify({ body: bodyText, sig }),
    ephemeral
  })
  const outcome = await handler.handle(request)
  return JSON.parse(openSealedOneshotResponse(key, outcome.body) ?? 'null')
}

const listPending = { ts: NOW, rid: 'rid-0000000000000001', method: 'agentPrompt.listPending' }

// Sealed and signed by the Watch's DirectOneshotEnvelope.swift (CryptoKit) with fixed keys.
const SWIFT_SEALED = {
  hostSecretKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1),
  watchPublicKeyB64: 'C7w0aldmfDgBIL2cf9flHSxf3+o3zS9b9AWyxr9vLXg=',
  request: {
    v: 1,
    epk: 'ja/P7q6QRe6aeNeKmfzzLneB5EHrBzCWw0K44tzDthI=',
    kid: 'watch-1',
    nonce: 'uDqAImhSUL3Ieu65',
    ct: '0vHkeDfouma+X1HSWd/i2um6RcslWs5CFRdhQBiNcmNSoIgim7ZiST7EM2M8aSmQ14FCyIeY0bVuZjHCxlHx92KfNfH/iH2LSGq7/aXkwcRPkmcUazw0c4Y3ey3KchzvshjztquILUioYc6zJhaX/m8XqzYuexKrTgLilPQGkm8dakF1Rn1R0C8WZLeBPklU991jGTskSDae1NH2WGnC/IjPPpU4TGOdGDKW9PTRzIecotcypT73Z7siZiwLOc13/p1ZgGHO1zyPvkNT9mWS6jIJwgtJNaSpsF9umijj3OQql/cH99CQXrty6Q=='
  }
}

describe('SealedOneshotHandler', () => {
  it('accepts a request the Watch sealed and signed in Swift', async () => {
    const dispatch = vi.fn(async () => ({ ok: true as const, result: {} }))
    const handler = new SealedOneshotHandler({
      keypair: () => ({
        publicKey: nacl.scalarMult.base(SWIFT_SEALED.hostSecretKey),
        secretKey: SWIFT_SEALED.hostSecretKey
      }),
      signer: () => ({ deviceId: 'watch-1', watchPublicKeyB64: SWIFT_SEALED.watchPublicKeyB64 }),
      dispatch,
      now: () => NOW
    })

    expect((await handler.handle(SWIFT_SEALED.request)).status).toBe(200)
    expect(dispatch).toHaveBeenCalledWith('agentPrompt.listPending', {}, expect.anything())
  })

  it('runs a signed request from an enrolled Watch once, and refuses its replay', async () => {
    const { handler, dispatch } = setup()

    expect(await call(handler, listPending)).toMatchObject({ ok: true, result: { prompts: [] } })
    expect(await call(handler, listPending)).toMatchObject({
      ok: false,
      error: { code: 'replayed' }
    })
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('refuses a body signed by another key or for another envelope', async () => {
    const { handler, dispatch } = setup()

    expect(
      await call(handler, listPending, { signingKey: nacl.sign.keyPair().secretKey })
    ).toMatchObject({ ok: false, error: { code: 'unauthorized' } })
    expect(
      await call(
        handler,
        { ...listPending, rid: 'rid-0000000000000002' },
        { resealUnderNewKey: true }
      )
    ).toMatchObject({ ok: false, error: { code: 'unauthorized' } })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('refuses methods outside the Watch allowlist', async () => {
    const { handler, dispatch } = setup()

    expect(await call(handler, { ...listPending, method: 'terminal.send' })).toMatchObject({
      ok: false,
      error: { code: 'forbidden' }
    })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('lets the Watch allow once or deny, and refuses every other permission answer', async () => {
    let listing: 'ok' | 'fails' = 'ok'
    const { handler } = setup((method) => {
      if (method !== 'agentPrompt.listPending') {
        return { applied: true }
      }
      if (listing === 'fails') {
        throw new Error('listing failed')
      }
      return {
        prompts: [
          {
            promptId: 'term:pty:abc',
            kind: 'permission',
            options: [
              { optionId: 'once', role: 'approve' },
              { optionId: 'always', role: 'approve-always' },
              { optionId: 'proceed_always', role: 'other' }
            ]
          }
        ]
      }
    })
    let next = 2
    const respond = (optionId: string, promptId = 'term:pty:abc') => {
      const rid = `rid-${String(next++).padStart(16, '0')}`
      return call(handler, {
        ts: NOW,
        rid,
        method: 'agentPrompt.respond',
        params: { promptId, optionId, clientOperationId: rid }
      })
    }

    expect(await respond('always')).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    // A standing option the role heuristic did not recognise.
    expect(await respond('proceed_always')).toMatchObject({ ok: false })
    // A prompt already answered is left to the service, which replays or reports it gone.
    expect(await respond('always', 'term:pty:gone')).toMatchObject({ ok: true })
    expect(await respond('once')).toMatchObject({ ok: true, result: { applied: true } })
    listing = 'fails'
    expect(await respond('once')).toMatchObject({ ok: false })
  })
})
