# Run {{project.name}} locally

Developers and agents follow these steps. The developer agent runs the app before each commit and checks the change in it.
Screenshots and logs go in the pull request description. Never commit them.

## Commands

- Install: {{run.install}}
- Start: {{run.start}}
- Test: {{run.test}}

{{#if platform.web}}
## Web

1. Install the dependencies: {{run.install}}
2. Start the app: {{run.start}}
3. Open the local address that the start command prints (for example http://localhost:3000).
4. Check the changed screens. Take screenshots of them for the pull request.

{{/if}}
{{#if platform.backend}}
## Backend or service

1. Start the service: {{run.start}}
2. Send a real request to the changed endpoint, for example with `curl -i http://localhost:<port>/<path>`.
3. Keep the request, the response and the test log for the pull request. Mask them first: `sleekadd proof mask`.

{{/if}}
{{#if platform.android}}
## Android

1. List the emulators: `emulator -list-avds`. Start one: `emulator -avd <name>`.
2. Wait until it is ready: `adb wait-for-device`.
3. Build the app, then install it: `adb install -r <path/to/app-debug.apk>`.
4. Start the app on the emulator and open the changed screen.
5. Take a screenshot: `adb exec-out screencap -p > screen.png`. Attach it to the pull request. Do not commit it.

{{/if}}
{{#if platform.ios}}
## iOS

1. List the simulators: `xcrun simctl list devices`. Boot one: `xcrun simctl boot "<device name>"`.
2. Build the app for the simulator with Xcode or `xcodebuild`.
3. Install it: `xcrun simctl install booted <path/to/App.app>`. Start it: `xcrun simctl launch booted <bundle id>`.
4. Open the changed screen.
5. Take a screenshot: `xcrun simctl io booted screenshot screen.png`. Attach it to the pull request. Do not commit it.

{{/if}}
{{#if platform.none}}
## General

No web, backend or mobile platform was detected. Use the start command above, and change this file when the project grows.

{{/if}}
