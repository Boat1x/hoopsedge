# Slide for iPhone

`mobile/ios/Slide.xcodeproj` is a runnable SwiftUI iPhone app targeting iOS 17 and
later. The first native release uses the same authenticated Slide web application
inside WebKit, with native navigation and recovery controls. NBA, NHL, NFL, UFC,
and each sport’s pick builder share one persistent website session.

The app includes:

- Native sport navigation and a sport-specific My Picks button.
- Back navigation, swipe-back, pull to refresh, account access, and native sharing.
- Loading progress, connection status, and a retry screen after failed navigation.
- Persistent sign-in and local saved picks through WebKit’s default data store.
- External article and sportsbook links opened outside the app; no wager placement.
- Production HTTPS origin restrictions. The presentation bridge only hides
  duplicated web navigation and does not access credentials or application data.

The app’s screens and data come from the deployed service, so a website release
updates the research and pick-building experience without replacing the native
binary. This is a native container, not a separate Swift implementation of the
sports models or an offline sports database. An internet connection is required
for current games, accounts, and prices. Existing local saved picks stay in the
persistent website store.

## Build and run

Open `mobile/ios/Slide.xcodeproj`, select the `Slide` scheme, and choose an iPhone
simulator. No package installation, provider secret, or signing account is needed
for the simulator.

```sh
xcodebuild -project mobile/ios/Slide.xcodeproj -scheme Slide \
  -configuration Debug -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -derivedDataPath /tmp/slide-ios-derived CODE_SIGNING_ALLOWED=NO build

xcodebuild -project mobile/ios/Slide.xcodeproj -scheme Slide \
  -configuration Debug -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -derivedDataPath /tmp/slide-ios-derived CODE_SIGNING_ALLOWED=NO test
```

The checked-in project and shared scheme are generated deterministically by
`python3 mobile/ios/scripts/generate_project.py`. Regenerate after adding Swift
files to the app. Generated build products and machine-specific settings are
ignored within `mobile/ios`.

## Local website acceptance

Start the existing web app in local demo mode, for example on port 3075. In the
Xcode scheme’s Run environment, set `SLIDE_ORIGIN=http://127.0.0.1:3075`.
Alternatively, use the same environment variable through simulator launch:

```sh
xcrun simctl install booted /tmp/slide-ios-derived/Build/Products/Debug-iphonesimulator/Slide.app
SIMCTL_CHILD_SLIDE_ORIGIN=http://127.0.0.1:3075 \
  xcrun simctl launch booted com.slidepicks.ios
```

The override exists only in Debug builds and accepts loopback origins only.
Release ignores the variable and uses `https://hoopsedge.vercel.app`. Local demo
fixtures are not proof of live data or a successful authenticated account flow.
For a dated NBA fixture, also set `SLIDE_PATH=/?d=2026-11-02`. That Debug-only
path must stay on the configured origin; Release always starts at the NBA board.

## Verification recorded November 15, 2026

- Xcode 26.6 compiled both Debug and Release simulator configurations successfully.
- Three XCTest cases passed: first-party origin restrictions, debug override
  restrictions, and correct sport/parlay routing.
- The simulator target was iPhone 17 Pro running iOS 26.5.
- Production sign-in, local NBA/NHL/NFL pages, sport navigation, the native share
  sheet, and dated NBA My Picks navigation were visually checked.
- An unavailable loopback endpoint produced the native retry screen. Restoring
  the local connection and tapping Try again loaded the real local web app.
  The temporary test relay was then stopped.

Screenshots are in `mobile/ios/evidence/`. The sports screenshots contain labeled
local demo data. Physical-device sign-in, distribution signing, and TestFlight
were not completed by this implementation.

## Distribution handoff

For a physical iPhone or TestFlight, choose the intended Apple Developer team in
Xcode and register an available bundle identifier (the source default is
`com.slidepicks.ios`). No signing identities or provisioning profiles were altered.
Archive the Release configuration, validate it, and distribute through the
intended App Store Connect account. The current copied brand icon is suitable
for the simulator; add the approved 1024-pixel App Store icon before distribution.

Review the App Store privacy answers against the actual connected website.
The privacy manifest declares account email, display name, user identifier, and
user-created content for app functionality, with no tracking. The container adds
no analytics SDK, payment SDK, or advertising identifiers. Website data collection
and App Store privacy disclosures still belong to the product owner.

WebKit’s [default website data store](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/default())
persists website state across app launches. Signing out uses the existing Slide
account flow; deleting the app removes this app’s local website data.
