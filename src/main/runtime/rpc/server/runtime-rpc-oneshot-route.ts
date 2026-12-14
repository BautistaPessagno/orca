import { randomUUID } from 'node:crypto'
import { createSealedOneshotHttpRoute } from '../mobile/oneshot/sealed-oneshot-http-route'
import type { HttpRoute } from '../transports/websocket/http-route'
import {
  SealedOneshotHandler,
  watchClientId,
  type SealedOneshotOutcome
} from '../mobile/oneshot/sealed-oneshot-handler'
import {
  SEALED_ONESHOT_TOTAL_LIMIT,
  SealedOneshotRateLimit
} from '../mobile/oneshot/sealed-oneshot-rate-limit'
import { findWatchSigner } from './pairing/watch-companion-devices'
import { RuntimeRpcWebSocketDispatch } from './runtime-rpc-websocket-dispatch'

/** Sealed one-shot requests from an enrolled Watch, answered with the phone's mobile permissions. */
export class RuntimeRpcOneshotRoute extends RuntimeRpcWebSocketDispatch {
  private oneshotHandler: SealedOneshotHandler | null = null
  // One upstream carries every relayed Watch, so it gets the listener's whole budget.
  private readonly relayOneshotBudget = new SealedOneshotRateLimit(
    Date.now,
    SEALED_ONESHOT_TOTAL_LIMIT
  )

  // Why: one handler for the process, so its replay cache spans listener restarts.
  protected sealedOneshot(): SealedOneshotHandler {
    this.oneshotHandler ??= new SealedOneshotHandler({
      keypair: () => this.e2eeKeypair,
      signer: (kid) =>
        // Fresh: a phone revoked on disk or by another process stops its Watch at the next request.
        this.deviceRegistry
          ? findWatchSigner(this.deviceRegistry.listDevices({ fresh: true }), kid)
          : null,
      dispatch: async (method, params, signer) => {
        const response = await this.dispatcher.dispatch(
          { id: randomUUID(), authToken: '', method, params },
          {
            clientId: watchClientId(signer.deviceId),
            pairedDeviceId: signer.deviceId,
            clientKind: 'mobile',
            callerScope: { kind: 'mobile' }
          }
        )
        return response.ok
          ? { ok: true, result: response.result }
          : { ok: false, code: response.error.code, message: response.error.message }
      }
    })
    return this.oneshotHandler
  }

  protected oneshotRoute(): HttpRoute {
    return createSealedOneshotHttpRoute((body) => this.sealedOneshot().handle(body))
  }

  // Why: relayed requests skip the LAN route and its budget, and all arrive from one upstream.
  protected relayOneshot(body: unknown): Promise<SealedOneshotOutcome> {
    return this.relayOneshotBudget.admit('relay')
      ? this.sealedOneshot().handle(body)
      : Promise.resolve({ status: 429, body: { error: 'rate_limited' } })
  }
}
