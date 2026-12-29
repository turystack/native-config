<div align="center">
  <a href="https://tury.dev"><img src="https://tury.dev/logo.svg" alt="Turystack" width="88" height="88" /></a>
  <h1>@turystack/native-config</h1>
  <p>The tooling of a project's iPhone and Android apps, from one config file.</p>
  <p>
    <a href="https://www.npmjs.com/package/@turystack/native-config"><img src="https://img.shields.io/npm/v/@turystack/native-config" alt="npm version" /></a>
    <a href="https://github.com/turystack/native-config/actions/workflows/build.yml"><img src="https://github.com/turystack/native-config/actions/workflows/build.yml/badge.svg?branch=main" alt="Build" /></a>
    <a href="https://github.com/turystack/native-config/actions/workflows/tests.yml"><img src="https://github.com/turystack/native-config/actions/workflows/tests.yml/badge.svg?branch=main" alt="Tests" /></a>
    <a href="https://github.com/turystack/native-config/actions/workflows/typecheck.yml"><img src="https://github.com/turystack/native-config/actions/workflows/typecheck.yml/badge.svg?branch=main" alt="Typecheck and lint" /></a>
    <a href="https://github.com/turystack/native-config/actions/workflows/tests.yml"><img src="https://img.shields.io/badge/coverage-%E2%89%A585%25%20per%20file-brightgreen" alt="Coverage of at least 85% in every file" /></a>
    <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript" /></a>
    <a href="https://github.com/turystack/native-config/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></a>
  </p>
  <p>
    <a href="https://tury.dev/libs/native-config">Documentation</a> ·
    <a href="https://www.npmjs.com/package/@turystack/native-config">npm</a> ·
    <a href="https://github.com/turystack/native-config/issues">Issues</a>
  </p>
</div>

## What it solves

- **One file says it all:** names, identifiers, colours and packages of every app.
- **No Xcode project by hand:** it is generated, and a check fails when it drifts.
- **One drawing, every icon:** the icon and the launch image of both systems.
- **A phone reaches your machine:** a gateway answers the local app on the network.
- **A release leaves nothing behind:** its environment is removed after the build.

## Installation

```bash
pnpm add -D @turystack/native-config @turystack/native-molda @turystack/native-i18n
```

Node 22.18 or later: it reads the TypeScript config with no build. iOS needs Xcode, Android the Android SDK.

## Example

```ts
// native.config.ts, at the project's root: every path starts from here
import { defineNativeConfig } from '@turystack/native-config'
import { pluginKotlin } from '@turystack/native-molda/kotlin'
import { pluginSwift } from '@turystack/native-molda/swift'

export default defineNativeConfig({
  apps: {
    customer: {                                    // apps/customer/ios · apps/customer/android
      displayName: 'Acme',
      identifier: 'com.acme.customer',             // .local, .stg… outside the stores
      ios: { name: 'CustomerApp' },
      android: { activity: 'com.acme.customer.CustomerActivity' },
      icon: { source: 'packages/brand/mark.svg', background: '#101114' },
    },
  },
  version: '1.0.0',
  languages: ['en', 'pt-BR'],
  settingsPrefix: 'ACME',
  ios: {
    team: 'ABCDE12345',
    packages: {                                    // the Swift packages every app links
      'node_modules/@turystack/native-ui/ios': ['NativeUI'],
      'packages/mobile-ui/ios/MobileUI': ['MobileUI'],
    },
  },
  android: { folder: 'packages/mobile-ui/android' },   // the root of the Gradle build
  variables: [
    { name: 'API_URL', setting: 'ACME_API_URL', address: true, purpose: 'the address of the API' },
  ],
  clients: [
    {
      input: { path: 'apps/api/openapi/customer.json' },
      output: { path: 'packages/mobile-ui/ios/Api' },
      plugins: [pluginSwift({ module: 'CustomerApi', facade: 'CustomerClient', output: '.' })],
    },
    {
      input: { path: 'apps/api/openapi/customer.json' },
      output: { path: 'packages/mobile-ui/android/api/src/generated' },
      plugins: [pluginKotlin({ packageName: 'com.acme.api', facade: 'CustomerClient', output: '.' })],
    },
  ],
  texts: {
    tables: [
      { source: 'apps/customer/texts', ios: 'apps/customer/ios/CustomerApp/Localizable.xcstrings' },
    ],
  },
})
```

```bash
native-config generate
native-config check
native-config run   --app customer --platform ios
native-config build --app customer --platform android --environment prd
```

## Commands

| Command | What it does |
|---|---|
| `generate` | writes the Xcode projects and schemes, the icons, the clients of the API, the texts and the project's own `files` |
| `check` | writes nothing: exits 1 when a generated file is out of date, naming it. For the pipeline |
| `env` | leaves an environment ready, to open the app in Xcode or Android Studio |
| `build` | the `.ipa`, or the `.aab` (`--format apk` for an apk). It sends nothing to a store |
| `run` | opens the gateway, installs the local app and opens it; then native-reviewer's server, when the project has it |
| `test` | the unit tests: on a simulator for iOS (`--device`), with no device for Android |
| `gateway` | answers the local apps on its own, for an app opened in Xcode or Android Studio |

`--app` is a name in `apps`, `--platform` is `ios` or `android`, `--environment` one of `environments` (`local` and
`prd` by default). `local` is the debug build; every other one is the build a store takes. `--config` reads another
file, whose folder is the root.

## The folders of an app

`generate` writes `apps/<app>/ios/<Name>.xcodeproj` with two targets, the app and its unit tests. The code is in
`apps/<app>/ios/<Name>` and `apps/<app>/ios/<Name>Tests`, folders Xcode keeps in step: a new file needs no change of
the project. Beside them, by hand: `<Name>-Info.plist` and `<Name>.entitlements`. The Android app is the Gradle module
`:<app>`, whose outputs are read from `apps/<app>/android/build/outputs`, or from `android.outputs(app)`.

## The environment

A value reaches the app by three steps: the root's `.env` (the shell wins), the `variables` of the config, and the file
the build reads — `apps/<app>/ios/Environment.xcconfig`, or `environment.properties` in the Gradle root. **Both stay out
of git.** A variable has the `name` it is read by, the `setting` the app's code knows, and the `purpose` the command
prints when it is missing: the build goes on without it.

The command adds `<PREFIX>_ENVIRONMENT`, `<PREFIX>_BUNDLE_SUFFIX` and `<PREFIX>_BUILD_NUMBER`. `settings` derives the
rest:

```ts
settings: ({ environment, settings }) => ({
  ACME_AUTH_HOST: URL.parse(settings.ACME_AUTH_URL ?? '')?.hostname ?? '',
  ACME_SCHEME: environment === 'prd' ? 'acme' : `acme-${environment}`,
})
```

Android's Firebase file is `apps/<app>/android/environments/<environment>/google-services.json`: the build copies the
one of its environment, and refuses one without the app's identifier.

## The gateway

On a phone, `localhost` is the phone. On `local`, a variable with `address: true` that points at this machine becomes
the gateway's address, `http://<this machine's address>:38930`, and an address from outside stays as it is.

It forwards `/api/` to `API_URL`, a page (`GET`) to `AUTH_APP_URL`, the files of `BUCKET_NAME` to `STORAGE_ENDPOINT`
and listening to `REALTIME_EVENTS_ENDPOINT`; everything else is a 404. In a JSON answer, this machine's addresses are
changed for the gateway's, so a signed file opens on the phone.

It listens only at the machine's address on the network, so **whoever is on that network reaches your development API**
while it is open. Set `MOBILE_HOST_ADDRESS` to pick the address when the machine has several.

`apis` adds another API, such as the one of the end-to-end scenarios, chosen with `--api`:

```ts
apis: {
  development: { port: 38930 },
  e2e: { port: 38931, variables: { API_URL: 'http://localhost:4010' }, open: startProxy },
}
```

## Icons

The drawing is what is inside the `<g>` of a square `.svg`; what is outside, and the group's own `transform`, are the
web's frame. `colors` changes its colours, `scale` its size on the icon (0.62 fits the circle Android cuts) and `offset`
its height. `copies` writes the launch drawing in the packages that show it. The check compares what is seen, not the
bytes, so another machine's compression is not a difference.

## Documentation

Options, API reference and examples:

**https://tury.dev/libs/native-config**

## Current limits

- The gateway and `run` were written for macOS: the network cards are read by their names there (`en0`).
- No command publishes to a store.

## License

[MIT](https://github.com/turystack/native-config/blob/main/LICENSE) © Turystack
