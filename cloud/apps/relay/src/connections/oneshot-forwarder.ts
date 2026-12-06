import { randomUUID } from 'node:crypto'
import {
  ONESHOT_LIMITS,
  OneshotResponseSchema,
  type OneshotResponse
} from '@orca-cloud/relay-contract'

export type OneshotOutcome = { status: number; body: unknown }

type Pending = {
  relayHostId: string
  resolve: (outcome: OneshotOutcome) => void
  timer: ReturnType<typeof setTimeout>
}

/**
 * Request/response over a host's existing control socket for clients that cannot hold a
 * WebSocket (Apple Watch). The body is sealed end to end; the relay only routes and bounds it.
 */
export class RelayOneshotForwarder {
  private readonly pending = new Map<string, Pending>()
  private readonly windows = new Map<string, { startedAt: number; count: number }>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly deadlineMs: number = ONESHOT_LIMITS.responseDeadlineMs
  ) {}

  forward(
    relayHostId: string,
    send: (message: string) => void,
    body: unknown
  ): Promise<OneshotOutcome> {
    if (!this.admit(relayHostId)) {
      return Promise.resolve({ status: 429, body: { error: 'rate_limited' } })
    }
    const reqId = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId)
        // Why: also what an older host produces — it drops the unknown control message.
        resolve({ status: 504, body: { error: 'host_timeout' } })
      }, this.deadlineMs)
      this.pending.set(reqId, { relayHostId, resolve, timer })
      try {
        send(JSON.stringify({ type: 'oneshot-request', reqId, body }))
      } catch {
        clearTimeout(timer)
        this.pending.delete(reqId)
        resolve({ status: 502, body: { error: 'host_unreachable' } })
      }
    })
  }

  /** Settles a waiter from a host frame; a reply for another host's request is ignored. */
  resolve(relayHostId: string, message: Record<string, unknown>): boolean {
    const { type: _type, ...rest } = message
    const parsed = OneshotResponseSchema.safeParse(rest)
    if (!parsed.success) {
      return false
    }
    const response: OneshotResponse = parsed.data
    const waiter = this.pending.get(response.reqId)
    if (!waiter || waiter.relayHostId !== relayHostId) {
      return false
    }
    clearTimeout(waiter.timer)
    this.pending.delete(response.reqId)
    waiter.resolve({ status: response.status, body: response.body })
    return true
  }

  failHost(relayHostId: string): void {
    for (const [reqId, waiter] of this.pending) {
      if (waiter.relayHostId === relayHostId) {
        clearTimeout(waiter.timer)
        this.pending.delete(reqId)
        waiter.resolve({ status: 502, body: { error: 'host_unreachable' } })
      }
    }
  }

  private admit(relayHostId: string): boolean {
    let inFlight = 0
    for (const waiter of this.pending.values()) {
      if (waiter.relayHostId === relayHostId) {
        inFlight++
      }
    }
    if (inFlight >= ONESHOT_LIMITS.maxPendingPerHost) {
      return false
    }
    const now = this.now()
    const current = this.windows.get(relayHostId)
    const window =
      !current || now - current.startedAt >= 60_000 ? { startedAt: now, count: 0 } : current
    if (window.count >= ONESHOT_LIMITS.maxPerHostPerMinute) {
      return false
    }
    window.count++
    this.windows.delete(relayHostId)
    this.windows.set(relayHostId, window)
    // A bounded LRU keeps host-id churn from becoming its own memory attack.
    if (this.windows.size > 4_096) {
      this.windows.delete(this.windows.keys().next().value!)
    }
    return true
  }
}
