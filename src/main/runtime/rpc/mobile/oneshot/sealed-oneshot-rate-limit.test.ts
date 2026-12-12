import { describe, expect, it } from 'vitest'
import {
  SEALED_ONESHOT_SOURCE_LIMIT,
  SEALED_ONESHOT_WINDOW_MS,
  SealedOneshotRateLimit
} from './sealed-oneshot-rate-limit'

describe('SealedOneshotRateLimit', () => {
  it('holds one peer to its own budget however many addresses it uses', () => {
    let now = 1_000
    const limit = new SealedOneshotRateLimit(() => now)
    const flood = (source: string) => {
      for (let attempt = 0; attempt < SEALED_ONESHOT_SOURCE_LIMIT * 2; attempt++) {
        limit.admit(source)
      }
    }

    flood('10.0.0.1')
    expect(limit.admit('::ffff:10.0.0.1')).toBe(false)
    // Four addresses in one IPv6 /64 are one peer, so a Watch elsewhere is still served.
    for (const host of ['1', '2', '3', '4']) {
      flood(`fd00:1:2:3::${host}`)
    }
    expect(limit.admit('fd00:1:2:3:aaaa::9')).toBe(false)
    expect(limit.admit('10.0.0.7')).toBe(true)

    now += SEALED_ONESHOT_WINDOW_MS
    expect(limit.admit('10.0.0.1')).toBe(true)
  })
})
