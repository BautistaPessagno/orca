import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  state: { supported: true, paired: true, watchAppInstalled: true, activated: true },
  contexts: [] as string[]
}))

vi.mock('@orca/expo-watch-connectivity', () => ({
  getWatchSessionState: () => native.state,
  updateWatchCredentials: async (json: string) => {
    native.contexts.push(json)
    return true
  },
  sendWatchRefreshHint: () => true,
  addWatchRequestListener: () => ({ remove: () => {} })
}))

import type { HostProfile } from '../transport/types'
import {
  lanOriginForEndpoint,
  resetWatchCredentialSyncForTests,
  syncWatchForHost
} from './watch-credential-sync'

function host(id: string): HostProfile {
  return {
    id,
    name: `Mac ${id}`,
    endpoint: 'ws://192.168.0.5:6768',
    deviceToken: 'phone-token',
    publicKeyB64: 'pk',
    lastConnected: 0,
    endpoints: [
      { id: 'lan', kind: 'lan', url: 'ws://192.168.0.5:6768' },
      { id: 'ts', kind: 'tailscale', url: 'wss://mac.tail.ts.net:6768' },
      { id: 'relay', kind: 'relay', url: 'wss://cell.relay.test/v1/connect/AbCdEfGhIjKlMnOp' }
    ],
    relay: {
      v: 1,
      directorUrl: 'https://relay.test',
      cellUrl: 'https://cell.relay.test',
      assignmentEpoch: 1,
      relayHostId: 'AbCdEfGhIjKlMnOp',
      e2eeFraming: 2
    }
  }
}

function client() {
  return {
    sendRequest: vi.fn(async () => ({
      id: '1',
      ok: true as const,
      result: { watchId: 'w1', token: 'watch-token', hostPublicKeyB64: 'host-pk' },
      _meta: { runtimeId: 'r' }
    }))
  }
}

beforeEach(() => {
  resetWatchCredentialSyncForTests()
  native.contexts.length = 0
  native.state = { supported: true, paired: true, watchAppInstalled: true, activated: true }
})

describe('syncWatchForHost', () => {
  it('enrolls once per session and hands the Watch LAN origins plus the relay route', async () => {
    const rpc = client()

    await syncWatchForHost(rpc as never, host('a'))
    await syncWatchForHost(rpc as never, host('a'))

    expect(rpc.sendRequest).toHaveBeenCalledTimes(1)
    expect(rpc.sendRequest).toHaveBeenCalledWith('watch.enroll', { name: 'Apple Watch' })
    const context = JSON.parse(native.contexts.at(-1)!)
    expect(context.hosts).toEqual([
      expect.objectContaining({
        hostId: 'a',
        watchId: 'w1',
        token: 'watch-token',
        lanUrls: ['http://192.168.0.5:6768', 'https://mac.tail.ts.net:6768'],
        relay: { cellUrl: 'https://cell.relay.test', relayHostId: 'AbCdEfGhIjKlMnOp' }
      })
    ])
  })

  it('carries every host enrolled this session, since applicationContext replaces', async () => {
    await syncWatchForHost(client() as never, host('a'))
    await syncWatchForHost(client() as never, host('b'))

    expect(
      JSON.parse(native.contexts.at(-1)!).hosts.map((h: { hostId: string }) => h.hostId)
    ).toEqual(['a', 'b'])
  })

  it('does nothing without an installed Watch app', async () => {
    native.state = { ...native.state, watchAppInstalled: false }
    const rpc = client()

    await syncWatchForHost(rpc as never, host('a'))

    expect(rpc.sendRequest).not.toHaveBeenCalled()
  })

  it('maps only WebSocket endpoints to HTTP origins', () => {
    expect(lanOriginForEndpoint('ws://10.0.0.2:6768/')).toBe('http://10.0.0.2:6768')
    expect(lanOriginForEndpoint('https://relay.test')).toBeNull()
    expect(lanOriginForEndpoint('not a url')).toBeNull()
  })
})
