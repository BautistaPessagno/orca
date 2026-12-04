// Hands the Apple Watch a child credential per paired host over WatchConnectivity (no new QR).
// The phone keeps no copy of the Watch token: it enrolls once per app session, which rotates it.
import {
  addWatchRequestListener,
  getWatchSessionState,
  sendWatchRefreshHint,
  updateWatchCredentials
} from '@orca/expo-watch-connectivity'
import type { RpcClient } from '../transport/rpc-client'
import type { HostProfile } from '../transport/types'

export type WatchHostCredential = {
  hostId: string
  name: string
  watchId: string
  token: string
  hostPublicKeyB64: string
  /** http(s) origins of the host's mobile listener; the Watch posts to `/v1/watch/oneshot`. */
  lanUrls: string[]
  relay: { cellUrl: string; relayHostId: string } | null
}

export type WatchCredentialContext = { v: 1; issuedAt: number; hosts: WatchHostCredential[] }

type EnrollResult = { watchId: string; token: string; hostPublicKeyB64: string }

const enrolledThisSession = new Map<string, WatchHostCredential>()
const inFlight = new Map<string, Promise<void>>()

/** ws(s)://host:port → http(s)://host:port; anything else (relay URLs, junk) is dropped. */
export function lanOriginForEndpoint(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return null
    }
    return `${parsed.protocol === 'wss:' ? 'https:' : 'http:'}//${parsed.host}`
  } catch {
    return null
  }
}

export function buildWatchHostCredential(
  host: HostProfile,
  enrolled: EnrollResult
): WatchHostCredential {
  const candidates = [
    ...(host.endpoints ?? []).filter((endpoint) => endpoint.kind !== 'relay').map((e) => e.url),
    host.endpoint
  ]
  const lanUrls = [...new Set(candidates.map(lanOriginForEndpoint).filter((url) => url !== null))]
  return {
    hostId: host.id,
    name: host.name,
    watchId: enrolled.watchId,
    token: enrolled.token,
    hostPublicKeyB64: enrolled.hostPublicKeyB64,
    lanUrls,
    relay: host.relay ? { cellUrl: host.relay.cellUrl, relayHostId: host.relay.relayHostId } : null
  }
}

function parseEnrollResult(value: unknown): EnrollResult | null {
  const result = value as Partial<EnrollResult> | null
  return result &&
    typeof result.watchId === 'string' &&
    typeof result.token === 'string' &&
    typeof result.hostPublicKeyB64 === 'string'
    ? (result as EnrollResult)
    : null
}

async function publishContext(now: number): Promise<void> {
  const context: WatchCredentialContext = {
    v: 1,
    issuedAt: now,
    // Why: applicationContext replaces, so every send carries every host enrolled this session.
    hosts: [...enrolledThisSession.values()]
  }
  await updateWatchCredentials(JSON.stringify(context))
}

/** Enrolls the Watch under this host once per app session, when a Watch app is there to use it. */
export function syncWatchForHost(
  client: Pick<RpcClient, 'sendRequest'>,
  host: HostProfile,
  options: { force?: boolean; now?: () => number } = {}
): Promise<void> {
  const state = getWatchSessionState()
  if (!state.activated || !state.watchAppInstalled) {
    return Promise.resolve()
  }
  if (!options.force && enrolledThisSession.has(host.id)) {
    return Promise.resolve()
  }
  const running = inFlight.get(host.id)
  if (running) {
    return running
  }
  const task = (async () => {
    try {
      const response = await client.sendRequest('watch.enroll', { name: 'Apple Watch' })
      // Why: an older host has no watch.enroll; leave the Watch without this host.
      const enrolled = response.ok ? parseEnrollResult(response.result) : null
      if (!enrolled) {
        return
      }
      enrolledThisSession.set(host.id, buildWatchHostCredential(host, enrolled))
      await publishContext((options.now ?? Date.now)())
    } catch {
      // Best effort: the next connect retries.
    } finally {
      inFlight.delete(host.id)
    }
  })()
  inFlight.set(host.id, task)
  return task
}

/** The Watch asks to re-enroll after a host answered `unauthorized`. */
export function listenForWatchEnrollRequests(onRequest: (hostId: string) => void): () => void {
  const subscription = addWatchRequestListener((request) => {
    if (request.type === 'enroll-request' && typeof request.hostId === 'string') {
      enrolledThisSession.delete(request.hostId)
      onRequest(request.hostId)
    }
  })
  return () => subscription.remove()
}

/** Desktop notifications are the only push the phone gets; forward them so the Watch refreshes. */
export function forwardWatchRefreshHint(hostId: string, reason: string): void {
  sendWatchRefreshHint(JSON.stringify({ hostId, reason, at: Date.now() }))
}

export function resetWatchCredentialSyncForTests(): void {
  enrolledThisSession.clear()
  inFlight.clear()
}
