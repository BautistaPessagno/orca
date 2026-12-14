import type { IncomingMessage, ServerResponse } from 'node:http'
import type { HttpRoute } from '../../transports/websocket/http-route'
import {
  SEALED_ONESHOT_MAX_BODY_BYTES,
  SEALED_ONESHOT_PATH
} from '../../../../../shared/remote-runtime/oneshot/sealed-oneshot-contract'
import type { SealedOneshotOutcome } from './sealed-oneshot-handler'
import { SealedOneshotRateLimit } from './sealed-oneshot-rate-limit'

function writeJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store'
  })
  response.end(payload)
}

function readBody(request: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > SEALED_ONESHOT_MAX_BODY_BYTES) {
        request.destroy()
        resolve(null)
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', () => resolve(null))
  })
}

/** `POST /v1/oneshot` on the mobile listener, for clients that cannot hold a WebSocket. */
export function createSealedOneshotHttpRoute(
  handle: (body: unknown) => Promise<SealedOneshotOutcome>
): HttpRoute {
  const limit = new SealedOneshotRateLimit()
  return (request, response) => {
    if ((request.url ?? '').split('?')[0] !== SEALED_ONESHOT_PATH) {
      return false
    }
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST')
      writeJson(response, 405, { error: 'method_not_allowed' })
      return true
    }
    if (!limit.admit(request.socket.remoteAddress)) {
      response.setHeader('Retry-After', '10')
      writeJson(response, 429, { error: 'rate_limited' })
      return true
    }
    void readBody(request).then(async (raw) => {
      let body: unknown
      try {
        body = raw ? JSON.parse(raw.toString('utf8')) : null
      } catch {
        body = null
      }
      if (body === null) {
        writeJson(response, raw ? 400 : 413, { error: raw ? 'bad_envelope' : 'too_large' })
        return
      }
      const outcome = await handle(body).catch(() => ({ status: 500, body: { error: 'internal' } }))
      writeJson(response, outcome.status, outcome.body)
    })
    return true
  }
}
