import nacl from 'tweetnacl'
import { describe, expect, it, vi } from 'vitest'
import type { WatchOneshotPlainResponse } from '../../../shared/watch-oneshot-protocol'
import type { WatchDeviceEntry } from './watch-device-registry'
import { openWatchOneshotResponse, sealWatchOneshotRequest } from './watch-oneshot-envelope'
import {
  WatchOneshotError,
  WatchOneshotHandler,
  type WatchOneshotDispatch
} from './watch-oneshot-handler'

const NOW = 1_800_000_000_000
const WATCH: WatchDeviceEntry = {
  watchId: 'watch-1',
  parentDeviceId: 'phone-1',
  name: 'Apple Watch',
  tokenHash: '0'.repeat(64),
  enrolledAt: NOW,
  lastSeenAt: 0
}

function harness(dispatch: WatchOneshotDispatch = async () => ({ fine: true })) {
  const host = nacl.box.keyPair()
  const handler = new WatchOneshotHandler({
    keypair: () => host,
    authenticate: (watchId, token) =>
      watchId === 'watch-1' && token === 'good-token' ? WATCH : null,
    dispatch,
    now: () => NOW
  })
  const call = async (plain: Record<string, unknown>, watchId = 'watch-1') => {
    const { request, key } = sealWatchOneshotRequest({
      watchId,
      hostPublicKey: host.publicKey,
      plaintext: JSON.stringify(plain)
    })
    const outcome = await handler.handle(request)
    if (outcome.status !== 200) {
      return { outcome, response: null }
    }
    const opened = openWatchOneshotResponse(key, outcome.body)
    return { outcome, response: JSON.parse(opened!) as WatchOneshotPlainResponse }
  }
  return { host, handler, call }
}

const request = (overrides: Record<string, unknown> = {}) => ({
  token: 'good-token',
  ts: NOW,
  rid: 'rid-00000001',
  method: 'watch.snapshot',
  ...overrides
})

describe('WatchOneshotHandler', () => {
  it('opens a sealed request, dispatches it, and seals the result for the same Watch key', async () => {
    const dispatch = vi.fn(async () => ({ agents: [] }))
    const { call } = harness(dispatch)

    const { response } = await call(request())

    expect(response).toEqual({ rid: 'rid-00000001', ok: true, result: { agents: [] } })
    expect(dispatch).toHaveBeenCalledWith('watch.snapshot', undefined, WATCH)
  })

  it('refuses a replayed request id so a captured Allow cannot apply twice', async () => {
    const dispatch = vi.fn(async () => 'ok')
    const { call } = harness(dispatch)

    await call(request({ method: 'watch.respond', params: {} }))
    const { response } = await call(request({ method: 'watch.respond', params: {} }))

    expect(response).toMatchObject({ ok: false, error: { code: 'replayed' } })
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('refuses requests outside the clock window and unknown methods', async () => {
    const { call } = harness()

    expect((await call(request({ ts: NOW - 120_000 }))).response).toMatchObject({
      error: { code: 'clock_skew' }
    })
    expect(
      (await call(request({ rid: 'rid-00000002', method: 'terminal.send' }))).response
    ).toMatchObject({
      error: { code: 'unknown_method' }
    })
  })

  it('answers a wrong token with a sealed unauthorized error and never dispatches', async () => {
    const dispatch = vi.fn()
    const { call } = harness(dispatch)

    const { response } = await call(request({ token: 'stolen' }))

    expect(response).toMatchObject({ ok: false, error: { code: 'unauthorized' } })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('returns 400 without a sealed body for a request sealed to another host key', async () => {
    const { handler } = harness()
    const other = nacl.box.keyPair()
    const { request: sealed } = sealWatchOneshotRequest({
      watchId: 'watch-1',
      hostPublicKey: other.publicKey,
      plaintext: JSON.stringify(request())
    })

    expect(await handler.handle(sealed)).toEqual({ status: 400, body: { error: 'bad_envelope' } })
  })

  it('maps a typed API refusal to its code', async () => {
    const { call } = harness(async () => {
      throw new WatchOneshotError('stale_prompt', 'already answered')
    })

    expect((await call(request())).response).toMatchObject({
      ok: false,
      error: { code: 'stale_prompt', message: 'already answered' }
    })
  })
})
