// Simulator-only stand-in for a paired iPhone: seeds an Orca dev profile with a phone device and
// an enrolled Watch, then prints the credential context the phone would send over WatchConnectivity.
//
//   npx tsx config/scripts/watch-dev-credentials.ts <userDataDir> [port]
//   ORCA_DEV_USER_DATA_PATH=<userDataDir> pnpm dev          # host on 127.0.0.1:<port>
//   SIMCTL_CHILD_ORCA_WATCH_DEV_CREDENTIALS="$(cat creds.json)" xcrun simctl launch <watch> com.stably.orca.mobile.watch
//
// Run it while that profile's Orca is stopped: the registries are read at startup.
import { hostname } from 'node:os'
import { DeviceRegistry } from '../../src/main/runtime/device-registry'
import { loadOrCreateE2EEKeypair } from '../../src/main/runtime/e2ee-keypair'
import { WatchDeviceRegistry } from '../../src/main/runtime/watch/watch-device-registry'

const DEV_PHONE_NAME = 'Watch simulator phone'

function main(): void {
  const [userDataDir, portArg] = process.argv.slice(2)
  if (!userDataDir) {
    console.error('usage: watch-dev-credentials.ts <userDataDir> [port=6769]')
    process.exit(2)
  }
  const port = Number(portArg ?? 6769)
  const keypair = loadOrCreateE2EEKeypair(userDataDir)
  const devices = new DeviceRegistry(userDataDir)
  const phone =
    devices.listDevices().find((device) => device.name === DEV_PHONE_NAME) ??
    // Why: 'this-computer' keeps the stand-in from widening the listener off loopback.
    devices.addDevice(DEV_PHONE_NAME, 'mobile', 'this-computer')
  // Why: a never-seen mobile entry is what the pairing QR reuses; mark it seen so it never is.
  devices.updateLastSeen(phone.deviceId)
  const { entry, token } = new WatchDeviceRegistry(userDataDir, devices).enroll(
    phone.deviceId,
    'Simulator'
  )
  process.stdout.write(
    JSON.stringify({
      v: 1,
      issuedAt: Date.now(),
      hosts: [
        {
          hostId: 'dev-host',
          name: hostname().replace(/\.local$/i, ''),
          watchId: entry.watchId,
          token,
          hostPublicKeyB64: keypair.publicKeyB64,
          lanUrls: [`http://127.0.0.1:${port}`],
          relay: null
        }
      ]
    })
  )
}

main()
