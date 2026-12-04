import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WatchDeviceRegistry, type WatchParentLookup } from './watch-device-registry'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function setup(parents: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'orca-watch-registry-'))
  dirs.push(dir)
  const lookup: WatchParentLookup = {
    getDevice: (deviceId) => (parents[deviceId] ? { deviceId, scope: parents[deviceId]! } : null)
  }
  return { dir, lookup, registry: new WatchDeviceRegistry(dir, lookup, () => 1_000) }
}

describe('WatchDeviceRegistry', () => {
  it('authenticates an enrolled Watch and stores only the token hash on disk', () => {
    const { dir, registry } = setup({ phone: 'mobile' })

    const { entry, token } = registry.enroll('phone', 'Wrist')

    expect(registry.authenticate(entry.watchId, token)?.parentDeviceId).toBe('phone')
    expect(registry.authenticate(entry.watchId, `${token}x`)).toBeNull()
    expect(readFileSync(join(dir, 'orca-watch-devices.json'), 'utf8')).not.toContain(token)
  })

  it('stops authenticating the Watch once its phone is revoked', () => {
    const parents: Record<string, string> = { phone: 'mobile' }
    const { registry } = setup(parents)
    const { entry, token } = registry.enroll('phone', 'Wrist')

    delete parents.phone

    expect(registry.authenticate(entry.watchId, token)).toBeNull()
  })

  it('re-enrolling rotates the token and keeps one Watch per phone', () => {
    const { registry } = setup({ phone: 'mobile' })
    const first = registry.enroll('phone', 'Wrist')
    const second = registry.enroll('phone', 'Wrist')

    expect(second.entry.watchId).toBe(first.entry.watchId)
    expect(registry.authenticate(first.entry.watchId, first.token)).toBeNull()
    expect(registry.authenticate(second.entry.watchId, second.token)).not.toBeNull()
    expect(registry.list()).toHaveLength(1)
  })

  it('refuses to enroll under a runtime-scope device', () => {
    const { registry } = setup({ cli: 'runtime' })

    expect(() => registry.enroll('cli', 'Wrist')).toThrow('watch_parent_not_mobile')
  })

  it('reloads persisted entries', () => {
    const { dir, lookup, registry } = setup({ phone: 'mobile' })
    const { entry, token } = registry.enroll('phone', 'Wrist')

    const reloaded = new WatchDeviceRegistry(dir, lookup)

    expect(reloaded.authenticate(entry.watchId, token)?.name).toBe('Wrist')
  })
})
