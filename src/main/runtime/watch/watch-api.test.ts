import { describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session-journal-types'
import type { RuntimeWorktreePsSummary } from '../../../shared/runtime-worktree-contracts'
import { WatchApi, type WatchApiPort } from './watch-api'
import type { WatchDeviceEntry } from './watch-device-registry'
import type { WatchStructuredSessionView } from './watch-snapshot'

const WATCH: WatchDeviceEntry = {
  watchId: 'w1',
  parentDeviceId: 'phone',
  name: 'Watch',
  tokenHash: '0'.repeat(64),
  enrolledAt: 0,
  lastSeenAt: 0
}

function approval(
  revision: number,
  state: 'pending' | 'resolved' = 'pending'
): AgentJournalRenderItem {
  return {
    itemId: 'item-1',
    revision,
    sequence: 5,
    observedAt: 50,
    body: {
      kind: 'approval',
      title: 'Run pnpm test --filter auth',
      detail: null,
      options: [
        { id: 'allow', label: 'Allow' },
        { id: 'deny', label: 'Deny' }
      ],
      resolution: { state, selectedOptionId: null, resolvedBy: null, resolvedAt: null }
    }
  } as AgentJournalRenderItem
}

function session(items: AgentJournalRenderItem[]): WatchStructuredSessionView {
  return { sessionId: 's1', workspaceId: 'wt-1', agent: 'claude', fence: 7, items }
}

function worktree(agents: RuntimeWorktreePsSummary['agents']): RuntimeWorktreePsSummary {
  return {
    worktreeId: 'wt-1',
    displayName: 'hornero',
    branch: 'fix-login',
    isArchived: false,
    agents
  } as RuntimeWorktreePsSummary
}

function port(overrides: Partial<WatchApiPort> = {}): WatchApiPort {
  return {
    hostName: () => 'MacBook Pro',
    listWorktrees: async () => [],
    listStructuredSessions: async () => [session([approval(3)])],
    terminalHandleForPaneKey: () => 'term-1',
    rpc: vi.fn(async () => ({ ok: true as const, result: { ok: true, value: {} } })),
    now: () => 100,
    ...overrides
  }
}

describe('WatchApi', () => {
  it('answers through respondToApproval with the revision and fence the Watch saw', async () => {
    const deps = port()
    await new WatchApi(deps).respond(
      {
        sessionId: 's1',
        itemId: 'item-1',
        expectedRevision: 3,
        expectedFence: 7,
        optionId: 'allow'
      },
      WATCH
    )

    expect(deps.rpc).toHaveBeenCalledWith(
      'agentSession.respondToApproval',
      expect.objectContaining({
        itemId: 'item-1',
        expectedRevision: 3,
        optionId: 'allow',
        envelope: expect.objectContaining({ sessionId: 's1', expectedRuntimeFence: 7 })
      }),
      WATCH
    )
  })

  it('refuses a late answer when the prompt moved on, without calling the host', async () => {
    const deps = port({ listStructuredSessions: async () => [session([approval(4)])] })

    await expect(
      new WatchApi(deps).respond(
        {
          sessionId: 's1',
          itemId: 'item-1',
          expectedRevision: 3,
          expectedFence: 7,
          optionId: 'allow'
        },
        WATCH
      )
    ).rejects.toMatchObject({ code: 'stale_prompt' })
    expect(deps.rpc).not.toHaveBeenCalled()
  })

  it('reports a host-side compare-and-set refusal as stale_prompt', async () => {
    const deps = port({
      rpc: async () => ({
        ok: true,
        result: { ok: false, refusal: { code: 'agent_session_prompt_stale', message: 'stale' } }
      })
    })

    await expect(
      new WatchApi(deps).respond(
        {
          sessionId: 's1',
          itemId: 'item-1',
          expectedRevision: 3,
          expectedFence: 7,
          optionId: 'deny'
        },
        WATCH
      )
    ).rejects.toMatchObject({ code: 'stale_prompt' })
  })

  it('sends a message to a terminal agent as a settled prompt with Enter', async () => {
    const deps = port()

    await new WatchApi(deps).send({ agentId: 'pane:tab-1:pane-1', text: 'run only auth' }, WATCH)

    expect(deps.rpc).toHaveBeenCalledWith(
      'terminal.send',
      expect.objectContaining({
        terminal: 'term-1',
        text: 'run only auth',
        enter: true,
        agentPrompt: true
      }),
      WATCH
    )
  })

  it('snapshots needs-you first, with the pending tool and the structured prompt', async () => {
    const deps = port({
      listWorktrees: async () => [
        worktree([
          {
            paneKey: 'p1',
            parentPaneKey: null,
            state: 'working',
            agentType: 'codex',
            prompt: 'auth v2',
            taskTitle: null,
            displayName: null,
            lastAssistantMessage: 'Migrated 14 of 20',
            toolName: null,
            toolInput: null,
            interrupted: false,
            stateStartedAt: 10,
            updatedAt: 10
          }
        ])
      ]
    })

    const snapshot = await new WatchApi(deps).snapshot()

    expect(snapshot.counts).toEqual({ needsYou: 1, working: 1, done: 0 })
    expect(snapshot.agents.map((agent) => agent.state)).toEqual(['needs-you', 'working'])
    expect(snapshot.agents[0]!.prompt).toMatchObject({ itemId: 'item-1', revision: 3, fence: 7 })
    expect(snapshot.agents[1]).toMatchObject({
      worktreeName: 'hornero',
      lastUpdate: 'Migrated 14 of 20'
    })
  })
})
