import { vi } from 'vitest'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// Why: the Watch bridge is an iOS native module; under node every call is the no-op Android path.
vi.mock('@orca/expo-watch-connectivity', () => ({
  getWatchSessionState: () => ({
    supported: false,
    paired: false,
    watchAppInstalled: false,
    activated: false
  }),
  updateWatchCredentials: async () => false,
  sendWatchRefreshHint: () => false,
  addWatchStateListener: () => ({ remove: () => {} }),
  addWatchRequestListener: () => ({ remove: () => {} })
}))
