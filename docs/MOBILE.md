# Slide for iPhone

`mobile/ios/Slide.xcodeproj` is a runnable SwiftUI iPhone app targeting iOS 17 and
later. The first native release uses the same authenticated Slide web application
inside WebKit, with native navigation and recovery controls. NBA, NHL, NFL, UFC,
and each sport’s pick builder share one persistent website session.

The app includes:

- Native Home, My picks, Research, and You navigation. Home lets you choose NBA,
  NHL, NFL or UFC; the bottom bar never uses sports as its destinations.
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
For a dated NBA fixture, also set `SLIDE_PATH=/nba?d=2026-11-02`. That Debug-only
path must stay on the configured origin; Release always starts at the all-sports
Home page `/`.

## Navigation routes

Home always returns to `/` and clears the selected sport. Choosing a sport card
sets the context from the web URL: NBA `/nba`, NHL `/nhl`, NFL `/nfl`, UFC `/ufc`.
My picks and Research opened from Home show the sport chooser at `/?view=picks`
and `/?view=research`. Within a sport, they open that sport’s corresponding mode
and preserve its selected `d` or `date` query. UFC picks use `/ufc?view=results`
and UFC research uses `/quant?sport=UFC`. You opens `/you`. Account, authentication
and other global pages clear sport context, so My picks and Research return to
the sport chooser from those pages. `/quant` matches the existing web research
page's NBA/NHL/UFC support and NBA fallback for missing or unsupported queries.

The native bar derives its active state from the current URL, including WebKit
history changes made by the website. Home is highlighted on Home and ordinary
sport/game boards. Existing NBA `/picks`, `/ask`, and `/bets` pages retain NBA
context; the model picks and ask pages highlight Research. There is no implicit
NBA fallback for Home and no redundant top My picks button.

## Verification recorded November 15, 2026

- Xcode 26.6 compiled both Debug and Release simulator configurations successfully.
- Three XCTest cases passed: first-party origin restrictions, debug override
  restrictions, and Home navigation plus sport-specific picks/research routing.
  Routing assertions also cover clearing context on global pages, legacy NBA
  routes, date preservation, and the Quant page's supported-sport fallback.
- The simulator target was iPhone 17 Pro running iOS 26.5.
- The updated native Home showed four sport cards with Home, My picks, Research
  and You in the bottom bar. Tapping My picks and Research from Home displayed
  their four-sport choosers. Starting the Debug app at `/nfl?date=2026-11-15`,
  then tapping native My picks and Research, displayed the corresponding NFL
  modes and retained the selected week. Home followed by My picks returned to
  the global chooser rather than retaining NFL or assuming NBA.
- A native presentation-bridge hydration warning was reproduced in Chromium:
  the old bridge added an unexpected `data-native` attribute to the server's
  root HTML element. Removing that unnecessary assignment fixed the mismatch.
  The exact updated bridge was injected on Home, NFL picks, NFL research and
  the Home picks chooser: zero console warnings, errors or uncaught page errors.
  The updated simulator Home also showed no issue badge after relaunch.
- Production sign-in, local NBA/NHL/NFL pages, the native share sheet, and dated
  NBA My Picks navigation were visually checked before the Home navigation update.
- An unavailable loopback endpoint produced the native retry screen. Restoring
  the local connection and tapping Try again loaded the real local web app.
  The temporary test relay was then stopped.

The current Home screenshot is `mobile/ios/evidence/home-navigation.jpg`, captured
after the hydration fix using the labeled local demo. Its small Next development
indicator is normal development chrome, not an error. Earlier sport screenshots
predate the Home navigation update. The simulator's accessibility bridge did not
expose WebKit sport-card links, and coordinate clicks failed in the computer-use
tool. Native tabs were tested directly; the NFL entry used the Debug route, while
separate web acceptance covers the sport-card links. Physical-device sign-in,
distribution signing and TestFlight were not completed by this implementation.

Final build/test artifacts on the development Mac are under
`~/Library/Developer/XcodeBuildMCP/workspaces/Slide-279d0346bea4/`:

- Release build: `logs/build_sim_2026-11-15T16-44-51-777Z_pid62867_832b3317.log`.
- Three passing tests, zero failed/skipped:
  `logs/test_sim_2026-11-15T16-45-32-978Z_pid62867_431081a7.log`.
- XCTest results:
  `result-bundles/test_sim_2026-11-15T16-45-32-979Z_pid62867_68fe8812.xcresult`.

Both final runs reported zero warnings or errors. No signing setting was changed.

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
