import { TERMINAL_RUNTIME_CAPABILITIES } from '../../../../src/shared/terminal/runtime-policy/terminal-runtime-capabilities'
import { expect, it } from 'vitest'
import { assertNotificationReplyTerminalSupport } from './notification-reply-terminal-input'
it('refuses peers that have not advertised the commit-time composer guard', () => {
  for (const capabilities of [undefined, [], ['terminal.send-approval-guard.v1']]) {
    expect(() => assertNotificationReplyTerminalSupport(capabilities)).toThrow(
      'does not support safe notification replies'
    )
  }
  expect(() => assertNotificationReplyTerminalSupport(TERMINAL_RUNTIME_CAPABILITIES)).not.toThrow()
})
