import nacl from 'tweetnacl'
import { describe, expect, it, vi } from 'vitest'
import { encodeDeviceProofMessage } from '../../../../../shared/remote-runtime/pairing/device-key-proof'
import { openSealedOneshotResponse, sealSealedOneshotRequest } from './sealed-oneshot-envelope'
import { SealedOneshotHandler } from './sealed-oneshot-handler'
import { sealedOneshotTranscriptHashB64 } from './sealed-oneshot-signature'

const NOW = 1_800_000_000_000
const host = nacl.box.keyPair()
const watch = nacl.sign.keyPair()

function setup() {
  const dispatch = vi.fn(async () => ({ ok: true as const, result: { prompts: [] } }))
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

type OneshotBody = { ts: number; rid: string; method: string }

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

describe('SealedOneshotHandler', () => {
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
})
