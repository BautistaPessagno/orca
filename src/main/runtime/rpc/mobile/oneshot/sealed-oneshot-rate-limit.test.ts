import { describe, expect, it } from 'vitest'
import { SealedOneshotRateLimit } from './sealed-oneshot-rate-limit'

describe('SealedOneshotRateLimit', () => {
  it('caps one source and the whole listener per window, then recovers', () => {
    let now = 1_000
    const limit = new SealedOneshotRateLimit(() => now)
    const admitted = (source: string, attempts: number) =>
      Array.from({ length: attempts }, () => limit.admit(source)).filter(Boolean).length

    expect(admitted('10.0.0.1', 40)).toBe(30)
    expect(limit.admit('10.0.0.2')).toBe(true)
    expect(admitted('10.0.0.3', 30) + admitted('10.0.0.4', 30) + admitted('10.0.0.5', 30)).toBe(89)
    expect(limit.admit('10.0.0.6')).toBe(false)

    now += 10_000
    expect(limit.admit('10.0.0.1')).toBe(true)
  })
})
