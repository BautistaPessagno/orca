import { describe, expect, it, vi } from 'vitest'
import { answerRelayOneshot } from './relay-oneshot-answer'

describe('answerRelayOneshot', () => {
  it('answers a oneshot-request with the handler outcome under the same reqId', async () => {
    const reply = vi.fn()

    const owned = answerRelayOneshot(
      { type: 'oneshot-request', reqId: 'r1', body: { v: 1 } },
      async (body) => ({ status: 200, body: { echoed: body } }),
      reply
    )

    expect(owned).toBe(true)
    await vi.waitFor(() =>
      expect(reply).toHaveBeenCalledWith({
        type: 'oneshot-response',
        reqId: 'r1',
        status: 200,
        body: { echoed: { v: 1 } }
      })
    )
  })

  it('answers 503 when the runtime has no Watch service and ignores other frames', async () => {
    const reply = vi.fn()

    expect(answerRelayOneshot({ type: 'ping', t: 1 }, null, reply)).toBe(false)
    expect(
      answerRelayOneshot({ type: 'oneshot-request', reqId: 'r2', body: {} }, null, reply)
    ).toBe(true)
    await vi.waitFor(() =>
      expect(reply).toHaveBeenCalledWith(expect.objectContaining({ reqId: 'r2', status: 503 }))
    )
  })
})
