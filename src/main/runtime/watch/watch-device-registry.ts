// Apple Watch child devices. Each Watch is enrolled by an already-paired phone and stops working
// when that phone is revoked. A separate file (not orca-devices.json) because DeviceRegistry.load
// coerces unknown scopes to 'mobile', so a downgraded build would hand a Watch token phone powers.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hardenExistingSecureFile, writeSecureJsonFile } from '../../../shared/secure-file'
import { WATCH_DEVICE_REGISTRY_FILENAME } from '../mobile-pairing-files'

export type WatchDeviceEntry = {
  watchId: string
  parentDeviceId: string
  name: string
  /** sha256 hex of the bearer token; the token itself only lives in the Watch keychain. */
  tokenHash: string
  enrolledAt: number
  lastSeenAt: number
}

/** The slice of DeviceRegistry the Watch registry trusts for parent liveness. */
export type WatchParentLookup = {
  getDevice(deviceId: string): { deviceId: string; scope: string } | null
}

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

function sameHash(left: string, right: string): boolean {
  const a = Buffer.from(left, 'hex')
  const b = Buffer.from(right, 'hex')
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b)
}

function isEntry(value: unknown): value is WatchDeviceEntry {
  if (!value || typeof value !== 'object') {
    return false
  }
  const entry = value as Record<string, unknown>
  return (
    typeof entry.watchId === 'string' &&
    typeof entry.parentDeviceId === 'string' &&
    typeof entry.name === 'string' &&
    typeof entry.tokenHash === 'string' &&
    /^[0-9a-f]{64}$/.test(entry.tokenHash) &&
    typeof entry.enrolledAt === 'number' &&
    typeof entry.lastSeenAt === 'number'
  )
}

export class WatchDeviceRegistry {
  private readonly registryPath: string
  private entries: WatchDeviceEntry[] = []

  constructor(
    userDataPath: string,
    private readonly parents: WatchParentLookup,
    private readonly now: () => number = Date.now
  ) {
    this.registryPath = join(userDataPath, WATCH_DEVICE_REGISTRY_FILENAME)
    this.load()
  }

  /** One Watch per phone: enrolling again rotates the token and invalidates the old one. */
  enroll(parentDeviceId: string, name: string): { entry: WatchDeviceEntry; token: string } {
    const parent = this.parents.getDevice(parentDeviceId)
    if (!parent || parent.scope !== 'mobile') {
      throw new Error('watch_parent_not_mobile')
    }
    const token = randomBytes(32).toString('base64url')
    const previous = this.entries.find((entry) => entry.parentDeviceId === parentDeviceId)
    const entry: WatchDeviceEntry = {
      watchId: previous?.watchId ?? randomUUID(),
      parentDeviceId,
      name: name.trim().slice(0, 80) || 'Apple Watch',
      tokenHash: hashToken(token),
      enrolledAt: this.now(),
      lastSeenAt: 0
    }
    const next = [...this.entries.filter((candidate) => candidate !== previous), entry]
    // Why: a token is not valid until its durable write succeeds.
    this.save(next)
    this.entries = next
    return { entry, token }
  }

  /** Null unless the Watch exists, its token matches, and its phone is still paired. */
  authenticate(watchId: string, token: string): WatchDeviceEntry | null {
    const entry = this.entries.find((candidate) => candidate.watchId === watchId)
    if (!entry || !sameHash(entry.tokenHash, hashToken(token))) {
      return null
    }
    const parent = this.parents.getDevice(entry.parentDeviceId)
    return parent && parent.scope === 'mobile' ? entry : null
  }

  revokeForParent(parentDeviceId: string): boolean {
    const next = this.entries.filter((entry) => entry.parentDeviceId !== parentDeviceId)
    if (next.length === this.entries.length) {
      return false
    }
    this.save(next)
    this.entries = next
    return true
  }

  markSeen(watchId: string): void {
    const seenAt = this.now()
    // Why: lastSeen is display-only bookkeeping; keep it in memory and let the next enroll persist it.
    this.entries = this.entries.map((entry) =>
      entry.watchId === watchId ? { ...entry, lastSeenAt: seenAt } : entry
    )
  }

  list(): readonly WatchDeviceEntry[] {
    return this.entries
  }

  private load(): void {
    if (!existsSync(this.registryPath)) {
      return
    }
    try {
      hardenExistingSecureFile(this.registryPath)
      const parsed: unknown = JSON.parse(readFileSync(this.registryPath, 'utf-8'))
      this.entries = Array.isArray(parsed) ? parsed.filter(isEntry) : []
    } catch {
      this.entries = []
    }
  }

  private save(entries: WatchDeviceEntry[]): void {
    writeSecureJsonFile(this.registryPath, entries)
  }
}
