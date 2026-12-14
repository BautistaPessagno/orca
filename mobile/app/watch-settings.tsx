import { Platform } from 'react-native'
import { Redirect } from 'expo-router'
import { OrcaWatchConnectivity } from '../modules/orca-watch-connectivity/src'
import WatchSettingsScreen from '../src/settings/watch-settings-screen'
import { watchGatewayEnabled } from '../src/watch/watch-gateway-availability'

export default function WatchSettingsRoute(): React.JSX.Element {
  // A deep link must not show a switch that does nothing where there is no Watch.
  return watchGatewayEnabled(Platform.OS, OrcaWatchConnectivity) ? (
    <WatchSettingsScreen />
  ) : (
    <Redirect href="/settings" />
  )
}
