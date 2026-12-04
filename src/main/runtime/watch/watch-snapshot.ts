// Builds the Watch's one-call view of the host: terminal agents from `worktree.ps` agent rows, and
// structured (native chat) sessions with any prompt the Watch can answer race-free.
import type { AgentJournalRenderItem } from '../../../shared/agent-session-journal-types'
import type {
  RuntimeWorktreeAgentRow,
  RuntimeWorktreePsSummary
} from '../../../shared/runtime-worktree-contracts'
import type {
  WatchAgent,
  WatchAgentState,
  WatchPendingPrompt,
  WatchSnapshot
} from '../../../shared/watch-oneshot-protocol'

const MAX_TEXT = 280
const MAX_AGENTS = 40

export type WatchStructuredSessionView = {
  sessionId: string
  workspaceId: string
  agent: string
  fence: number | null
  items: AgentJournalRenderItem[]
}

function clip(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) {
    return null
  }
  return trimmed.length > MAX_TEXT ? `${trimmed.slice(0, MAX_TEXT - 1)}…` : trimmed
}

export function watchStateForAgentRow(row: RuntimeWorktreeAgentRow): WatchAgentState {
  switch (row.state) {
    case 'blocked':
    case 'waiting':
      return 'needs-you'
    case 'working':
      return 'working'
    case 'done':
      return 'done'
    default:
      return 'idle'
  }
}

function terminalAgent(
  summary: RuntimeWorktreePsSummary,
  row: RuntimeWorktreeAgentRow
): WatchAgent {
  const state = watchStateForAgentRow(row)
  return {
    id: `pane:${row.paneKey}`,
    worktreeId: summary.worktreeId,
    worktreeName: summary.displayName || summary.branch,
    agentType: row.agentType,
    state,
    title: clip(row.taskTitle ?? row.displayName ?? row.prompt),
    lastUpdate: clip(row.lastAssistantMessage),
    pendingTool: state === 'needs-you' ? clip(row.toolInput ?? row.toolName) : null,
    stateStartedAt: row.stateStartedAt,
    prompt: null
  }
}

export function pendingPromptFor(view: WatchStructuredSessionView): WatchPendingPrompt | null {
  if (view.fence === null) {
    return null
  }
  // Why: answer the newest open prompt; an older one would lose the compare-and-set anyway.
  for (let index = view.items.length - 1; index >= 0; index--) {
    const item = view.items[index]!
    const body = item.body
    if (
      (body.kind === 'approval' || body.kind === 'question') &&
      body.resolution.state === 'pending'
    ) {
      return {
        sessionId: view.sessionId,
        itemId: item.itemId,
        revision: item.revision,
        fence: view.fence,
        kind: body.kind,
        title: clip(body.kind === 'approval' ? body.title : body.question) ?? '',
        detail: body.kind === 'approval' ? clip(body.detail) : null,
        options: body.options.slice(0, 6).map((option) => ({ id: option.id, label: option.label }))
      }
    }
  }
  return null
}

/** The running root turn, which `watch.stop` cancels. */
export function runningTurnId(items: readonly AgentJournalRenderItem[]): string | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const body = items[index]!.body
    if (body.kind === 'status' && body.turnLifecycle) {
      return body.turnLifecycle.state === 'running' ? body.turnLifecycle.turnId : null
    }
  }
  return null
}

function lastAssistantText(items: readonly AgentJournalRenderItem[]): string | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const body = items[index]!.body
    if (body.kind === 'message' && body.role === 'assistant') {
      const text = body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : []))
      return clip(text.join(' '))
    }
  }
  return null
}

function structuredAgent(
  view: WatchStructuredSessionView,
  worktree: RuntimeWorktreePsSummary | undefined
): WatchAgent {
  const prompt = pendingPromptFor(view)
  const running = runningTurnId(view.items) !== null
  const newest = view.items.at(-1)
  return {
    id: `session:${view.sessionId}`,
    worktreeId: worktree?.worktreeId ?? view.workspaceId,
    worktreeName: worktree ? worktree.displayName || worktree.branch : 'Chat',
    agentType: view.agent,
    state: prompt ? 'needs-you' : running ? 'working' : 'idle',
    title: null,
    lastUpdate: lastAssistantText(view.items),
    pendingTool: null,
    stateStartedAt: newest?.observedAt ?? 0,
    prompt
  }
}

const STATE_ORDER: Record<WatchAgentState, number> = {
  'needs-you': 0,
  working: 1,
  done: 2,
  idle: 3
}

export function buildWatchSnapshot(input: {
  hostName: string
  now: number
  worktrees: readonly RuntimeWorktreePsSummary[]
  sessions: readonly WatchStructuredSessionView[]
}): WatchSnapshot {
  const worktreesById = new Map(input.worktrees.map((summary) => [summary.worktreeId, summary]))
  const agents: WatchAgent[] = []
  for (const summary of input.worktrees) {
    if (summary.isArchived) {
      continue
    }
    for (const row of summary.agents) {
      // Why: sub-agents roll up into their parent row on every other surface.
      if (row.parentPaneKey === null) {
        agents.push(terminalAgent(summary, row))
      }
    }
  }
  for (const view of input.sessions) {
    agents.push(structuredAgent(view, worktreesById.get(view.workspaceId)))
  }
  agents.sort(
    (left, right) =>
      STATE_ORDER[left.state] - STATE_ORDER[right.state] ||
      right.stateStartedAt - left.stateStartedAt
  )
  return {
    hostName: input.hostName,
    generatedAt: input.now,
    counts: {
      needsYou: agents.filter((agent) => agent.state === 'needs-you').length,
      working: agents.filter((agent) => agent.state === 'working').length,
      done: agents.filter((agent) => agent.state === 'done').length
    },
    agents: agents.filter((agent) => agent.state !== 'idle').slice(0, MAX_AGENTS)
  }
}
