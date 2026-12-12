import { DeviceRegistrySightings } from './device-registry-sightings'
import { isWatchOfPhone, planWatchEnrollment, type WatchSigner } from './watch-companion-devices'

export class DeviceRegistryWatchCompanions extends DeviceRegistrySightings {
  /** Revocation must survive a crash, so the Watch row is written durably. */
  enrollWatch(
    phoneDeviceId: string,
    input: { watchPublicKeyB64: string; watchLabel?: string }
  ): WatchSigner | null {
    this.adoptExternalEdits({ fresh: true })
    const plan = planWatchEnrollment(this.devices, phoneDeviceId, input, Date.now())
    if (!plan) {
      return null
    }
    this.devices = this.save(plan.nextDevices, { durable: true })
    return this.getDevice(plan.entry.deviceId) ? plan.entry : null
  }

  unenrollWatch(phoneDeviceId: string): void {
    this.adoptExternalEdits({ fresh: true })
    const kept = this.devices.filter(
      (device) => !isWatchOfPhone(device, phoneDeviceId, this.devices)
    )
    if (kept.length !== this.devices.length) {
      this.devices = this.save(kept, { durable: true })
    }
  }
}
