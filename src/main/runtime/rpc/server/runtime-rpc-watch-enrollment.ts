import type {
  EnrollWatchParams,
  EnrollWatchResult
} from '../../../../shared/remote-runtime/pairing/watch-enrollment-contract'
import type { E2EEKeypair } from './pairing/e2ee-keypair'
import type { DeviceRegistry } from './pairing/device-registry'

/** The phone's own pairing vouches for its Watch's key; the Watch then signs one-shot requests. */
export function enrollPhoneWatch(
  registry: DeviceRegistry | null,
  keypair: E2EEKeypair | null,
  phoneDeviceId: string,
  params: EnrollWatchParams,
  onEnrolled: () => void
): EnrollWatchResult {
  const watch = keypair ? registry?.enrollWatch(phoneDeviceId, params) : null
  if (!keypair || !watch) {
    throw new Error('watch_enrollment_unavailable')
  }
  onEnrolled()
  return { watchId: watch.deviceId, hostPublicKeyB64: keypair.publicKeyB64 }
}
