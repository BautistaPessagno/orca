/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'watch',
  name: 'OrcaWatch',
  displayName: 'Orca',
  bundleIdentifier: '.watch',
  icon: '../../assets/icon.png',
  deploymentTarget: '10.0',
  frameworks: ['WatchConnectivity', 'UserNotifications', 'WidgetKit', 'CryptoKit'],
  colors: {
    $accent: '#64A8FF'
  },
  entitlements: {
    // Why: the complication extension reads the last snapshot the app fetched.
    'com.apple.security.application-groups': [`group.${config.ios.bundleIdentifier}.watch`]
  }
})
