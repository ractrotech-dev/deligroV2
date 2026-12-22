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

  Writes to release-apk/ at the top of the repo (gitignored), or -Out. One folder
  for all four apps, sorted by the phones each file is for:
    1-all-phones-android-7-and-newer/          arm + arm64 in one file. Works on every
      deligro-<name>-<version>.apk             Android phone: use THIS one for the
                                               Admin -> Settings download link and
                                               the GitHub release.
    2-newer-64-bit-phones-android-7-and-newer/ smaller, 64-bit phones only (almost all phones)
    3-old-32-bit-phones-android-7-and-newer/   smaller, old 32-bit phones only
    4-pc-emulator-only/                        PC emulator testing; never publish
    5-play-store/                              the .aab, with -Bundle: for the Play Store only
    symbols/<app>/                             keep with the release: turns an obfuscated
                                               crash trace back into names
                                               (flutter symbolize -i trace.txt -d symbols/<app>/<build>/app.android-arm64.symbols)
    SHA256SUMS.txt, READ-ME.txt

  Only the newest build is kept: once the new files are built, this app's older
  .apk and .aab files in that folder are deleted. A failed build deletes nothing,
  and the other apps' files are never touched.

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

# Every file runs on the same Android versions (minSdk 24 = Android 7.0); the
# folders differ by processor. The build stops if minSdk no longer matches.
$minSdk = 24
$folders = @{
  phones   = '1-all-phones-android-7-and-newer'
  arm64    = '2-newer-64-bit-phones-android-7-and-newer'
  arm32    = '3-old-32-bit-phones-android-7-and-newer'
  emulator = '4-pc-emulator-only'
  store    = '5-play-store'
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
  if (-not $Out) { $Out = Join-Path (Split-Path $PSScriptRoot -Parent) 'release-apk' }
  New-Item -ItemType Directory -Force $Out | Out-Null
  $Out = (Resolve-Path $Out).Path
  Write-Host "== $App $name ($code) -> $Out"

  # build/symbols/<app> is not wiped first: when nothing changed, flutter reuses
  # its last build and writes no new symbols.
  $common = @('--release', '--obfuscate', '--dart-define-from-file=env/prod.json')
  $apkDir = 'build/app/outputs/flutter-apk'

  # New files wait here until every build has passed.
  $new = 'build/release-new'
  Remove-Item -Recurse -Force $new -ErrorAction SilentlyContinue
  $folders.Values | ForEach-Object { New-Item -ItemType Directory -Force "$new/$_" | Out-Null }

  # 1. One APK per CPU type.
  flutter build apk @common --split-per-abi "--split-debug-info=build/symbols/$App/split" `
    --android-project-arg=force-version-code-ignoring-abi=true
  if ($LASTEXITCODE -ne 0) { throw 'split-per-abi build failed' }
  Copy-Item "$apkDir/app-arm64-v8a-release.apk" "$new/$($folders.arm64)/$base-arm64-v8a.apk" -Force -ErrorAction Stop
  Copy-Item "$apkDir/app-armeabi-v7a-release.apk" "$new/$($folders.arm32)/$base-armeabi-v7a.apk" -Force -ErrorAction Stop
  Copy-Item "$apkDir/app-x86_64-release.apk" "$new/$($folders.emulator)/$base-x86_64-emulator-only.apk" -Force -ErrorAction Stop

  # 2. arm + arm64 in one APK: the single download link that suits every phone.
  flutter build apk @common --target-platform android-arm,android-arm64 "--split-debug-info=build/symbols/$App/phones"
  if ($LASTEXITCODE -ne 0) { throw 'phones APK build failed' }
  Copy-Item "$apkDir/app-release.apk" "$new/$($folders.phones)/$base.apk" -Force -ErrorAction Stop

  # 3. Play Store bundle (Play sends each phone only its own part).
  if ($Bundle) {
    flutter build appbundle @common "--split-debug-info=build/symbols/$App/aab"
    if ($LASTEXITCODE -ne 0) { throw 'appbundle build failed' }
    Copy-Item 'build/app/outputs/bundle/release/app-release.aab' "$new/$($folders.store)/$base.aab" -Force -ErrorAction Stop
  }

  $aapt = Get-ChildItem "$env:ANDROID_HOME/build-tools/*/aapt2.exe", "$env:LOCALAPPDATA/Android/Sdk/build-tools/*/aapt2.exe", 'F:/dev/android-sdk/build-tools/*/aapt2.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName | Select-Object -Last 1
  if ($aapt) {
    Get-ChildItem $new -Recurse -Filter *.apk | ForEach-Object {
      $sdk = (& $aapt.FullName dump badging $_.FullName | Select-String "^(minSdkVersion|sdkVersion):'(\d+)'").Matches[0].Groups[2].Value
      if ($sdk -ne "$minSdk") { throw "$($_.Name) needs Android SDK $sdk, not $minSdk`: update `$minSdk and the folder names in this script." }
    }
  }

  # 4. Everything is built: delete this app's older files, then move the new ones in.
  $old = @(Get-ChildItem $Out -Recurse -File | Where-Object { $_.Extension -in '.apk', '.aab' -and $_.Name -like "$($names[$App])-*" })
  foreach ($f in $old) { Write-Host "deleting old $($f.Name)"; Remove-Item -Force $f.FullName -ErrorAction Stop }
  foreach ($f in Get-ChildItem $new -Recurse -File) {
    $to = Join-Path $Out $f.Directory.Name
    New-Item -ItemType Directory -Force $to | Out-Null
    Move-Item $f.FullName $to -Force -ErrorAction Stop
  }
  Remove-Item -Recurse -Force $new -ErrorAction SilentlyContinue

  # One symbols folder per app, holding only what this run built.
  Remove-Item -Recurse -Force "$Out/symbols/$App" -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force "$Out/symbols/$App" | Out-Null
  foreach ($k in @('split', 'phones') + $(if ($Bundle) { 'aab' })) {
    Copy-Item -Recurse "build/symbols/$App/$k" "$Out/symbols/$App/$k" -ErrorAction Stop
  }

  $files = Get-ChildItem $Out -Recurse -File | Where-Object { $_.Extension -in '.apk', '.aab' } | Sort-Object FullName
  $sums = $files | ForEach-Object {
    "$((Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower()) *$($_.Directory.Name)/$($_.Name)"
  }
  [IO.File]::WriteAllText("$Out/SHA256SUMS.txt", ($sums -join "`n") + "`n")
  Copy-Item "$PSScriptRoot/release-apk-readme.txt" "$Out/READ-ME.txt" -Force

  $files | ForEach-Object {
    $line = if ($aapt -and $_.Extension -eq '.apk') { (& $aapt.FullName dump badging $_.FullName | Select-String '^package:').Line } else { '' }
    $v = if ($line -match "versionCode='(\d+)' versionName='([^']+)'") { "$($Matches[2]) ($($Matches[1]))" } else { '' }
    '{0,-42} {1,-50} {2,6:N1} MB  {3}' -f $_.Directory.Name, $_.Name, ($_.Length / 1MB), $v
  }
}
finally {
  Pop-Location
}
