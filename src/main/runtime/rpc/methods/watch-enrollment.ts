import { z } from 'zod'
import { defineMethod, type RpcAnyMethod } from '../core'

const WatchEnrollParams = z.object({ name: z.string().max(80).optional() }).strict()

export const WATCH_ENROLLMENT_METHODS: readonly RpcAnyMethod[] = [
  defineMethod({
    // Why: the phone hands its Watch a child credential over WatchConnectivity, so no new QR scan.
    name: 'watch.enroll',
    params: WatchEnrollParams,
    handler: async (params, ctx) => {
      if (!ctx.watchEnrollment) {
        throw new Error('watch_enrollment_unavailable')
      }
      return ctx.watchEnrollment.enroll(params.name ?? 'Apple Watch')
    }
  })
]
