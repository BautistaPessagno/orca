// Transport-agnostic Watch one-shot: the LAN HTTP route and the relay control message both land here.
import {
  WATCH_ONESHOT_CLOCK_SKEW_MS,
  type WatchOneshotErrorCode,
  type WatchOneshotMethod,
  type WatchOneshotPlainRequest,
  type WatchOneshotPlainResponse,
  type WatchOneshotSealedResponse
} from '../../../shared/watch-oneshot-protocol'
import type { WatchDeviceEntry } from './watch-device-registry'
import {
  openWatchOneshotRequest,
  sealWatchOneshotResponse,
  type WatchHostKeypair
} from './watch-oneshot-envelope'

const WATCH_METHODS: ReadonlySet<WatchOneshotMethod> = new Set([
  'watch.snapshot',
  'watch.respond',
  'watch.send',
  'watch.stop'
])
const REPLAY_CACHE_LIMIT = 4_096

export class WatchOneshotError extends Error {
  constructor(
    readonly code: WatchOneshotErrorCode,
    message: string
  ) {
    super(message)
  }
}

export type WatchOneshotDispatch = (
  method: WatchOneshotMethod,
  params: unknown,
  watch: WatchDeviceEntry
) => Promise<unknown>

export type WatchOneshotOutcome =
  | { status: 200; body: WatchOneshotSealedResponse }
  // Why: an undecryptable body gets no sealed reply — there is no key to seal it with.
  | { status: 400; body: { error: 'bad_envelope' } }

export type WatchOneshotHandlerDeps = {
  keypair: () => WatchHostKeypair | null
  authenticate: (watchId: string, token: string) => WatchDeviceEntry | null
  markSeen?: (watchId: string) => void
  dispatch: WatchOneshotDispatch
  now?: () => number
}

function parsePlainRequest(plaintext: string): WatchOneshotPlainRequest | null {
  try {
    const parsed = JSON.parse(plaintext) as Partial<WatchOneshotPlainRequest>
    return typeof parsed.token === 'string' &&
      typeof parsed.ts === 'number' &&
      Number.isFinite(parsed.ts) &&
      typeof parsed.rid === 'string' &&
      parsed.rid.length >= 8 &&
      parsed.rid.length <= 128 &&
      typeof parsed.method === 'string'
      ? (parsed as WatchOneshotPlainRequest)
      : null
  } catch {
    return null
  }
}

export class WatchOneshotHandler {
  // Why: rid → expiry. A captured sealed request must not apply twice (an Allow replayed later).
  private readonly seen = new Map<string, number>()
  private readonly now: () => number

  constructor(private readonly deps: WatchOneshotHandlerDeps) {
    this.now = deps.now ?? Date.now
  }

  async handle(body: unknown): Promise<WatchOneshotOutcome> {
    const keypair = this.deps.keypair()
    const opened = keypair ? openWatchOneshotRequest(body, keypair) : null
    if (!opened) {
      return { status: 400, body: { error: 'bad_envelope' } }
    }
    const reply = (response: WatchOneshotPlainResponse): WatchOneshotOutcome => ({
      status: 200,
      body: sealWatchOneshotResponse(opened.key, JSON.stringify(response))
    })
    const request = parsePlainRequest(opened.plaintext)
    if (!request) {
      return reply(failure('', 'bad_request', 'Malformed request'))
    }
    const rejection = this.admit(opened.watchId, request)
    if (rejection) {
      return reply(failure(request.rid, rejection.code, rejection.message))
    }
    const watch = this.deps.authenticate(opened.watchId, request.token)
    if (!watch) {
      return reply(failure(request.rid, 'unauthorized', 'Watch is not enrolled'))
    }
    this.deps.markSeen?.(watch.watchId)
    try {
      const result = await this.deps.dispatch(request.method, request.params, watch)
      return reply({ rid: request.rid, ok: true, result })
    } catch (error) {
      if (error instanceof WatchOneshotError) {
        return reply(failure(request.rid, error.code, error.message))
      }
      console.warn('[watch] one-shot dispatch failed', error)
      return reply(failure(request.rid, 'internal_error', 'Request failed'))
    }
  }

  private admit(
    watchId: string,
    request: WatchOneshotPlainRequest
  ): { code: WatchOneshotErrorCode; message: string } | null {
    const now = this.now()
    if (Math.abs(now - request.ts) > WATCH_ONESHOT_CLOCK_SKEW_MS) {
      return { code: 'clock_skew', message: 'Watch clock is out of range' }
    }
    if (!WATCH_METHODS.has(request.method)) {
      return { code: 'unknown_method', message: `Unknown method ${request.method}` }
    }
    this.pruneSeen(now)
    const key = `${watchId}:${request.rid}`
    if (this.seen.has(key)) {
      return { code: 'replayed', message: 'Request already handled' }
    }
    this.seen.set(key, now + WATCH_ONESHOT_CLOCK_SKEW_MS * 2)
    return null
  }

  private pruneSeen(now: number): void {
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt > now && this.seen.size <= REPLAY_CACHE_LIMIT) {
        break
      }
      this.seen.delete(key)
    }
  }
}

function failure(
  rid: string,
  code: WatchOneshotErrorCode,
  message: string
): WatchOneshotPlainResponse {
  return { rid, ok: false, error: { code, message } }
}
