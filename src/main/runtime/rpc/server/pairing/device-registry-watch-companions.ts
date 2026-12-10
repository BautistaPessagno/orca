import { DeviceRegistrySightings } from './device-registry-sightings'
import { planWatchEnrollment, type WatchSigner } from './watch-companion-devices'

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
    if (this.devices.some((device) => device.watchOf === phoneDeviceId)) {
      this.devices = this.save(
        this.devices.filter((device) => device.watchOf !== phoneDeviceId),
        { durable: true }
      )
    }
  }
}
