import { RelayOneshotRequestMessageSchema } from './relay-control-protocol'

type OneshotHandler = (body: unknown) => Promise<{ status: number; body: unknown }>

/** Answers a relay `oneshot-request` (Apple Watch); false leaves the frame to the caller. */
export function answerRelayOneshot(
  message: Record<string, unknown>,
  handle: OneshotHandler | null,
  reply: (payload: object) => void
): boolean {
  const request = RelayOneshotRequestMessageSchema.safeParse(message)
  if (!request.success) {
    return false
  }
  const { reqId, body } = request.data
  void (handle ? handle(body) : Promise.resolve({ status: 503, body: { error: 'unavailable' } }))
    .catch(() => ({ status: 500, body: { error: 'internal_error' } }))
    .then((outcome) => reply({ type: 'oneshot-response', reqId, ...outcome }))
  return true
}
