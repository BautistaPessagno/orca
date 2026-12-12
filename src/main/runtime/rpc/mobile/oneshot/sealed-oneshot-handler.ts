// One sealed request in, one sealed reply out. The LAN route and the relay forwarder both land here.
import {
  parseSealedOneshotPlainRequest,
  SealedOneshotReplayGuard
} from './sealed-oneshot-admission'
import {
  openSealedOneshotRequest,
  sealSealedOneshotResponse,
  type SealedOneshotHostKeypair
} from './sealed-oneshot-envelope'
import { parseSealedOneshotSigned, verifySealedOneshotSignature } from './sealed-oneshot-signature'

/** What a Watch may do without its phone: read sessions and prompts, and answer a prompt. */
export const SEALED_ONESHOT_METHODS: ReadonlySet<string> = new Set([
  'worktree.ps',
  'agentPrompt.listPending',
  'agentPrompt.respond'
])

const WATCH_CLIENT_PREFIX = 'watch:'

export function watchClientId(deviceId: string): string {
  return `${WATCH_CLIENT_PREFIX}${deviceId}`
}

/** True for a request that came in under a Watch key, where no user presence is proven. */
export function isWatchClient(clientId: string | undefined): boolean {
  return clientId?.startsWith(WATCH_CLIENT_PREFIX) === true
}

export type SealedOneshotSigner = { deviceId: string; watchPublicKeyB64: string }

export type SealedOneshotDispatchResult =
  | { ok: true; result: unknown }
  | { ok: false; code: string; message: string }

export type SealedOneshotDeps = {
  keypair: () => SealedOneshotHostKeypair | null
  signer: (kid: string) => SealedOneshotSigner | null
  dispatch: (
    method: string,
    params: unknown,
    signer: SealedOneshotSigner
  ) => Promise<SealedOneshotDispatchResult>
  now?: () => number
}

export type SealedOneshotOutcome = { status: number; body: unknown }

type Reply = { rid: string } & (
  | { ok: true; result: unknown }
  | { ok: false; error: { code: string; message: string } }
)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Whether a Watch may pick this option: any choice of a question, but only a one-time allow or a
 * deny of a permission. A prompt no longer listed passes, so a retry gets its recorded result;
 * the prompt service applies the same rule again to the prompt it is about to answer.
 */
function watchMayPick(params: unknown, pending: unknown): boolean {
  if (!isRecord(params) || !isRecord(pending) || !Array.isArray(pending.prompts)) {
    return false
  }
  const prompt = pending.prompts
    .filter(isRecord)
    .find((candidate) => candidate.promptId === params.promptId)
  if (!prompt) {
    return true
  }
  const options = Array.isArray(prompt.options) ? prompt.options : []
  const role = options.filter(isRecord).find((option) => option.optionId === params.optionId)?.role
  return prompt.kind === 'question'
    ? role !== undefined && role !== 'approve-always'
    : role === 'approve' || role === 'deny'
}

function refusal(rid: string, code: string, message: string): Reply {
  return { rid, ok: false, error: { code, message } }
}

export class SealedOneshotHandler {
  private readonly guard: SealedOneshotReplayGuard

  constructor(private readonly deps: SealedOneshotDeps) {
    this.guard = new SealedOneshotReplayGuard(deps.now)
  }

  async handle(body: unknown): Promise<SealedOneshotOutcome> {
    const keypair = this.deps.keypair()
    const opened = keypair ? openSealedOneshotRequest(body, keypair) : null
    // Why: without a shared key there is nothing to seal a reply with.
    if (!opened) {
      return { status: 400, body: { error: 'bad_envelope' } }
    }
    const reply = (value: Reply): SealedOneshotOutcome => ({
      status: 200,
      body: sealSealedOneshotResponse(opened.key, JSON.stringify(value))
    })
    const signed = parseSealedOneshotSigned(opened.plaintext)
    const request = signed ? parseSealedOneshotPlainRequest(signed.body) : null
    if (!signed || !request) {
      return reply(refusal('', 'bad_request', 'Malformed request'))
    }
    const signer = this.deps.signer(opened.kid)
    if (!signer || !verifySealedOneshotSignature(signer.watchPublicKeyB64, opened.epk, signed)) {
      return reply(refusal(request.rid, 'unauthorized', 'This Watch is not enrolled'))
    }
    // Why: admit only signed requests, so an unsigned flood can't fill the replay cache.
    const rejection = this.guard.admit(opened.kid, request)
    if (rejection) {
      return reply(refusal(request.rid, rejection, `Request refused: ${rejection}`))
    }
    if (!SEALED_ONESHOT_METHODS.has(request.method)) {
      return reply(refusal(request.rid, 'forbidden', `${request.method} is not available here`))
    }
    if (request.method === 'agentPrompt.respond') {
      // Why: a Watch key needs no user presence, so it may answer one prompt but not grant a standing permission.
      const pending = await this.deps.dispatch('agentPrompt.listPending', {}, signer)
      if (!pending.ok) {
        return reply(refusal(request.rid, pending.code, pending.message))
      }
      if (!watchMayPick(request.params, pending.result)) {
        return reply(
          refusal(request.rid, 'forbidden', 'That answer needs the phone or the computer')
        )
      }
    }
    const result = await this.deps.dispatch(request.method, request.params, signer)
    return reply(
      result.ok
        ? { rid: request.rid, ok: true, result: result.result }
        : refusal(request.rid, result.code, result.message)
    )
  }
}
