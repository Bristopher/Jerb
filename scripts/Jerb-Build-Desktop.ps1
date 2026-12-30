# Jerb-Build-Desktop.ps1
# Builds the jerb Windows desktop app on this PC: renderer, main process, native add-ons, installer and update feed.
# Nothing is uploaded or published. The packages are not signed.
#
# The name, app id, profile folder and update address live in the source (search "Self-host patch (jerb)"), not here.
#
# Usage, from the repo root, in pwsh 7:
#   .\scripts\Jerb-Build-Desktop.ps1               # version = the upstream desktop tag this branch sits on
#   .\scripts\Jerb-Build-Desktop.ps1 -Rebuild 1    # second build on the same tag: adds 1 to the last number
#   .\scripts\Jerb-Build-Desktop.ps1 -SkipCheck    # leaves out the smoke test (it opens the app for a moment)
#
# Needs: pnpm, node, rustup with the wasm32-unknown-unknown target, LLVM, cmake, protoc, Git for Windows,
# and the Velopack CLI (vpk) in the same version as the "velopack" package in fluxer_desktop.
#
# Output: fluxer_desktop\dist-electron\velopack-windows-x64\

[CmdletBinding()]
param(
    [string]$Version,
    [ValidateRange(0, 99)]
    [int]$Rebuild = 0,
    [switch]$SkipInstall,
    [switch]$SkipCheck
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$desktopDir = Join-Path $repoRoot 'fluxer_desktop'
$packId = 'jerb_desktop'
$title = 'jerb'
$mainExe = 'jerb.exe'
$packDir = 'dist-electron\win-unpacked'
$outputDir = 'dist-electron\velopack-windows-x64'

function Assert-LastExit([string]$What) {
    if ($LASTEXITCODE -ne 0) { throw "$What failed with exit code $LASTEXITCODE" }
}

function Write-Step([string]$Text) {
    Write-Host "==> $(Get-Date -Format 'HH:mm:ss') $Text" -ForegroundColor Cyan
}

# --- Version: plain x.y.z, taken from the upstream tag, so the updater sees every new base as newer ---
$fromTag = -not $Version
if ($fromTag) {
    $tag = git -C $repoRoot describe --tags --abbrev=0 --match 'fluxer-desktop-stable@*'
    Assert-LastExit 'git describe'
    $Version = $tag -replace '^fluxer-desktop-stable@', ''
}
if ($Version -notmatch '^(\d+)\.(\d+)\.(\d+)$') { throw "Version must be plain x.y.z, got '$Version'" }
$parts = @([int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
if ($fromTag) {
    # Upstream's last part is the time of day (HHMMSS, up to 235959), but Windows file versions stop at 65535. Counting
    # in steps of two seconds keeps the order and fits (at most 43199).
    $time = $parts[2]
    $seconds = [math]::Floor($time / 10000) * 3600 + [math]::Floor($time % 10000 / 100) * 60 + $time % 100
    $parts[2] = [int][math]::Floor($seconds / 2)
}
$parts[2] += $Rebuild
if ($parts | Where-Object { $_ -gt 65535 }) { throw "Windows file versions allow at most 65535 per part: $($parts -join '.')" }
$Version = $parts -join '.'

# --- Environment. Upstream's scripts refuse to run when the old names are set ---
foreach ($name in 'VERSION', 'PUBLIC_BUILD_VERSION', 'PUBLIC_RELEASE_CHANNEL', 'RELEASE_CHANNEL', 'FLUXER_MODULES', 'FLUXER_SKIP_NATIVE') {
    if (Test-Path "Env:\$name") { Remove-Item "Env:\$name" }
}
$env:BUILD_CHANNEL = 'stable'
$env:BUILD_VERSION = $Version
$env:ELECTRON_ARCH = 'x64'
$env:NODE_ENV = 'production'
$env:CI = 'true'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'

# Upstream writes its package scripts for a Unix shell. pnpm runs them through Git Bash with this setting. Git's bin
# folder goes first on PATH, because the plain "bash" of Windows is WSL.
$gitBash = 'C:\Program Files\Git\bin\bash.exe'
$llvmBin = 'C:\Program Files\LLVM\bin'
foreach ($needed in $gitBash, (Join-Path $llvmBin 'libclang.dll')) {
    if (-not (Test-Path $needed)) { throw "Missing: $needed" }
}
$env:pnpm_config_script_shell = $gitBash
$env:LIBCLANG_PATH = $llvmBin
$env:PATH = "$(Split-Path $gitBash);$llvmBin;$env:PATH"

foreach ($tool in 'pnpm', 'node', 'cargo', 'cmake', 'protoc', 'vpk') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is not on PATH" }
}

$started = Get-Date
Push-Location $desktopDir
try {
    $velopack = (Get-Content package.json -Raw | ConvertFrom-Json).dependencies.velopack -replace '^[\^~]', ''
    $vpkHelp = (vpk --help | Out-String)
    if ($velopack -match '^\d' -and $vpkHelp -notmatch [regex]::Escape("Velopack CLI $velopack")) {
        throw "vpk does not match the velopack package $velopack. Run: dotnet tool update -g vpk --version $velopack"
    }

    Write-Step "jerb desktop $Version (stable, x64, unsigned)"
    if (-not $SkipInstall) {
        Write-Step 'Installing packages'
        pnpm install --frozen-lockfile
        Assert-LastExit 'pnpm install'
    }

    Write-Step 'Building renderer, main process and native add-ons'
    node scripts/build.mjs
    Assert-LastExit 'build.mjs'

    Write-Step 'Packaging the app folder'
    pnpm exec electron-builder --config electron-builder.config.cjs --win --x64
    Assert-LastExit 'electron-builder'
    $appExe = Join-Path $packDir $mainExe
    if (-not (Test-Path $appExe)) { throw "electron-builder did not produce $appExe" }

    if (-not $SkipCheck) {
        Write-Step 'Smoke test: start the packaged app with a throwaway profile'
        node scripts/release-check.mjs --app $packDir --channel stable --expect-renderer $Version --expect-source bundled --workdir dist-electron
        Assert-LastExit 'release-check'
    }

    Write-Step 'Packing the installer and the update feed'
    if (Test-Path $outputDir) { Remove-Item -Recurse -Force $outputDir }
    # No --channel: the app looks for releases.win.json. StartMenu only: jerb never adds a desktop shortcut by itself.
    vpk --yes pack `
        --packId $packId `
        --packVersion $Version `
        --packDir $packDir `
        --mainExe $mainExe `
        --packTitle $title `
        --packAuthors $title `
        --shortcuts StartMenu `
        --runtime win-x64 `
        --icon build_resources/icons-stable/icon.ico `
        --outputDir $outputDir `
        --delta None
    Assert-LastExit 'vpk pack'

    $setup = @(Get-ChildItem $outputDir -Filter '*-Setup.exe')
    if ($setup.Count -ne 1) { throw "Expected one Setup.exe, found $($setup.Count)" }
    Rename-Item $setup[0].FullName "jerb-$Version-win-x64.exe"
    foreach ($pattern in 'releases.win.json', 'RELEASES', '*-full.nupkg') {
        if (-not (Get-ChildItem $outputDir -Filter $pattern)) { throw "Velopack did not produce $pattern" }
    }

    Get-ChildItem $outputDir -File | Where-Object { $_.Name -ne 'SHA256SUMS.txt' -and $_.Name -notlike '*-Portable.zip' } |
        ForEach-Object { "$((Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower())  $($_.Name)" } |
        Set-Content (Join-Path $outputDir 'SHA256SUMS.txt')

    Write-Step "Done in $([math]::Round(((Get-Date) - $started).TotalMinutes, 1)) minutes: $desktopDir\$outputDir"
    Get-ChildItem $outputDir -File | Select-Object Name, @{ N = 'MB'; E = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table -AutoSize
    Write-Host 'Nothing was published. A release needs all of these files except the Portable zip.'
}
finally {
    Pop-Location
}
