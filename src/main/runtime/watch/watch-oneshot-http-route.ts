// LAN route for the Watch: `POST /v1/watch/oneshot` on the existing mobile listener (port 6768).
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import {
  WATCH_ONESHOT_LAN_PATH,
  WATCH_ONESHOT_MAX_BODY_BYTES
} from '../../../shared/watch-oneshot-protocol'
import type { WatchOneshotHandler } from './watch-oneshot-handler'

/** Returns true when it owned the request; false lets the listener fall through. */
export type HttpRoute = (request: IncomingMessage, response: ServerResponse) => boolean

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
    let settled = false
    const settle = (value: Buffer | null): void => {
      if (!settled) {
        settled = true
        resolve(value)
      }
    }
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > WATCH_ONESHOT_MAX_BODY_BYTES) {
        settle(null)
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => settle(Buffer.concat(chunks)))
    request.on('error', () => settle(null))
  })
}

export function createWatchOneshotHttpRoute(handler: WatchOneshotHandler): HttpRoute {
  return (request, response) => {
    const pathname = (request.url ?? '').split('?')[0]
    if (pathname !== WATCH_ONESHOT_LAN_PATH) {
      return false
    }
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST')
      writeJson(response, 405, { error: 'method_not_allowed' })
      return true
    }
    void readBody(request).then(async (raw) => {
      if (!raw) {
        writeJson(response, 413, { error: 'too_large' })
        return
      }
      let body: unknown
      try {
        body = JSON.parse(raw.toString('utf8'))
      } catch {
        writeJson(response, 400, { error: 'bad_envelope' })
        return
      }
      try {
        const outcome = await handler.handle(body)
        writeJson(response, outcome.status, outcome.body)
      } catch {
        writeJson(response, 500, { error: 'internal_error' })
      }
    })
    return true
  }
}

/** Puts a route in front of the listener's existing handler; unmatched paths fall through or 404. */
export function withHttpRoute(
  route: HttpRoute | undefined,
  fallback: RequestListener | undefined
): RequestListener | undefined {
  if (!route) {
    return fallback
  }
  return (request, response) => {
    if (route(request, response)) {
      return
    }
    if (fallback) {
      fallback(request, response)
      return
    }
    response.writeHead(404).end()
  }
}
