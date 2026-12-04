/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'watch-widget',
  name: 'OrcaWatchComplications',
  displayName: 'Orca',
  // Why: watchOS requires an extension's id to nest under its Watch app's id.
  bundleIdentifier: '.watch.complications',
  deploymentTarget: '10.0',
  frameworks: ['WidgetKit', 'SwiftUI'],
  colors: {
    $accent: '#64A8FF'
  },
  entitlements: {
    'com.apple.security.application-groups': [`group.${config.ios.bundleIdentifier}.watch`]
  }
})
