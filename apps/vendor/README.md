# deligro_partner

The Deligro Partner app (shops). English only. Package
`com.ractrotech.deligro.partner`; release builds must be signed with the
`partner` alias of `deligro-release.jks` (`android/key.properties`, gitignored),
or Android refuses the update.

## Run

```powershell
cd apps/vendor
copy env\example.json env\prod.json        # then fill in the Supabase values
flutter pub get
flutter run --dart-define-from-file=env/prod.json
```

## Versions

`version: 2.2.1+6` in `pubspec.yaml` (codes used so far 3, 4, 5, 6) moves with
`Env.versionCode` and `Env.versionName` in `lib/config/env.dart`
(`test/env_version_test.dart` checks). After shipping, publish the build on the
`vendor` track in Admin → Settings.

## Keep

- `android/app/proguard-rules.pro`: without it R8 strips `shared_preferences`
  and the release app hangs on the splash.
- Brand art is PNG/JPEG only: WebP did not render in release builds.
- `assets/fonts/NotoSans-*.ttf` are used for the PDF invoices (₹ sign).

## Release build (2.2.1 onwards)

Use the script, from `apps/` (needs `env/prod.json` and `android/key.properties`):

```powershell
.\build-release.ps1 -App vendor            # add -Bundle for a Play Store .aab
```

It builds with `--obfuscate --split-debug-info` and writes to
`apps/vendor/build/release-out/`:

- `deligro-partner-<version>.apk`: arm + arm64 in one file, works on every phone. **Use
  this one** for the Admin → Settings download link and the GitHub release.
- `…-arm64-v8a.apk` / `…-armeabi-v7a.apk`: smaller files for 64-bit / old 32-bit
  phones, if you want to offer them as well.
- `…-x86_64-emulator-only.apk`: PC emulator only; never publish it.
- `symbols/`: keep it with the release (it is gitignored, under `build/`). Without
  it an obfuscated crash trace cannot be read
  (`flutter symbolize -i trace.txt -d symbols/phones/app.android-arm64.symbols`).
- `SHA256SUMS.txt`.

Every APK of one release carries the pubspec build number as its versionCode
(`force-version-code-ignoring-abi`), so a later build always updates it.
Smoke-test the release APK on a phone or the emulator before publishing.
