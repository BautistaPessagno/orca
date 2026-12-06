import { ONESHOT_LIMITS } from '@orca-cloud/relay-contract'
import type { OneshotOutcome } from './oneshot-forwarder.js'

const ONESHOT_PATH = /^\/v1\/oneshot\/([A-Za-z0-9_-]{16})$/

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  })
}

/** `POST /v1/oneshot/:relayHostId`; null when the request is not for this route. */
export async function handleOneshotHttp(
  request: Request,
  forward: (relayHostId: string, body: unknown) => Promise<OneshotOutcome>
): Promise<Response | null> {
  const match = ONESHOT_PATH.exec(new URL(request.url).pathname)
  if (!match) {
    return null
  }
  if (request.method !== 'POST') {
    return json(405, { error: 'method_not_allowed' })
  }
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > ONESHOT_LIMITS.maxBodyBytes) {
    return json(413, { error: 'too_large' })
  }
  const raw = await request.arrayBuffer()
  if (raw.byteLength === 0 || raw.byteLength > ONESHOT_LIMITS.maxBodyBytes) {
    return json(raw.byteLength === 0 ? 400 : 413, { error: 'bad_body' })
  }
  let body: unknown
  try {
    body = JSON.parse(new TextDecoder().decode(raw))
  } catch {
    return json(400, { error: 'bad_body' })
  }
  const outcome = await forward(match[1]!, body)
  return json(outcome.status, outcome.body)
}
