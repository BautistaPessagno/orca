// Wires the Watch one-shot path to the live runtime: enrollment, the sealed handler, and the API port.
import { hostname } from 'node:os'
import type { WatchEnrollResult } from '../../../shared/watch-oneshot-protocol'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/structured-agent-session-registry'
import type { DeviceRegistry } from '../device-registry'
import type { E2EEKeypair } from '../e2ee-keypair'
import type { OrcaRuntimeService } from '../orca-runtime'
import type { RpcDispatcher } from '../rpc/dispatcher'
import { WatchApi, type WatchApiPort } from './watch-api'
import { WatchDeviceRegistry } from './watch-device-registry'
import { WatchOneshotHandler } from './watch-oneshot-handler'
import type { WatchStructuredSessionView } from './watch-snapshot'

const WORKTREE_PS_LIMIT = 500
const SESSION_TAIL_ITEMS = 60

export type RuntimeWatchService = {
  handler: WatchOneshotHandler
  registry: WatchDeviceRegistry
  enroll: (parentDeviceId: string, name: string) => WatchEnrollResult
}

function displayHostName(): string {
  return hostname().replace(/\.local$/i, '')
}

async function listStructuredSessions(): Promise<WatchStructuredSessionView[]> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return []
  }
  const views: WatchStructuredSessionView[] = []
  for (const tab of host.listSessionTabs()) {
    try {
      const history = host.history({
        sessionId: tab.sessionId,
        direction: 'tail',
        limit: SESSION_TAIL_ITEMS
      })
      views.push({
        sessionId: tab.sessionId,
        workspaceId: tab.workspaceId,
        agent: tab.agent,
        fence: history.page.fence ?? (history.ok ? null : (history.fence ?? null)),
        items: history.page.items
      })
    } catch {
      // A session evicted between list and read simply drops out of this snapshot.
    }
  }
  return views
}

export function createRuntimeWatchService(input: {
  runtime: OrcaRuntimeService
  dispatcher: RpcDispatcher
  userDataPath: string
  deviceRegistry: DeviceRegistry
  keypair: () => E2EEKeypair | null
}): RuntimeWatchService {
  const registry = new WatchDeviceRegistry(input.userDataPath, input.deviceRegistry)
  const port: WatchApiPort = {
    hostName: displayHostName,
    listWorktrees: async () => (await input.runtime.getWorktreePs(WORKTREE_PS_LIMIT)).worktrees,
    listStructuredSessions,
    terminalHandleForPaneKey: (paneKey) => input.runtime.getTerminalHandleForPaneKey(paneKey),
    rpc: async (method, params, watch) => {
      const response = await input.dispatcher.dispatch(
        { id: `watch-${Date.now().toString(36)}`, authToken: '', method, params },
        // Why: the caller key scopes the structured-session operation ledger to this Watch.
        { clientId: `watch:${watch.watchId}`, pairedDeviceId: watch.parentDeviceId }
      )
      return response.ok
        ? { ok: true, result: response.result }
        : { ok: false, message: response.error.message }
    }
  }
  const api = new WatchApi(port)
  const handler = new WatchOneshotHandler({
    keypair: input.keypair,
    authenticate: (watchId, token) => registry.authenticate(watchId, token),
    markSeen: (watchId) => registry.markSeen(watchId),
    dispatch: api.dispatch
  })
  return {
    handler,
    registry,
    enroll: (parentDeviceId, name) => {
      const keypair = input.keypair()
      if (!keypair) {
        throw new Error('pairing_identity_unavailable')
      }
      const { entry, token } = registry.enroll(parentDeviceId, name)
      return { watchId: entry.watchId, token, hostPublicKeyB64: keypair.publicKeyB64 }
    }
  }
}
