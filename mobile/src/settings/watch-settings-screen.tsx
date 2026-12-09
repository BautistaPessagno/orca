import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'expo-router'
import { ListRow } from '../components/list/ListGroup'
import { MobileSwitch } from '../components/controls/MobileSwitch'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { loadWatchDirectAllowed, saveWatchDirectAllowed } from '../watch/watch-direct-enrollment'
import { SettingsNote, SettingsScreen, SettingsSection } from './settings-screen-frame'

export default function WatchSettingsScreen(): React.JSX.Element {
  const t = useMobileTranslation()
  const router = useRouter()
  const [allowed, setAllowed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [turnedOff, setTurnedOff] = useState(false)
  const [failed, setFailed] = useState(false)
  const revision = useRef(0)

  useEffect(() => {
    let active = true
    void loadWatchDirectAllowed().then((value) => {
      if (active && revision.current === 0) {
        setAllowed(value)
      }
      if (active) {
        setLoaded(true)
      }
    })
    return () => {
      active = false
    }
  }, [])

  const change = (next: boolean) => {
    const mine = ++revision.current
    const previous = allowed
    setAllowed(next)
    setFailed(false)
    void saveWatchDirectAllowed(next).then(
      () => {
        if (mine === revision.current) {
          setTurnedOff(!next)
        }
      },
      () => {
        if (mine === revision.current) {
          setAllowed(previous)
          setFailed(true)
        }
      }
    )
  }

  const label = t('settings.watchSettingsScreen.answerWithoutPhone', 'Answer without iPhone')
  return (
    <SettingsScreen
      title={t('settings.watchSettingsScreen.title', 'Apple Watch')}
      onBack={() => router.back()}
    >
      <SettingsSection
        first
        footer={t(
          'settings.watchSettingsScreen.answerWithoutPhoneFooter',
          'Lets your Apple Watch answer agent prompts by reaching your computers directly when this iPhone is out of range. Always-allow still needs the iPhone or the computer.'
        )}
      >
        <ListRow
          title={label}
          accessory={
            <MobileSwitch
              accessibilityLabel={label}
              testID="watch-answer-without-phone"
              value={allowed}
              disabled={!loaded}
              onValueChange={change}
            />
          }
        />
      </SettingsSection>
      {failed ? (
        <SettingsNote error>
          {t('settings.watchSettingsScreen.saveFailed', 'Could not save this setting. Try again.')}
        </SettingsNote>
      ) : turnedOff ? (
        <SettingsNote>
          {t(
            'settings.watchSettingsScreen.turnedOffNote',
            'To revoke a Watch that was already enrolled, remove “Apple Watch” from the paired devices on each computer.'
          )}
        </SettingsNote>
      ) : null}
    </SettingsScreen>
  )
}
