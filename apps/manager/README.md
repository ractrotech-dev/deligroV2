# Deligro Manager (Flutter)

The operations app for Deligro city managers: dashboard, orders, live
operations, vendors, riders, finance, marketing, support, reports and alerts,
within the zones and permissions an admin grants. It replaces the Capacitor
Manager shell (`mobile/`, versionCode 1) and installs as an **update** to it.

Design: [`docs/superpowers/specs/2026-10-21-manager-app-design.md`](../../docs/superpowers/specs/2026-10-21-manager-app-design.md).
Machine setup: [`docs/FLUTTER_SETUP.md`](../../docs/FLUTTER_SETUP.md).

## Run and build

```powershell
cd apps/manager
copy env\example.json env\prod.json        # then fill in the Supabase values
flutter pub get
flutter run --dart-define-from-file=env/prod.json
```

Release APKs: see *Release build* below (`apps/build-release.ps1`), not a plain
`flutter build apk`.

On this PC (C: is nearly full) set `GRADLE_USER_HOME=F:\dev\gradle-home`,
`TEMP`/`TMP=F:\dev\tmp` and `JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=F:\dev\tmp`
first.

`env/prod.json` is gitignored and holds **public** values only.

## Release build (2.2.1 onwards)

Use the script, from `apps/` (needs `env/prod.json` and `android/key.properties`):

```powershell
.\build-release.ps1 -App manager            # add -Bundle for a Play Store .aab
```

It builds with `--obfuscate --split-debug-info` and writes to `release-apk/` at the top
of the repo (gitignored), one folder for all four apps. Every file runs on Android 7.0
and newer; the folders differ by the phone's processor:

- `1-all-phones-android-7-and-newer/deligro-manager-<version>.apk`: arm + arm64 in one file,
  works on every phone. **Use this one** for the Admin → Settings download link and the
  GitHub release.
- `2-newer-64-bit-phones-…/` and `3-old-32-bit-phones-…/`: smaller files, if you want to
  offer them as well.
- `4-pc-emulator-only/`: PC emulator only; never publish it.
- `symbols/manager/`: keep it with the release. Without it an obfuscated crash trace cannot be
  read (`flutter symbolize -i trace.txt -d symbols/manager/phones/app.android-arm64.symbols`).
- `SHA256SUMS.txt`, `READ-ME.txt`.

Only the newest build is kept: when a build succeeds, this app's older APKs in that folder
are deleted. The other apps' files stay, and a failed build deletes nothing.

Every APK of one release carries the pubspec build number as its versionCode
(`force-version-code-ignoring-abi`), so a later build always updates it.
Smoke-test the release APK on a phone or the emulator before publishing.

## Rules that matter

- `applicationId` is `com.ractrotech.deligro.manager`, the Capacitor Manager
  app's, and release builds must be signed with the `manager` alias of
  `deligro-release.jks` (`android/key.properties`, gitignored) or Android
  refuses the update. Without it the release falls back to debug keys.
- `pubspec.yaml` `version` (now `2.2.1+5`; codes used so far 2, 3, 4, 5) and
  `lib/config/env.dart` `versionCode`/`versionName` move together
  (`test/env_version_test.dart` checks); publish a new build on the `manager`
  track in Admin → Settings.
- Release R8 keep rules (`android/app/proguard-rules.pro`) are required:
  without them `shared_preferences` is stripped and the app hangs on the splash.
- Brand art is PNG/JPEG only — WebP did not render in release builds.
- Every call goes through `/api/manager/*` on the website; the server decides
  zones and permissions. The app hides what it may not show, but never
  decides access.
