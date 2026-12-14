const { writeInfoPlistOnPrebuild } = require('../../plugins/watch-target-plist')

/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => {
  const bundleId = config.ios?.bundleIdentifier
  if (!bundleId) {
    throw new Error('watch target requires ios.bundleIdentifier')
  }
  const teamId = config.ios?.appleTeamId
  writeInfoPlistOnPrebuild(config, __dirname, [
    ['OrcaAppGroup', `group.${bundleId}`],
    ['WKCompanionAppBundleIdentifier', bundleId],
    ['WKRunsIndependentlyOfCompanionApp', false],
    ['CFBundleURLTypes', [{ CFBundleURLSchemes: ['orca-watch'] }]],
    // Direct requests reach a Mac's LAN listener over plain http; the payload is sealed end to end.
    ['NSAppTransportSecurity', { NSAllowsLocalNetworking: true }]
  ])
  return {
    type: 'watch',
    name: 'OrcaWatch',
    displayName: 'Orca',
    ...(config.icon ? { icon: `../../${config.icon}` } : {}),
    deploymentTarget: '10.0',
    // Companion id is <phone>.watchkitapp. A leading dot appends to the phone bundle id.
    bundleIdentifier: '.watchkitapp',
    frameworks: ['AppIntents', 'Charts', 'SwiftUI', 'WatchConnectivity', 'WatchKit', 'WidgetKit'],
    ...(teamId ? { appleTeamId: teamId } : {}),
    entitlements: {
      'com.apple.security.application-groups': [`group.${bundleId}`]
    }
  }
}
