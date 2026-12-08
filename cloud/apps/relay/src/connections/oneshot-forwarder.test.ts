import { afterEach, describe, expect, it, vi } from 'vitest'
import { RelayOneshotForwarder } from './oneshot-forwarder.js'
import { handleOneshotHttp } from './oneshot-http-route.js'

const HOST = 'AbCdEfGhIjKlMnOp'

afterEach(() => {
  vi.useRealTimers()
})

describe('RelayOneshotForwarder', () => {
  it('forwards the sealed body over control and returns the host reply', async () => {
    const forwarder = new RelayOneshotForwarder()
    const sent: Record<string, unknown>[] = []

    const pending = forwarder.forward(HOST, (message) => sent.push(JSON.parse(message)), { v: 1 })
    expect(sent).toEqual([{ type: 'oneshot-request', reqId: expect.any(String), body: { v: 1 } }])
    forwarder.resolve(HOST, {
      type: 'oneshot-response',
      reqId: sent[0]!.reqId,
      status: 200,
      body: { v: 1, ct: 'sealed' }
    })

    await expect(pending).resolves.toEqual({ status: 200, body: { v: 1, ct: 'sealed' } })
  })

  it('ignores a reply from a different host for the same request id', async () => {
    vi.useFakeTimers()
    const forwarder = new RelayOneshotForwarder(Date.now, 1_000)
    const sent: Record<string, unknown>[] = []
    const pending = forwarder.forward(HOST, (message) => sent.push(JSON.parse(message)), {})

    const accepted = forwarder.resolve('ZZZZZZZZZZZZZZZZ', {
      type: 'oneshot-response',
      reqId: sent[0]!.reqId,
      status: 200,
      body: {}
    })
    vi.advanceTimersByTime(1_000)

    expect(accepted).toBe(false)
    await expect(pending).resolves.toMatchObject({ status: 504 })
  })

  it('times out with 504 when the host never answers (older hosts drop the message)', async () => {
    vi.useFakeTimers()
    const forwarder = new RelayOneshotForwarder(Date.now, 10_000)
    const pending = forwarder.forward(HOST, () => {}, {})

    vi.advanceTimersByTime(10_000)

    await expect(pending).resolves.toEqual({ status: 504, body: { error: 'host_timeout' } })
  })

  it('rate limits per host', async () => {
    const forwarder = new RelayOneshotForwarder(() => 0, 5)
    const results = await Promise.all(
      Array.from({ length: 61 }, () => forwarder.forward(HOST, () => {}, {}))
    )

    expect(results.filter((result) => result.status === 429).length).toBeGreaterThan(0)
  })

  it('fails pending requests when the host control closes', async () => {
    const forwarder = new RelayOneshotForwarder()
    const pending = forwarder.forward(HOST, () => {}, {})

    forwarder.failHost(HOST)

    await expect(pending).resolves.toMatchObject({ status: 502 })
  })
})

describe('handleOneshotHttp', () => {
  const forward = vi.fn(async () => ({ status: 200, body: { ok: 1 } }))

  it('routes POST /v1/oneshot/:relayHostId and passes the JSON body through', async () => {
    const response = await handleOneshotHttp(
      new Request(`https://cell.test/v1/oneshot/${HOST}`, { method: 'POST', body: '{"v":1}' }),
      forward
    )

    expect(response?.status).toBe(200)
    expect(forward).toHaveBeenCalledWith(HOST, { v: 1 })
  })

  it('leaves other paths alone and refuses bad bodies', async () => {
    expect(await handleOneshotHttp(new Request('https://cell.test/healthz'), forward)).toBeNull()
    const big = await handleOneshotHttp(
      new Request(`https://cell.test/v1/oneshot/${HOST}`, {
        method: 'POST',
        body: 'x'.repeat(17 * 1024)
      }),
      forward
    )
    expect(big?.status).toBe(413)
    const get = await handleOneshotHttp(new Request(`https://cell.test/v1/oneshot/${HOST}`), forward)
    expect(get?.status).toBe(405)
  })
})
