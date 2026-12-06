import { describe, expect, it } from 'vitest'
import {
  parseSealedOneshotPlainRequest,
  SealedOneshotReplayGuard
} from './sealed-oneshot-admission'

const NOW = 1_800_000_000_000
const RID = 'rid-0000000000000001'

function request(overrides: Record<string, unknown> = {}) {
  return { ts: NOW, rid: RID, method: 'status.get', ...overrides }
}

describe('SealedOneshotReplayGuard', () => {
  it('admits a request once and refuses the same request id again', () => {
    const guard = new SealedOneshotReplayGuard(() => NOW)

    expect(guard.admit('watch-1', request())).toBeNull()
    expect(guard.admit('watch-1', request())).toBe('replayed')
  })

  it('scopes request ids to the sending credential', () => {
    const guard = new SealedOneshotReplayGuard(() => NOW)

    expect(guard.admit('watch-1', request())).toBeNull()
    expect(guard.admit('watch-2', request())).toBeNull()
  })

  it('refuses a timestamp outside the skew window in either direction', () => {
    const guard = new SealedOneshotReplayGuard(() => NOW)

    expect(guard.admit('w', request({ ts: NOW - 90_001 }))).toBe('clock_skew')
    expect(guard.admit('w', request({ ts: NOW + 90_001 }))).toBe('clock_skew')
  })

  it('still refuses a replay until the original can no longer pass the clock check', () => {
    let now = NOW
    const guard = new SealedOneshotReplayGuard(() => now)
    guard.admit('w', request())

    now = NOW + 90_000
    expect(guard.admit('w', request())).toBe('replayed')
    now = NOW + 90_001
    expect(guard.admit('w', request())).toBe('clock_skew')
  })

  it('refuses new requests when full instead of evicting one that could be replayed', () => {
    const guard = new SealedOneshotReplayGuard(() => NOW, 2)
    guard.admit('w', request({ rid: 'rid-aaaaaaaaaaaaaaaa' }))
    guard.admit('w', request({ rid: 'rid-bbbbbbbbbbbbbbbb' }))

    expect(guard.admit('w', request({ rid: 'rid-cccccccccccccccc' }))).toBe('busy')
    expect(guard.admit('w', request({ rid: 'rid-aaaaaaaaaaaaaaaa' }))).toBe('replayed')
  })
})

describe('parseSealedOneshotPlainRequest', () => {
  it('accepts a well-formed request and rejects the rest', () => {
    expect(
      parseSealedOneshotPlainRequest(JSON.stringify(request({ params: { a: 1 } })))
    ).toMatchObject({
      method: 'status.get',
      params: { a: 1 }
    })
    for (const bad of [
      'not json',
      'null',
      JSON.stringify(request({ rid: 'short' })),
      JSON.stringify(request({ ts: 'now' })),
      JSON.stringify(request({ method: '' }))
    ]) {
      expect(parseSealedOneshotPlainRequest(bad)).toBeNull()
    }
  })
})
