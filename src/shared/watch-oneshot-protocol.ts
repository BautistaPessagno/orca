// Wire contract for the Apple Watch one-shot request path. watchOS blocks WebSockets for
// non-audio apps (TN3135), so every Watch call is a single sealed HTTPS request/response.

export const WATCH_ONESHOT_VERSION = 1
export const WATCH_ONESHOT_HKDF_INFO = 'orca-watch-oneshot-v1'
export const WATCH_ONESHOT_REQUEST_AAD = 'orca-watch-oneshot-v1:req'
export const WATCH_ONESHOT_RESPONSE_AAD = 'orca-watch-oneshot-v1:res'
export const WATCH_ONESHOT_LAN_PATH = '/v1/watch/oneshot'
export const WATCH_ONESHOT_MAX_BODY_BYTES = 16 * 1024
// Why: watch and host clocks drift; wide enough for a sleepy Watch, narrow enough to bound the replay cache.
export const WATCH_ONESHOT_CLOCK_SKEW_MS = 90_000

/** Sealed request: `epk` is a fresh X25519 public key per request, `wid` names the enrolled Watch. */
export type WatchOneshotSealedRequest = {
  v: 1
  wid: string
  epk: string
  nonce: string
  ct: string
}

export type WatchOneshotSealedResponse = {
  v: 1
  nonce: string
  ct: string
}

export type WatchOneshotMethod = 'watch.snapshot' | 'watch.respond' | 'watch.send' | 'watch.stop'

export type WatchOneshotPlainRequest = {
  token: string
  ts: number
  rid: string
  method: WatchOneshotMethod
  params?: unknown
}

export type WatchOneshotErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'replayed'
  | 'clock_skew'
  | 'unknown_method'
  | 'not_found'
  | 'stale_prompt'
  | 'unsupported'
  | 'internal_error'

export type WatchOneshotPlainResponse =
  | { rid: string; ok: true; result: unknown }
  | { rid: string; ok: false; error: { code: WatchOneshotErrorCode; message: string } }

export type WatchAgentState = 'needs-you' | 'working' | 'done' | 'idle'

/** A structured-session prompt the Watch can answer race-free: the host checks fence + revision. */
export type WatchPendingPrompt = {
  sessionId: string
  itemId: string
  revision: number
  fence: number
  kind: 'approval' | 'question'
  title: string
  detail: string | null
  options: { id: string; label: string }[]
}

export type WatchAgent = {
  /** `pane:<paneKey>` for terminal agents, `session:<sessionId>` for structured sessions. */
  id: string
  worktreeId: string | null
  worktreeName: string
  agentType: string | null
  state: WatchAgentState
  title: string | null
  lastUpdate: string | null
  /** The command/tool a terminal agent is blocked on, when its hook reported one. */
  pendingTool: string | null
  stateStartedAt: number
  prompt: WatchPendingPrompt | null
}

export type WatchSnapshot = {
  hostName: string
  generatedAt: number
  counts: { needsYou: number; working: number; done: number }
  agents: WatchAgent[]
}

export type WatchRespondParams = {
  sessionId: string
  itemId: string
  expectedRevision: number
  expectedFence: number
  optionId: string
}

export type WatchSendParams = { agentId: string; text: string }
export type WatchStopParams = { agentId: string }

/** What the phone hands the Watch over WatchConnectivity after `watch.enroll`. */
export type WatchEnrollResult = {
  watchId: string
  token: string
  hostPublicKeyB64: string
}
