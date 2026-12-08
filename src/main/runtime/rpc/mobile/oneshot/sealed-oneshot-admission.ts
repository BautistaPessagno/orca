// Clock and replay checks for an opened one-shot request. A captured sealed "Allow" must not
// apply twice, and a stale one must not apply at all.
import {
  isSealedOneshotObject,
  SEALED_ONESHOT_CLOCK_SKEW_MS,
  type SealedOneshotPlainRequest
} from '../../../../../shared/remote-runtime/oneshot/sealed-oneshot-contract'

const REPLAY_CACHE_LIMIT = 4_096
const MIN_RID_LENGTH = 16
const MAX_RID_LENGTH = 128

export type SealedOneshotRejection = 'clock_skew' | 'replayed' | 'busy'

export function parseSealedOneshotPlainRequest(
  plaintext: string
): SealedOneshotPlainRequest | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(plaintext)
  } catch {
    return null
  }
  if (!isSealedOneshotObject(parsed)) {
    return null
  }
  const { ts, rid, method, params } = parsed
  if (
    typeof ts !== 'number' ||
    !Number.isFinite(ts) ||
    typeof rid !== 'string' ||
    rid.length < MIN_RID_LENGTH ||
    rid.length > MAX_RID_LENGTH ||
    typeof method !== 'string' ||
    method.length === 0
  ) {
    return null
  }
  return params === undefined ? { ts, rid, method } : { ts, rid, method, params }
}

/**
 * Remembers each (credential, rid) until its timestamp can no longer pass the clock check, so the
 * cache only has to cover twice the skew window. When it is full of live entries, new requests are
 * refused rather than evicting one that could then be replayed.
 */
export class SealedOneshotReplayGuard {
  private readonly seen = new Map<string, number>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly limit: number = REPLAY_CACHE_LIMIT
  ) {}

  admit(kid: string, request: SealedOneshotPlainRequest): SealedOneshotRejection | null {
    const now = this.now()
    if (Math.abs(now - request.ts) > SEALED_ONESHOT_CLOCK_SKEW_MS) {
      return 'clock_skew'
    }
    this.prune(now)
    const key = `${kid}\u0000${request.rid}`
    if (this.seen.has(key)) {
      return 'replayed'
    }
    if (this.seen.size >= this.limit) {
      return 'busy'
    }
    this.seen.set(key, request.ts + SEALED_ONESHOT_CLOCK_SKEW_MS)
    return null
  }

  private prune(now: number): void {
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt < now) {
        this.seen.delete(key)
      }
    }
  }
}
