import { parseAgentPromptId } from '../../../shared/agent-prompt/pending-agent-prompt'
import type {
  AgentPromptRespondResult,
  PendingAgentPrompt
} from '../../../shared/rpc-contract/agent-prompt-params'

export type AgentPromptDirectory = {
  list(): readonly PendingAgentPrompt[]
  /** The chat session or terminal pty is still here, even when this prompt id is not. */
  targetExists(promptId: string): boolean
  apply(
    prompt: PendingAgentPrompt,
    optionId: string,
    clientOperationId: string,
    callerKey: string
  ): Promise<AgentPromptRespondResult>
}

type LedgerEntry = {
  promptId: string
  optionId: string
  result: AgentPromptRespondResult
}

const unavailable: AgentPromptRespondResult = { ok: false, reason: 'unavailable' }
const LEDGER_LIMIT = 2_000

/**
 * One answer per caller and clientOperationId. A repeat with a different prompt or option is rejected.
 * `unavailable` is not kept: it is transient, and the chat and terminal sources refuse a second apply themselves.
 */
/** A caller with no user present may make any choice of a question, but only allow once or deny a permission. */
export function answersOnce(
  prompt: Pick<PendingAgentPrompt, 'kind'>,
  role: PendingAgentPrompt['options'][number]['role']
): boolean {
  return prompt.kind === 'question'
    ? role !== 'approve-always'
    : role === 'approve' || role === 'deny'
}

export class AgentPromptService {
  private readonly ledger = new Map<string, Promise<LedgerEntry>>()

  constructor(private readonly directory: AgentPromptDirectory) {}

  listPending(): { prompts: PendingAgentPrompt[] } {
    return { prompts: [...this.directory.list()] }
  }

  async respond(input: {
    promptId: string
    optionId: string
    clientOperationId: string
    callerKey: string
    onceOnly?: boolean
  }): Promise<AgentPromptRespondResult> {
    const key = `${input.callerKey}\0${input.clientOperationId}`
    const existing = this.ledger.get(key)
    if (existing) {
      const entry = await existing
      return entry.promptId === input.promptId && entry.optionId === input.optionId
        ? entry.result
        : { ok: false, reason: 'rejected' }
    }
    const pending = this.settle(input)
    this.ledger.set(key, pending)
    const oldest = this.ledger.keys().next()
    if (this.ledger.size > LEDGER_LIMIT && !oldest.done) {
      this.ledger.delete(oldest.value)
    }
    const { result } = await pending
    if (!result.ok && result.reason === 'unavailable' && this.ledger.get(key) === pending) {
      this.ledger.delete(key)
    }
    return result
  }

  private settle(input: {
    promptId: string
    optionId: string
    clientOperationId: string
    callerKey: string
    onceOnly?: boolean
  }): Promise<LedgerEntry> {
    return this.perform(input)
      .then((result) => ({ promptId: input.promptId, optionId: input.optionId, result }))
      .catch(() => ({ promptId: input.promptId, optionId: input.optionId, result: unavailable }))
  }

  private async perform(input: {
    promptId: string
    optionId: string
    clientOperationId: string
    callerKey: string
    onceOnly?: boolean
  }): Promise<AgentPromptRespondResult> {
    if (!parseAgentPromptId(input.promptId)) {
      return { ok: false, reason: 'not_found' }
    }
    const current = this.directory.list().find((prompt) => prompt.promptId === input.promptId)
    if (!current) {
      return {
        ok: false,
        reason: this.directory.targetExists(input.promptId) ? 'stale' : 'not_found'
      }
    }
    const option = current.options.find((candidate) => candidate.optionId === input.optionId)
    if (!option || (input.onceOnly && !answersOnce(current, option.role))) {
      return { ok: false, reason: 'rejected' }
    }
    return this.directory.apply(current, input.optionId, input.clientOperationId, input.callerKey)
  }
}
