// Why: every request costs a key agreement on the main process before the sender is known.
const WINDOW_MS = 10_000
const PER_SOURCE_LIMIT = 30
const TOTAL_LIMIT = 120
const MAX_SOURCES = 256

/** Fixed-window budget per source address and for the listener as a whole. */
export class SealedOneshotRateLimit {
  private windowStartedAt = 0
  private total = 0
  private readonly bySource = new Map<string, number>()

  constructor(private readonly now: () => number = Date.now) {}

  admit(source: string | undefined): boolean {
    const now = this.now()
    if (now - this.windowStartedAt >= WINDOW_MS) {
      this.windowStartedAt = now
      this.total = 0
      this.bySource.clear()
    }
    const key = source ?? ''
    const used = this.bySource.get(key) ?? 0
    // A full table means a spoofed-source flood; refuse new sources until the window turns.
    if (
      this.total >= TOTAL_LIMIT ||
      used >= PER_SOURCE_LIMIT ||
      (used === 0 && this.bySource.size >= MAX_SOURCES)
    ) {
      return false
    }
    this.total += 1
    this.bySource.set(key, used + 1)
    return true
  }
}
