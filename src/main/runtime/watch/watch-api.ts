// The four Watch methods. Mutations go through the same RPC handlers the phone uses
// (`agentSession.*`, `terminal.send`) so they keep every guard: prompt revision compare-and-set,
// runtime fence, terminal write locks.
import { randomUUID } from 'node:crypto'
import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session-mutation-envelope'
import type { RuntimeWorktreePsSummary } from '../../../shared/runtime-worktree-contracts'
import type {
  WatchOneshotMethod,
  WatchRespondParams,
  WatchSendParams,
  WatchStopParams
} from '../../../shared/watch-oneshot-protocol'
import type { WatchDeviceEntry } from './watch-device-registry'
import { WatchOneshotError } from './watch-oneshot-handler'
import {
  buildWatchSnapshot,
  pendingPromptFor,
  runningTurnId,
  type WatchStructuredSessionView
} from './watch-snapshot'

const MAX_MESSAGE_CHARS = 4_000

export type WatchRpcResult = { ok: true; result: unknown } | { ok: false; message: string }

export type WatchApiPort = {
  hostName: () => string
  listWorktrees: () => Promise<readonly RuntimeWorktreePsSummary[]>
  listStructuredSessions: () => Promise<WatchStructuredSessionView[]>
  terminalHandleForPaneKey: (paneKey: string) => string | null
  /** In-process RPC call attributed to the Watch (`watch:<id>` caller key). */
  rpc: (method: string, params: unknown, watch: WatchDeviceEntry) => Promise<WatchRpcResult>
  now?: () => number
}

function record(params: unknown): Record<string, unknown> {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new WatchOneshotError('bad_request', 'Missing params')
  }
  return params as Record<string, unknown>
}

function stringField(params: Record<string, unknown>, key: string, max = 256): string {
  const value = params[key]
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new WatchOneshotError('bad_request', `Invalid ${key}`)
  }
  return value
}

function positiveInt(params: Record<string, unknown>, key: string): number {
  const value = params[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new WatchOneshotError('bad_request', `Invalid ${key}`)
  }
  return value
}

type AgentRef = { kind: 'session'; sessionId: string } | { kind: 'pane'; paneKey: string }

function parseAgentId(agentId: string): AgentRef {
  if (agentId.startsWith('session:')) {
    return { kind: 'session', sessionId: agentId.slice('session:'.length) }
  }
  if (agentId.startsWith('pane:')) {
    return { kind: 'pane', paneKey: agentId.slice('pane:'.length) }
  }
  throw new WatchOneshotError('bad_request', 'Invalid agentId')
}

/** Structured mutation results carry a refusal instead of throwing; both mean "not applied". */
function requireAccepted(result: WatchRpcResult, staleCode: 'stale_prompt' | 'not_found'): unknown {
  if (!result.ok) {
    throw new WatchOneshotError(staleCode, result.message)
  }
  const value = result.result as { ok?: boolean; refusal?: { code?: string; message?: string } }
  if (value && value.ok === false) {
    throw new WatchOneshotError(
      staleCode,
      value.refusal?.message ?? value.refusal?.code ?? 'Refused'
    )
  }
  return result.result
}

export class WatchApi {
  constructor(private readonly port: WatchApiPort) {}

  dispatch = async (
    method: WatchOneshotMethod,
    params: unknown,
    watch: WatchDeviceEntry
  ): Promise<unknown> => {
    switch (method) {
      case 'watch.snapshot':
        return this.snapshot()
      case 'watch.respond':
        return this.respond(this.parseRespond(params), watch)
      case 'watch.send': {
        const fields = record(params)
        return this.send(
          {
            agentId: stringField(fields, 'agentId'),
            text: stringField(fields, 'text', MAX_MESSAGE_CHARS)
          },
          watch
        )
      }
      case 'watch.stop':
        return this.stop({ agentId: stringField(record(params), 'agentId') }, watch)
    }
  }

  async snapshot() {
    const [worktrees, sessions] = await Promise.all([
      this.port.listWorktrees(),
      this.port.listStructuredSessions()
    ])
    return buildWatchSnapshot({
      hostName: this.port.hostName(),
      now: (this.port.now ?? Date.now)(),
      worktrees,
      sessions
    })
  }

  private parseRespond(params: unknown): WatchRespondParams {
    const fields = record(params)
    return {
      sessionId: stringField(fields, 'sessionId'),
      itemId: stringField(fields, 'itemId'),
      expectedRevision: positiveInt(fields, 'expectedRevision'),
      expectedFence: positiveInt(fields, 'expectedFence'),
      optionId: stringField(fields, 'optionId')
    }
  }

  private async session(sessionId: string): Promise<WatchStructuredSessionView> {
    const view = (await this.port.listStructuredSessions()).find(
      (candidate) => candidate.sessionId === sessionId
    )
    if (!view || view.fence === null) {
      throw new WatchOneshotError('not_found', 'Session is not open on this host')
    }
    return view
  }

  async respond(params: WatchRespondParams, watch: WatchDeviceEntry) {
    const view = await this.session(params.sessionId)
    const prompt = pendingPromptFor(view)
    // Why: the host's own compare-and-set is authoritative; this early check only names the kind
    // and turns "someone already answered" into a clean stale_prompt before any mutation.
    if (!prompt || prompt.itemId !== params.itemId || prompt.revision !== params.expectedRevision) {
      throw new WatchOneshotError('stale_prompt', 'This request was already answered')
    }
    const fields = {
      itemId: params.itemId,
      expectedRevision: params.expectedRevision,
      optionId: params.optionId
    }
    const result = await this.port.rpc(
      prompt.kind === 'approval'
        ? 'agentSession.respondToApproval'
        : 'agentSession.respondToQuestion',
      {
        envelope: this.envelope(
          params.sessionId,
          params.expectedFence,
          `agentSession.respondTo:${prompt.kind}`,
          fields
        ),
        ...fields
      },
      watch
    )
    return requireAccepted(result, 'stale_prompt')
  }

  async send(params: WatchSendParams, watch: WatchDeviceEntry) {
    const target = parseAgentId(params.agentId)
    if (target.kind === 'session') {
      const view = await this.session(target.sessionId)
      const body = { kind: 'message', role: 'user', blocks: [{ type: 'text', text: params.text }] }
      const result = await this.port.rpc(
        'agentSession.send',
        {
          envelope: this.envelope(view.sessionId, view.fence!, 'agentSession.send', { body }),
          body
        },
        watch
      )
      return requireAccepted(result, 'not_found')
    }
    return this.terminalSend(
      target.paneKey,
      { text: params.text, enter: true, agentPrompt: true },
      watch
    )
  }

  async stop(params: WatchStopParams, watch: WatchDeviceEntry) {
    const target = parseAgentId(params.agentId)
    if (target.kind === 'session') {
      const view = await this.session(target.sessionId)
      const turnId = runningTurnId(view.items)
      if (!turnId) {
        throw new WatchOneshotError('stale_prompt', 'Nothing is running')
      }
      const result = await this.port.rpc(
        'agentSession.cancel',
        {
          envelope: this.envelope(view.sessionId, view.fence!, 'agentSession.cancel', { turnId }),
          turnId
        },
        watch
      )
      return requireAccepted(result, 'stale_prompt')
    }
    return this.terminalSend(target.paneKey, { interrupt: true }, watch)
  }

  private async terminalSend(
    paneKey: string,
    action: Record<string, unknown>,
    watch: WatchDeviceEntry
  ) {
    const terminal = this.port.terminalHandleForPaneKey(paneKey)
    if (!terminal) {
      throw new WatchOneshotError('not_found', 'Agent terminal is gone')
    }
    const result = await this.port.rpc(
      'terminal.send',
      // Why: 'desktop' keeps the Watch out of the phone's mobile-floor presence lock; it has no viewport to own.
      { terminal, ...action, client: { id: `watch:${watch.watchId}`, type: 'desktop' } },
      watch
    )
    const value = requireAccepted(result, 'not_found') as { send?: { accepted?: boolean } }
    if (value?.send?.accepted === false) {
      throw new WatchOneshotError('stale_prompt', 'The terminal did not accept input')
    }
    return { accepted: true }
  }

  private envelope(
    sessionId: string,
    fence: number,
    method: string,
    fields: Record<string, unknown>
  ) {
    return {
      sessionId,
      clientOperationId: randomUUID(),
      expectedRuntimeFence: fence,
      payloadFingerprint: computeAgentSessionPayloadFingerprint({ method, sessionId, fields })
    }
  }
}
