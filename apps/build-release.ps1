<#
.SYNOPSIS
  Builds the release files for one Deligro Android app (Windows PowerShell).

.DESCRIPTION
  From apps/, run for example:
      .\build-release.ps1 -App rider
      .\build-release.ps1 -App customer -Bundle

  Needs, inside apps/<app>/ (both gitignored, never commit them):
    env/prod.json            server settings (--dart-define-from-file)
    android/key.properties   release signing (the app's alias of deligro-release.jks)

  Writes to apps/<app>/build/release-out/ (or -Out):
    deligro-<name>-<version>.apk               arm + arm64 in one file. Works on every
                                               Android phone: use THIS one for the
                                               Admin -> Settings download link and
                                               the GitHub release.
    deligro-<name>-<version>-arm64-v8a.apk     smaller, 64-bit phones only (almost all phones)
    deligro-<name>-<version>-armeabi-v7a.apk   smaller, old 32-bit phones only
    deligro-<name>-<version>-x86_64-emulator-only.apk   PC emulator testing; never publish
    deligro-<name>-<version>.aab               with -Bundle: for the Play Store only
    symbols/                                   keep with the release: turns an obfuscated
                                               crash trace back into names
                                               (flutter symbolize -i trace.txt -d symbols/<build>/app.android-arm64.symbols)
    SHA256SUMS.txt

  All APKs of one release share the same Android versionCode (the pubspec build
  number). Flutter would otherwise add 1000/2000/4000 per CPU type to split APKs,
  and a later normal build (code 7) could then not update a phone holding 2006.
#>
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('customer', 'vendor', 'manager', 'rider')]
  [string]$App,
  [string]$Out = '',
  [switch]$Bundle
)
# Not 'Stop': flutter/gradle print notes on stderr, which PowerShell 5.1 would
# turn into errors. Each step checks its exit code instead.

# This PC builds on F: (C: is full). Harmless where F:\dev does not exist.
if (-not $env:GRADLE_USER_HOME -and (Test-Path 'F:\dev\gradle-home')) {
  $env:GRADLE_USER_HOME = 'F:\dev\gradle-home'
  $env:TEMP = 'F:\dev\tmp'; $env:TMP = 'F:\dev\tmp'
  $env:JAVA_TOOL_OPTIONS = '-Djava.io.tmpdir=F:\dev\tmp'
}

$names = @{ customer = 'deligro-customer'; vendor = 'deligro-partner'; manager = 'deligro-manager'; rider = 'deligro-rider' }
$dir = Join-Path $PSScriptRoot $App
Push-Location $dir
try {
  if (-not (Test-Path 'env/prod.json')) { throw "apps/$App/env/prod.json is missing: the app would open on a 'no server configuration' screen." }
  if (-not (Test-Path 'android/key.properties')) { throw "apps/$App/android/key.properties is missing: the APK would be signed with a debug key and could not update installed phones." }

  $version = ((Get-Content pubspec.yaml | Where-Object { $_ -match '^version:' }) -replace '^version:\s*', '').Trim()
  $name, $code = $version -split '\+'
  $base = "$($names[$App])-$name"
  if (-not $Out) { $Out = Join-Path $dir 'build/release-out' }
  New-Item -ItemType Directory -Force $Out | Out-Null
  $Out = (Resolve-Path $Out).Path
  Write-Host "== $App $name ($code) -> $Out"

  # build/symbols/<app> is not wiped first: when nothing changed, flutter reuses
  # its last build and writes no new symbols.
  $common = @('--release', '--obfuscate', '--dart-define-from-file=env/prod.json')
  $apkDir = 'build/app/outputs/flutter-apk'

  # 1. One APK per CPU type.
  flutter build apk @common --split-per-abi "--split-debug-info=build/symbols/$App/split" `
    --android-project-arg=force-version-code-ignoring-abi=true
  if ($LASTEXITCODE -ne 0) { throw 'split-per-abi build failed' }
  Copy-Item "$apkDir/app-arm64-v8a-release.apk" "$Out/$base-arm64-v8a.apk" -Force -ErrorAction Stop
  Copy-Item "$apkDir/app-armeabi-v7a-release.apk" "$Out/$base-armeabi-v7a.apk" -Force -ErrorAction Stop
  Copy-Item "$apkDir/app-x86_64-release.apk" "$Out/$base-x86_64-emulator-only.apk" -Force -ErrorAction Stop

  # 2. arm + arm64 in one APK: the single download link that suits every phone.
  flutter build apk @common --target-platform android-arm,android-arm64 "--split-debug-info=build/symbols/$App/phones"
  if ($LASTEXITCODE -ne 0) { throw 'phones APK build failed' }
  Copy-Item "$apkDir/app-release.apk" "$Out/$base.apk" -Force -ErrorAction Stop

  # 3. Play Store bundle (Play sends each phone only its own part).
  if ($Bundle) {
    flutter build appbundle @common "--split-debug-info=build/symbols/$App/aab"
    if ($LASTEXITCODE -ne 0) { throw 'appbundle build failed' }
    Copy-Item 'build/app/outputs/bundle/release/app-release.aab' "$Out/$base.aab" -Force -ErrorAction Stop
  }

  Remove-Item -Recurse -Force "$Out/symbols" -ErrorAction SilentlyContinue
  Copy-Item -Recurse "build/symbols/$App" "$Out/symbols" -ErrorAction Stop

  Push-Location $Out
  Get-ChildItem -File | Where-Object { $_.Extension -in '.apk', '.aab' } | Sort-Object Name | ForEach-Object {
    "$((Get-FileHash $_.Name -Algorithm SHA256).Hash.ToLower()) *$($_.Name)"
  } | Set-Content -Encoding ascii SHA256SUMS.txt
  Pop-Location

  $aapt = Get-ChildItem "$env:ANDROID_HOME/build-tools/*/aapt2.exe", "$env:LOCALAPPDATA/Android/Sdk/build-tools/*/aapt2.exe", 'F:/dev/android-sdk/build-tools/*/aapt2.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName | Select-Object -Last 1
  Get-ChildItem "$Out/*.apk" | Sort-Object Name | ForEach-Object {
    $line = if ($aapt) { (& $aapt.FullName dump badging $_.FullName | Select-String '^package:').Line } else { '' }
    $v = if ($line -match "versionCode='(\d+)' versionName='([^']+)'") { "$($Matches[2]) ($($Matches[1]))" } else { '?' }
    '{0,-58} {1,6:N1} MB  {2}' -f $_.Name, ($_.Length / 1MB), $v
  }
  Get-ChildItem "$Out/*.aab" -ErrorAction SilentlyContinue | ForEach-Object { '{0,-58} {1,6:N1} MB' -f $_.Name, ($_.Length / 1MB) }
}
finally {
  Pop-Location
}
