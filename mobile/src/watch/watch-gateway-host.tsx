import { useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { OrcaWatchConnectivity } from '../../modules/orca-watch-connectivity/src'
import { mobileSessionRouteTarget } from '../session/mobile-session-route'
import { loadHostCatalog } from '../host-catalog/host-store'
import type { ConnectionState } from '../transport/connection/connection-state'
import { useAllHostClients } from '../transport/connection/use-all-host-clients'
import { useOpenNotificationRoute } from '../notifications/navigation/use-open-notification-route'
import { deriveHostFingerprint } from '../notifications/payload-identity/push-host-fingerprint'
import { watchUsagePaceSchema, type WatchHost } from './watch-contract'
import { watchGatewayEnabled } from './watch-gateway-availability'
import { startWatchGateway, type WatchLiveHost } from './watch-gateway-live'
import {
  enrollWatchOnHost,
  readWatchDirectHosts,
  rememberWatchKey,
  subscribeWatchDirectAllowed,
  type WatchDirectHost,
  type WatchDirectRouteSource
} from './watch-direct-enrollment'

function watchConnection(state: ConnectionState): WatchHost['connection'] {
  if (state === 'connected') {
    return 'connected'
  }
  if (state === 'disconnected' || state === 'auth-failed') {
    return 'offline'
  }
  return 'connecting'
}

function plainSnapshot(snapshot: unknown): Record<string, unknown> {
  const parsed: unknown = JSON.parse(JSON.stringify(snapshot))
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? Object.fromEntries(Object.entries(parsed))
    : {}
}

export function WatchGatewayHost() {
  const openNotificationRoute = useOpenNotificationRoute()
  const openRouteRef = useRef(openNotificationRoute)
  const usagePace = useRef<ReturnType<typeof watchUsagePaceSchema.parse> | undefined>(undefined)
  const enabled = watchGatewayEnabled(Platform.OS, OrcaWatchConnectivity)
  const [catalog, setCatalog] = useState<
    (WatchDirectRouteSource & { name: string; fingerprint?: string })[]
  >([])
  // Routes the Watch uses when its phone is out of reach; republished with every snapshot.
  const direct = useRef<WatchDirectHost[]>([])
  const clients = useAllHostClients(enabled ? catalog.map((host) => host.id) : [])
  const gatewayRef = useRef<ReturnType<typeof startWatchGateway> | null>(null)
  const catalogRef = useRef(catalog)
  const clientsRef = useRef(clients)
  useEffect(() => {
    openRouteRef.current = openNotificationRoute
    catalogRef.current = catalog
    clientsRef.current = clients
  })

  function linkedHosts(): WatchLiveHost[] {
    const linked = new Map(catalogRef.current.map((host) => [host.id, host]))
    return clientsRef.current.flatMap((entry) => {
      const host = linked.get(entry.hostId)
      return host
        ? [
            {
              hostId: entry.hostId,
              name: host.name,
              fingerprint: host.fingerprint,
              connection: watchConnection(entry.state),
              client: entry.client
            }
          ]
        : []
    })
  }

  useEffect(() => {
    if (!enabled) {
      return
    }
    let stopped = false
    let startedLoad = 0
    let appliedLoad = 0
    const load = () => {
      const loadId = ++startedLoad
      void AsyncStorage.getItem('orca:usagePaceColorThresholds')
        .then((raw) => {
          if (!stopped) {
            usagePace.current =
              raw === null ? undefined : watchUsagePaceSchema.safeParse(JSON.parse(raw)).data
          }
        })
        .catch(() => {})
      void loadHostCatalog()
        .then((hosts) => {
          if (stopped || loadId < appliedLoad) {
            return
          }
          appliedLoad = loadId
          setCatalog(
            hosts.map((host) => ({
              id: host.id,
              name: host.personalName?.trim() || host.name.trim() || host.id,
              fingerprint: deriveHostFingerprint(host.publicKeyB64) ?? undefined,
              endpoint: host.endpoint,
              ...(host.relay ? { relay: host.relay } : {})
            }))
          )
        })
        .catch(() => {})
    }
    load()
    const timer = setInterval(load, 30_000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) {
      return
    }
    const native = OrcaWatchConnectivity
    const gateway = startWatchGateway({
      push(snapshot) {
        native?.updateContext(
          plainSnapshot({
            ...snapshot,
            ...(usagePace.current ? { usagePace: usagePace.current } : {}),
            direct: direct.current
          })
        )
      },
      sendReply(replyToken, reply) {
        const usage = reply.ok && reply.snapshot && usagePace.current
        native?.sendReply(
          replyToken,
          plainSnapshot(
            usage && reply.ok && reply.snapshot
              ? { ...reply, snapshot: { ...reply.snapshot, usagePace: usage } }
              : reply
          )
        )
      },
      subscribeCommands(onCommand) {
        if (!native) {
          return () => {}
        }
        const subscription = native.addListener('onCommand', (event) => {
          // The Watch's key for direct requests; handled here so the gateway contract stays as is.
          const { command, replyToken } = event
          if (command.type === 'enroll' && typeof command.publicKey === 'string') {
            void rememberWatchKey(command.publicKey)
              .catch(() => {})
              .then(() => enrollConnectedHosts())
            native.sendReply(replyToken, { v: 1, id: command.id, ok: true })
            return
          }
          onCommand(event)
        })
        native.start()
        return () => subscription.remove()
      },
      openSession(target) {
        openRouteRef.current({
          hostId: target.hostId,
          sessionTarget: target.workspaceId
            ? mobileSessionRouteTarget({
                hostId: target.hostId,
                worktreeId: target.workspaceId,
                ...(target.paneKey ? { paneKey: target.paneKey } : {}),
                ...(target.kind === 'item' ? { botItem: target.id } : {})
              })
            : null
        })
      }
    })
    gatewayRef.current = gateway
    gateway.setHosts(linkedHosts())
    return () => {
      gateway.stop()
      gatewayRef.current = null
    }
  }, [enabled])

  function publishDirectHosts(): Promise<void> {
    return readWatchDirectHosts(catalogRef.current)
      .then((hosts) => {
        direct.current = hosts
        gatewayRef.current?.setHosts(linkedHosts())
      })
      .catch(() => {})
  }

  function enrollConnectedHosts(): void {
    const connected = clientsRef.current.filter((entry) => entry.state === 'connected')
    // Routes first: turning the setting off must not wait on a slow computer.
    void publishDirectHosts()
      .then(() =>
        Promise.all(connected.map((entry) => enrollWatchOnHost(entry.hostId, entry.client)))
      )
      .then(publishDirectHosts)
  }

  useEffect(() => {
    gatewayRef.current?.setHosts(linkedHosts())
    if (enabled) {
      enrollConnectedHosts()
    }
  }, [catalog, clients])

  useEffect(
    () => (enabled ? subscribeWatchDirectAllowed(enrollConnectedHosts) : undefined),
    [enabled]
  )

  return null
}
