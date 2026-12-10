import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isDevicePublicKeyB64 } from './device-key-proof'

export const ENROLL_WATCH_METHOD = 'pairing.enrollWatch' as const
/** The phone withdraws its Watch, e.g. when phone-free answering is turned off. */
export const UNENROLL_WATCH_METHOD = 'pairing.unenrollWatch' as const

/** The phone vouches for its Watch's Ed25519 public key; the private key never leaves the Watch. */
export const EnrollWatchParamsSchema = lazyZodSchema(() =>
  z
    .object({
      watchPublicKeyB64: z.string().refine(isDevicePublicKeyB64, 'Invalid Watch public key'),
      watchLabel: z.string().max(80).optional()
    })
    .strict()
)

export type EnrollWatchParams = z.infer<typeof EnrollWatchParamsSchema>

export type EnrollWatchResult = {
  watchId: string
  /** The host's X25519 key the Watch seals one-shot requests to. */
  hostPublicKeyB64: string
}
