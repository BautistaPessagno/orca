# Orca for Apple Watch

SwiftUI watchOS app, generated into the Xcode project by `@bacons/apple-targets` on `expo prebuild`.
The complication / Smart Stack widget lives in `../watch-widget`.

## How it talks to the Mac

watchOS blocks WebSockets for non-audio apps (TN3135), so every call is one sealed HTTPS request:
`POST <lan>/v1/watch/oneshot` on the desktop's mobile listener, and the relay's
`POST <cell>/v1/oneshot/<relayHostId>` when the Mac isn't on the same network. Both paths carry the
same sealed body (X25519 + HKDF-SHA256 + AES-256-GCM, see `OneshotCrypto.swift` and
`src/main/runtime/watch/watch-oneshot-envelope.ts`). The host applies a request id once.

The Watch never scans a QR. The iPhone calls `watch.enroll` on each paired host and hands the Watch a
child credential over WatchConnectivity (`mobile/packages/expo-watch-connectivity`). The credential
dies when the phone is unpaired from that host.

## Run it in the simulator without a phone

```sh
P=<short dir>   # Unix socket paths must stay under ~100 chars
npx tsx config/scripts/watch-dev-credentials.ts $P > creds.json   # Orca for $P must be stopped
ORCA_DEV_USER_DATA_PATH=$P pnpm dev                                # host on 127.0.0.1:6769
cd mobile && npx expo prebuild -p ios --no-install
xcodebuild -project ios/Orca.xcodeproj -target OrcaWatch -sdk watchsimulator -arch arm64 build
xcrun simctl install <watch-sim> ios/build/Debug-watchsimulator/OrcaWatch.app
SIMCTL_CHILD_ORCA_WATCH_DEV_CREDENTIALS="$(cat creds.json)" \
  SIMCTL_CHILD_ORCA_WATCH_DEV_SCREEN=approval \
  xcrun simctl launch <watch-sim> com.stably.orca.mobile.watch
```

`ORCA_WATCH_DEV_SCREEN` (`approval`, `reply`, `detail`, `notification`) opens a screen on launch;
both variables are read in Debug builds only.

## On a real Watch

Set `ios.appleTeamId` in `app.json`, prebuild, and run the `Orca` scheme on the iPhone with the
Watch paired; Xcode installs the Watch app with it. The App Group
`group.com.stably.orca.mobile.watch` must exist on that team for the complication to see data.
