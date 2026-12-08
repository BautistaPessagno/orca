import { RelayOneshotRequestMessageSchema } from './relay-control-protocol'

type OneshotAnswer = (body: unknown) => Promise<{ status: number; body: unknown }>

export type RelayOneshotResponse = {
  type: 'oneshot-response'
  reqId: string
  status: number
  body: unknown
}

/** Answers a relay `oneshot-request` on the same control; false leaves any other frame alone. */
export function answerRelayOneshot(
  message: Record<string, unknown>,
  answer: OneshotAnswer | null,
  reply: (response: RelayOneshotResponse) => void
): boolean {
  const request = RelayOneshotRequestMessageSchema.safeParse(message)
  if (!request.success) {
    return false
  }
  const { reqId, body } = request.data
  void (answer ? answer(body) : Promise.resolve({ status: 503, body: { error: 'unavailable' } }))
    .catch(() => ({ status: 500, body: { error: 'internal' } }))
    .then((outcome) => reply({ type: 'oneshot-response', reqId, ...outcome }))
  return true
}
