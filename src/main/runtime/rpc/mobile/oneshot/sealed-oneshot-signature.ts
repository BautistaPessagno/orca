import { createHash } from 'node:crypto'
import { verifyDeviceProof } from '../../../../../shared/remote-runtime/pairing/device-key-proof'
import {
  isSealedOneshotObject,
  type SealedOneshotSignedRequest
} from '../../../../../shared/remote-runtime/oneshot/sealed-oneshot-contract'

export function parseSealedOneshotSigned(plaintext: string): SealedOneshotSignedRequest | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(plaintext)
  } catch {
    return null
  }
  return isSealedOneshotObject(parsed) &&
    typeof parsed.body === 'string' &&
    typeof parsed.sig === 'string'
    ? { body: parsed.body, sig: parsed.sig }
    : null
}

/** Binds the signature to this envelope's ephemeral key, so a signed body can't be resealed. */
export function sealedOneshotTranscriptHashB64(epk: Uint8Array, body: string): string {
  return createHash('sha256')
    .update(Buffer.from(epk))
    .update(Buffer.from(body, 'utf8'))
    .digest('base64')
}

export function verifySealedOneshotSignature(
  signerPublicKeyB64: string,
  epk: Uint8Array,
  signed: SealedOneshotSignedRequest
): boolean {
  return verifyDeviceProof({
    devicePublicKeyB64: signerPublicKeyB64,
    deviceProofB64: signed.sig,
    purpose: 'oneshot',
    transcriptHashB64: sealedOneshotTranscriptHashB64(epk, signed.body)
  })
}
