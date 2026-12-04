import nacl from 'tweetnacl'
import { afterEach, describe, expect, it } from 'vitest'
import { WATCH_ONESHOT_LAN_PATH } from '../../../shared/watch-oneshot-protocol'
import { WebSocketTransport } from '../rpc/ws-transport'
import { openWatchOneshotResponse, sealWatchOneshotRequest } from './watch-oneshot-envelope'
import { WatchOneshotHandler } from './watch-oneshot-handler'
import { createWatchOneshotHttpRoute } from './watch-oneshot-http-route'

const transports: WebSocketTransport[] = []
afterEach(async () => {
  await Promise.all(transports.splice(0).map((transport) => transport.stop()))
})

async function startHost() {
  const host = nacl.box.keyPair()
  const handler = new WatchOneshotHandler({
    keypair: () => host,
    authenticate: (watchId) =>
      watchId === 'w1'
        ? { watchId, parentDeviceId: 'p', name: 'W', tokenHash: '', enrolledAt: 0, lastSeenAt: 0 }
        : null,
    dispatch: async (method) => ({ method })
  })
  const transport = new WebSocketTransport({
    host: '127.0.0.1',
    port: 0,
    httpRoute: createWatchOneshotHttpRoute(handler)
  })
  transports.push(transport)
  await transport.start()
  return { host, base: `http://127.0.0.1:${transport.resolvedPort}` }
}

describe('Watch one-shot LAN route', () => {
  it('round-trips a sealed request over plain HTTP on the mobile listener', async () => {
    const { host, base } = await startHost()
    const { request, key } = sealWatchOneshotRequest({
      watchId: 'w1',
      hostPublicKey: host.publicKey,
      plaintext: JSON.stringify({
        token: 't',
        ts: Date.now(),
        rid: 'rid-12345678',
        method: 'watch.snapshot'
      })
    })

    const response = await fetch(`${base}${WATCH_ONESHOT_LAN_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request)
    })

    expect(response.status).toBe(200)
    const plain = JSON.parse(openWatchOneshotResponse(key, await response.json())!)
    expect(plain).toEqual({ rid: 'rid-12345678', ok: true, result: { method: 'watch.snapshot' } })
  })

  it('rejects oversized bodies and other methods, and 404s unrelated paths', async () => {
    const { base } = await startHost()

    const big = await fetch(`${base}${WATCH_ONESHOT_LAN_PATH}`, {
      method: 'POST',
      body: 'x'.repeat(64 * 1024)
    }).catch(() => null)
    expect(big === null || big.status === 413).toBe(true)
    expect((await fetch(`${base}${WATCH_ONESHOT_LAN_PATH}`)).status).toBe(405)
    expect((await fetch(`${base}/nope`)).status).toBe(404)
  })
})
