// Why: every request costs a key agreement on the main process before the sender is known.
export const SEALED_ONESHOT_WINDOW_MS = 10_000
export const SEALED_ONESHOT_SOURCE_LIMIT = 30
export const SEALED_ONESHOT_TOTAL_LIMIT = 120
const MAX_SOURCES = 256

/** One budget per IPv4 address or IPv6 /64, so a peer cannot multiply its share with extra addresses. */
function budgetKey(source: string | undefined): string {
  const address = (source ?? '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').split('%')[0]
  if (!address.includes(':')) {
    return address
  }
  const [head, tail = ''] = address.toLowerCase().split('::')
  const leading = head ? head.split(':') : []
  const trailing = address.includes('::') && tail ? tail.split(':') : []
  const zeros = Array.from({ length: Math.max(0, 8 - leading.length - trailing.length) }, () => '0')
  return [...leading, ...zeros, ...trailing]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')
}

/** Fixed-window budget per source and for the listener as a whole. */
export class SealedOneshotRateLimit {
  private windowStartedAt = 0
  private total = 0
  private readonly bySource = new Map<string, number>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly sourceLimit = SEALED_ONESHOT_SOURCE_LIMIT
  ) {}

  admit(source: string | undefined): boolean {
    const now = this.now()
    // A clock set backwards starts a new window instead of holding a full one.
    if (now - this.windowStartedAt >= SEALED_ONESHOT_WINDOW_MS || now < this.windowStartedAt) {
      this.windowStartedAt = now
      this.total = 0
      this.bySource.clear()
    }
    const key = budgetKey(source)
    const used = this.bySource.get(key) ?? 0
    // A full table means a spoofed-source flood; refuse new sources until the window turns.
    if (
      this.total >= SEALED_ONESHOT_TOTAL_LIMIT ||
      used >= this.sourceLimit ||
      (used === 0 && this.bySource.size >= MAX_SOURCES)
    ) {
      return false
    }
    this.total += 1
    this.bySource.set(key, used + 1)
    return true
  }
}
