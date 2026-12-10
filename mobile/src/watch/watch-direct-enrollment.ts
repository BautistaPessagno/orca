import AsyncStorage from '@react-native-async-storage/async-storage'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import * as z from 'zod'

// Public keys and ids only: the Watch's private key never leaves the Watch.
const STORAGE_KEY = 'orca:watchDirect.v1'
const ALLOWED_KEY = 'orca:watchDirect.allowed'
const allowedListeners = new Set<() => void>()

/** Off until the user turns it on: a Mac must not gain a Watch credential unasked. */
export async function loadWatchDirectAllowed(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(ALLOWED_KEY)) === 'true'
  } catch {
    return false
  }
}

/** Turning it off sends the Watch no routes and queues each enrolled host for withdrawal. */
export async function saveWatchDirectAllowed(allowed: boolean): Promise<void> {
  await AsyncStorage.setItem(ALLOWED_KEY, String(allowed))
  if (!allowed) {
    const stored = await load()
    if (stored) {
      const revoking = [...new Set([...(stored.revoking ?? []), ...Object.keys(stored.hosts)])]
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored, hosts: {}, revoking }))
    }
  }
  for (const listener of allowedListeners) {
    listener()
  }
}

export function subscribeWatchDirectAllowed(listener: () => void): () => void {
  allowedListeners.add(listener)
  return () => allowedListeners.delete(listener)
}

const enrollWatchResultSchema = z.looseObject({
  watchId: z.string().min(1),
  hostPublicKeyB64: z.string().min(1)
})

const pairingEnrollWatch = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'pairing.enroll-watch',
    method: 'pairing.enrollWatch',
    acceptance: 'object-result-or-null',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('pairing-enroll-watch', enrollWatchResultSchema)
  })
)

const pairingUnenrollWatch = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'pairing.unenroll-watch',
    method: 'pairing.unenrollWatch',
    acceptance: 'object-result-or-null',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('pairing-unenroll-watch', z.looseObject({ ok: z.literal(true) }))
  })
)

const storedSchema = z.object({
  watchPublicKeyB64: z.string().min(1),
  hosts: z.record(z.string(), z.object({ watchId: z.string(), hostPublicKeyB64: z.string() })),
  /** Hosts that still hold a Watch row to withdraw; kept until each one confirms. */
  revoking: z.array(z.string()).optional()
})

type Stored = z.infer<typeof storedSchema>

/** What the Watch needs to reach one Mac without its phone. */
export type WatchDirectHost = {
  hostId: string
  watchId: string
  hostPublicKeyB64: string
  lanOrigins: string[]
  relay?: { cellUrl: string; relayHostId: string }
}

export type WatchDirectRouteSource = {
  id: string
  endpoint: string
  relay?: { cellUrl: string; relayHostId: string }
}

async function load(): Promise<Stored | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY)
    return raw ? storedSchema.parse(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

/** A new Watch key (a re-paired or new Watch) drops every enrollment made for the old one. */
export async function rememberWatchKey(watchPublicKeyB64: string): Promise<void> {
  const stored = await load()
  if (stored?.watchPublicKeyB64 !== watchPublicKeyB64) {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ watchPublicKeyB64, hosts: {} }))
  }
}

async function withdrawWatchFromHost(hostId: string, client: RpcClient): Promise<void> {
  const reply = await pairingUnenrollWatch.request(client).catch(() => null)
  if (!reply || !pairingUnenrollWatch.interpret(reply)) {
    return
  }
  const latest = await load()
  // Turned back on meanwhile: the host just dropped the row, so enroll again next round.
  if (latest) {
    const { [hostId]: _dropped, ...hosts } = latest.hosts
    const revoking = (latest.revoking ?? []).filter((id) => id !== hostId)
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ ...latest, hosts, revoking }))
  }
}

/** Brings one connected host in line with the setting: enrolled once while on, withdrawn once off. */
export async function enrollWatchOnHost(hostId: string, client: RpcClient): Promise<boolean> {
  const stored = await load()
  if (!stored) {
    return false
  }
  if (!(await loadWatchDirectAllowed())) {
    if (stored.revoking?.includes(hostId)) {
      await withdrawWatchFromHost(hostId, client)
    }
    return false
  }
  if (stored.hosts[hostId]) {
    return false
  }
  const reply = await pairingEnrollWatch
    .request(client, { watchPublicKeyB64: stored.watchPublicKeyB64, watchLabel: 'Apple Watch' })
    .catch(() => null)
  const result = reply ? pairingEnrollWatch.interpret(reply) : null
  if (!result) {
    return false
  }
  const latest = (await load()) ?? stored
  if (latest.watchPublicKeyB64 !== stored.watchPublicKeyB64 || !(await loadWatchDirectAllowed())) {
    return false
  }
  latest.hosts[hostId] = { watchId: result.watchId, hostPublicKeyB64: result.hostPublicKeyB64 }
  latest.revoking = latest.revoking?.filter((id) => id !== hostId)
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(latest))
  return true
}

/** ws(s)://host:port → http(s)://host:port; relay and malformed URLs are not LAN routes. */
export function lanOriginOf(endpoint: string): string | null {
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
      return null
    }
    return `${url.protocol === 'wss:' ? 'https:' : 'http:'}//${url.host}`
  } catch {
    return null
  }
}

export async function readWatchDirectHosts(
  sources: readonly WatchDirectRouteSource[]
): Promise<WatchDirectHost[]> {
  const stored = await load()
  if (!stored || !(await loadWatchDirectAllowed())) {
    return []
  }
  return sources.flatMap((source) => {
    const enrolled = stored.hosts[source.id]
    const lan = lanOriginOf(source.endpoint)
    return enrolled
      ? [
          {
            hostId: source.id,
            watchId: enrolled.watchId,
            hostPublicKeyB64: enrolled.hostPublicKeyB64,
            lanOrigins: lan ? [lan] : [],
            ...(source.relay
              ? { relay: { cellUrl: source.relay.cellUrl, relayHostId: source.relay.relayHostId } }
              : {})
          }
        ]
      : []
  })
}
