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

/** Off sends the Watch no routes at once; each enrolled host is withdrawn as it connects. */
export async function saveWatchDirectAllowed(allowed: boolean): Promise<void> {
  await AsyncStorage.setItem(ALLOWED_KEY, String(allowed))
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
  /** Hosts that may hold a Watch row `hosts` does not describe; kept until each one confirms. */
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

let writes: Promise<unknown> = Promise.resolve()

// One writer at a time: concurrent hosts would otherwise overwrite each other's entries.
function mutate(change: (stored: Stored | null) => Stored | null): Promise<void> {
  const next = writes.then(async () => {
    const changed = change(await load())
    if (changed) {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(changed))
    }
  })
  writes = next.catch(() => {})
  return next
}

/** A new Watch key (a re-paired or new Watch) queues every host enrolled for the old one. */
export function rememberWatchKey(watchPublicKeyB64: string): Promise<void> {
  return mutate((stored) =>
    stored?.watchPublicKeyB64 === watchPublicKeyB64
      ? null
      : {
          watchPublicKeyB64,
          hosts: {},
          revoking: [...new Set([...(stored?.revoking ?? []), ...Object.keys(stored?.hosts ?? {})])]
        }
  )
}

const WITHDRAW_RETRY_MS = 10 * 60_000
const withdrawRetryAt = new Map<string, number>()

async function withdrawWatchFromHost(hostId: string, client: RpcClient): Promise<void> {
  // A host that cannot withdraw (older build, refusal) is not asked again on every round.
  if (Date.now() < (withdrawRetryAt.get(hostId) ?? 0)) {
    return
  }
  // Forgotten before asking: if the reply is lost the row may be gone, so turning on enrolls afresh.
  await mutate((latest) => {
    if (!latest) {
      return null
    }
    const { [hostId]: _dropped, ...hosts } = latest.hosts
    return { ...latest, hosts, revoking: [...new Set([...(latest.revoking ?? []), hostId])] }
  })
  const reply = await pairingUnenrollWatch.request(client).catch(() => null)
  if (!reply) {
    return
  }
  let withdrawn = false
  try {
    withdrawn = Boolean(pairingUnenrollWatch.interpret(reply))
  } catch {
    withdrawn = false
  }
  if (!withdrawn) {
    withdrawRetryAt.set(hostId, Date.now() + WITHDRAW_RETRY_MS)
    return
  }
  withdrawRetryAt.delete(hostId)
  await mutate((latest) =>
    latest ? { ...latest, revoking: latest.revoking?.filter((id) => id !== hostId) } : null
  )
}

async function syncWatchOnHost(hostId: string, client: RpcClient): Promise<void> {
  const stored = await load()
  if (!stored) {
    return
  }
  if (!(await loadWatchDirectAllowed())) {
    if (stored.hosts[hostId] || stored.revoking?.includes(hostId)) {
      await withdrawWatchFromHost(hostId, client)
    }
    return
  }
  if (stored.hosts[hostId]) {
    return
  }
  // Queued before asking: a row made by a lost reply, or kept after the setting goes off, is still withdrawn.
  await mutate((latest) =>
    latest ? { ...latest, revoking: [...new Set([...(latest.revoking ?? []), hostId])] } : null
  )
  const reply = await pairingEnrollWatch
    .request(client, { watchPublicKeyB64: stored.watchPublicKeyB64, watchLabel: 'Apple Watch' })
    .catch(() => null)
  const result = reply ? pairingEnrollWatch.interpret(reply) : null
  if (!result || !(await loadWatchDirectAllowed())) {
    return
  }
  await mutate((latest) =>
    latest?.watchPublicKeyB64 === stored.watchPublicKeyB64
      ? {
          ...latest,
          hosts: {
            ...latest.hosts,
            [hostId]: { watchId: result.watchId, hostPublicKeyB64: result.hostPublicKeyB64 }
          },
          revoking: latest.revoking?.filter((id) => id !== hostId)
        }
      : null
  )
}

const hostQueues = new Map<string, Promise<void>>()
const waitingClients = new Map<string, RpcClient>()

/** Brings one connected host in line with the setting: enrolled while on, withdrawn once off. */
export function enrollWatchOnHost(hostId: string, client: RpcClient): Promise<void> {
  const running = hostQueues.get(hostId) ?? Promise.resolve()
  // One waiting round per host, on its newest connection: a stalled host must not grow a backlog.
  if (waitingClients.has(hostId)) {
    waitingClients.set(hostId, client)
    return running
  }
  waitingClients.set(hostId, client)
  // After the request in flight, so a round started by a toggle sees what that request left.
  const next = running
    .then(() => {
      const latest = waitingClients.get(hostId) ?? client
      waitingClients.delete(hostId)
      return syncWatchOnHost(hostId, latest)
    })
    .catch(() => {})
  hostQueues.set(hostId, next)
  return next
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
