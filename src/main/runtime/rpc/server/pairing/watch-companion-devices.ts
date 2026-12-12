import { randomUUID } from 'node:crypto'
import { sanitizeDeviceLabel } from '../../../../../shared/remote-runtime/pairing/device-key-proof'
import { hasPairedAncestry, type DeviceEntry } from './device-entry'

export type WatchSigner = DeviceEntry & { watchOf: string; watchPublicKeyB64: string }

/** Only a phone's own pairing enrolls a Watch: never a desktop, a Watch, or a row cut off from its pairing. */
function mayEnrollWatch(phone: DeviceEntry, devices: readonly DeviceEntry[]): boolean {
  return (
    phone.scope === 'mobile' &&
    phone.watchOf === undefined &&
    phone.ephemeral !== true &&
    hasPairedAncestry(phone, devices)
  )
}

/** A phone's own row and the bearer row its key was forked from: a Watch enrolled under either is its Watch. */
export function isWatchOfPhone(
  device: DeviceEntry,
  phoneDeviceId: string,
  devices: readonly DeviceEntry[]
): boolean {
  const phone = devices.find((candidate) => candidate.deviceId === phoneDeviceId)
  return (
    device.watchOf !== undefined &&
    (device.watchOf === phoneDeviceId || device.watchOf === phone?.forkedFrom)
  )
}

/**
 * One Watch per phone: enrolling again replaces the previous Watch row, so a re-paired or swapped
 * Watch never leaves an old key signing in. The row carries no token, so no WebSocket path accepts it.
 */
export function planWatchEnrollment(
  devices: readonly DeviceEntry[],
  phoneDeviceId: string,
  input: { watchPublicKeyB64: string; watchLabel?: string },
  now: number
): { nextDevices: DeviceEntry[]; entry: WatchSigner } | null {
  const phone = devices.find((device) => device.deviceId === phoneDeviceId)
  if (!phone || !mayEnrollWatch(phone, devices)) {
    return null
  }
  const entry: WatchSigner = {
    deviceId: randomUUID(),
    name: sanitizeDeviceLabel(input.watchLabel, 'Apple Watch'),
    scope: 'mobile',
    pairedAt: now,
    lastSeenAt: now,
    pairingReach: phone.pairingReach,
    watchOf: phone.deviceId,
    watchPublicKeyB64: input.watchPublicKeyB64
  }
  return {
    nextDevices: [
      ...devices.filter((device) => !isWatchOfPhone(device, phone.deviceId, devices)),
      entry
    ],
    entry
  }
}

// Why: a Watch row has no expiry of its own, so a phone that stopped connecting retires its Watch.
const WATCH_PHONE_IDLE_LIMIT_MS = 30 * 24 * 60 * 60 * 1000

/**
 * The Watch that may sign as `watchId`, while its phone (and that phone's own parents) stay paired
 * and the phone has connected recently.
 */
export function findWatchSigner(
  devices: readonly DeviceEntry[],
  watchId: string,
  now: number = Date.now()
): WatchSigner | null {
  const watch = devices.find((device) => device.deviceId === watchId)
  if (!watch || watch.watchOf === undefined || watch.watchPublicKeyB64 === undefined) {
    return null
  }
  const phone = devices.find((device) => device.deviceId === watch.watchOf)
  return phone &&
    phone.watchOf === undefined &&
    now - phone.lastSeenAt <= WATCH_PHONE_IDLE_LIMIT_MS &&
    hasPairedAncestry(watch, devices)
    ? { ...watch, watchOf: watch.watchOf, watchPublicKeyB64: watch.watchPublicKeyB64 }
    : null
}
