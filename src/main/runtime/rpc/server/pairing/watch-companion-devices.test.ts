import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTreeSync } from '../../../../../shared/file-write/windows-transient-lock-removal'
import { DeviceRegistry } from './device-registry'
import { DEVICE_REGISTRY_FILENAME } from './mobile-pairing-files'
import { findWatchSigner } from './watch-companion-devices'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-watch-companion-'))
})

afterEach(() => {
  removeTreeSync(dir)
})

function watchKey(): string {
  return Buffer.from(nacl.sign.keyPair().publicKey).toString('base64')
}

function pairedPhone(registry: DeviceRegistry) {
  const phone = registry.addDevice('iPhone', 'mobile')
  registry.updateLastSeen(phone.deviceId)
  return phone
}

describe('Apple Watch enrolled by its phone', () => {
  it('stops signing once its phone withdraws it, leaving the phone paired', () => {
    const registry = new DeviceRegistry(dir)
    const phone = pairedPhone(registry)
    const watch = registry.enrollWatch(phone.deviceId, { watchPublicKeyB64: watchKey() })!

    registry.unenrollWatch(phone.deviceId)

    expect(findWatchSigner(registry.listDevices(), watch.deviceId)).toBeNull()
    expect(new DeviceRegistry(dir).getDevice(watch.deviceId)).toBeNull()
    expect(registry.getDevice(phone.deviceId)?.deviceId).toBe(phone.deviceId)
  })

  it('signs only while its phone stays paired, and never through a token', () => {
    const registry = new DeviceRegistry(dir)
    const phone = pairedPhone(registry)
    const watch = registry.enrollWatch(phone.deviceId, { watchPublicKeyB64: watchKey() })!

    expect(findWatchSigner(registry.listDevices(), watch.deviceId)?.watchOf).toBe(phone.deviceId)
    expect(registry.getDevice(watch.deviceId)).not.toHaveProperty('tokenHash')

    registry.removeDevice(phone.deviceId)

    expect(findWatchSigner(registry.listDevices(), watch.deviceId)).toBeNull()
  })

  it('stops signing once its phone has not connected for 30 days', () => {
    const registry = new DeviceRegistry(dir)
    const phone = pairedPhone(registry)
    const watch = registry.enrollWatch(phone.deviceId, { watchPublicKeyB64: watchKey() })!
    const day = 24 * 60 * 60 * 1000
    const seenAt = registry.getDevice(phone.deviceId)!.lastSeenAt

    expect(
      findWatchSigner(registry.listDevices(), watch.deviceId, seenAt + 29 * day)
    ).not.toBeNull()
    expect(findWatchSigner(registry.listDevices(), watch.deviceId, seenAt + 31 * day)).toBeNull()
  })

  it('keeps one Watch per phone, so re-enrolling retires the old key', () => {
    const registry = new DeviceRegistry(dir)
    const phone = pairedPhone(registry)
    const first = registry.enrollWatch(phone.deviceId, { watchPublicKeyB64: watchKey() })!
    const second = registry.enrollWatch(phone.deviceId, { watchPublicKeyB64: watchKey() })!

    expect(findWatchSigner(registry.listDevices(), first.deviceId)).toBeNull()
    expect(findWatchSigner(registry.listDevices(), second.deviceId)).not.toBeNull()
  })

  it('refuses enrollment from a desktop pairing or from a Watch', () => {
    const registry = new DeviceRegistry(dir)
    const desktop = registry.addDevice('Mac', 'runtime')
    const phone = pairedPhone(registry)
    const watch = registry.enrollWatch(phone.deviceId, { watchPublicKeyB64: watchKey() })!

    expect(registry.enrollWatch(desktop.deviceId, { watchPublicKeyB64: watchKey() })).toBeNull()
    expect(registry.enrollWatch(watch.deviceId, { watchPublicKeyB64: watchKey() })).toBeNull()
  })

  it('survives a reload, and a row with an unreadable key cannot sign', () => {
    const registry = new DeviceRegistry(dir)
    const phone = pairedPhone(registry)
    const watch = registry.enrollWatch(phone.deviceId, { watchPublicKeyB64: watchKey() })!

    expect(findWatchSigner(new DeviceRegistry(dir).listDevices(), watch.deviceId)).not.toBeNull()
    const path = join(dir, DEVICE_REGISTRY_FILENAME)
    const rows: { deviceId: string; watchPublicKeyB64?: string }[] = JSON.parse(
      readFileSync(path, 'utf8')
    )
    writeFileSync(
      path,
      JSON.stringify(
        rows.map((row) => (row.watchPublicKeyB64 ? { ...row, watchPublicKeyB64: 'x' } : row))
      )
    )
    expect(findWatchSigner(new DeviceRegistry(dir).listDevices(), watch.deviceId)).toBeNull()
  })
})
