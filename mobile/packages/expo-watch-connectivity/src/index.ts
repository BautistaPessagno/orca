import { requireOptionalNativeModule } from 'expo-modules-core'

export type WatchSessionState = {
  supported: boolean
  paired: boolean
  watchAppInstalled: boolean
  activated: boolean
}

type Subscription = { remove: () => void }

type NativeWatchConnectivity = {
  getState(): WatchSessionState
  updateCredentials(json: string): Promise<void>
  sendRefreshHint(json: string): boolean
  addListener(
    event: 'onWatchStateChange' | 'onWatchRequest',
    listener: (payload: Record<string, unknown>) => void
  ): Subscription
}

// Why: iOS-only module; Android, web and Expo Go resolve to null and every call becomes a no-op.
const native = requireOptionalNativeModule<NativeWatchConnectivity>('ExpoWatchConnectivity')

const UNSUPPORTED: WatchSessionState = {
  supported: false,
  paired: false,
  watchAppInstalled: false,
  activated: false
}

export function getWatchSessionState(): WatchSessionState {
  return native?.getState() ?? UNSUPPORTED
}

export async function updateWatchCredentials(json: string): Promise<boolean> {
  if (!native) {
    return false
  }
  await native.updateCredentials(json)
  return true
}

export function sendWatchRefreshHint(json: string): boolean {
  return native?.sendRefreshHint(json) ?? false
}

export function addWatchStateListener(listener: (state: WatchSessionState) => void): Subscription {
  return (
    native?.addListener('onWatchStateChange', (payload) =>
      listener(payload as WatchSessionState)
    ) ?? {
      remove: () => {}
    }
  )
}

export function addWatchRequestListener(
  listener: (request: Record<string, unknown>) => void
): Subscription {
  return native?.addListener('onWatchRequest', listener) ?? { remove: () => {} }
}
