import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'

/** True when it answered the request; false hands it to the web client. */
export type HttpRoute = (request: IncomingMessage, response: ServerResponse) => boolean

/** Puts a route in front of the listener's web client. */
export function withHttpRoute(
  route: HttpRoute | undefined,
  webClient: RequestListener
): RequestListener {
  return route
    ? (request, response) => {
        if (!route(request, response)) {
          webClient(request, response)
        }
      }
    : webClient
}
