import { expect, it } from 'vitest'
import { resolveMobileFloorClientId, terminalInputSourceForClient } from './terminal-input-delivery'

// The phone's background notification reply sends this client (mobile notificationReplyTerminalClient).
const HEADLESS_REPLY_CLIENT = { id: 'orca-cli', type: 'desktop' } as const

it('admits the paired headless reply as programmatic input without claiming a mobile subscriber', () => {
  expect(
    terminalInputSourceForClient(HEADLESS_REPLY_CLIENT, {
      kind: 'paired-device',
      deviceId: 'paired-phone'
    })
  ).toBe('programmatic')
  expect(resolveMobileFloorClientId(null, HEADLESS_REPLY_CLIENT)).toBeNull()
  expect(terminalInputSourceForClient(HEADLESS_REPLY_CLIENT)).toBe('desktop')
})
