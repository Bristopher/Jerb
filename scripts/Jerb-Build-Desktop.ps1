# Jerb-Build-Desktop.ps1
# Builds the jerb Windows desktop app on this PC: renderer, main process, native add-ons, installer and update feed.
# Nothing is uploaded or published. The packages are not signed.
#
# The name, app id, profile folder and update address live in the source (search "Self-host patch (jerb)"), not here.
#
# Usage, from the repo root, in pwsh 7:
#   .\scripts\Jerb-Build-Desktop.ps1               # version = the build time in UTC, such as 2026.1231.1419
#   .\scripts\Jerb-Build-Desktop.ps1 -SkipCheck    # leaves out the smoke test (it opens the app for a moment)
#
# Needs: pnpm, node, rustup with the wasm32-unknown-unknown target, LLVM, cmake, protoc, Git for Windows,
# and the Velopack CLI (vpk) in the same version as the "velopack" package in fluxer_desktop.
#
# Output: fluxer_desktop\dist-electron\velopack-windows-x64\

[CmdletBinding()]
param(
    [string]$Version,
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

# --- Version: the build time in UTC (year.monthday.hourminute), so every build is newer than the one before. Version
# numbers cannot start with a zero, so 09:05 on January 3 is 2027.103.905. File names show it with the zeros. ---
if (-not $Version) {
    $now = [DateTime]::UtcNow
    $Version = '{0}.{1}.{2}' -f $now.Year, ($now.Month * 100 + $now.Day), ($now.Hour * 100 + $now.Minute)
}
if ($Version -notmatch '^(\d+)\.(\d+)\.(\d+)$') { throw "Version must be plain x.y.z, got '$Version'" }
$parts = @([int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
if ($parts | Where-Object { $_ -gt 65535 }) { throw "Windows file versions allow at most 65535 per part: $Version" }
$Version = $parts -join '.'

# The Fluxer version this branch sits on. Its last part, a time of day in UTC (HHMMSS), ends the file name.
$tag = git -C $repoRoot describe --tags --abbrev=0 --match 'fluxer-desktop-stable@*'
Assert-LastExit 'git describe'
$fullName = 'jerb-{0}.{1:0000}.{2:0000}-{3:000000}' -f ($parts + [int]($tag -split '\.')[-1])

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

    Write-Step "jerb desktop $Version on $tag (stable, x64, unsigned)"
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

    # jerb's own setup and update window. The app carries it for its updates; at the end the installer is made from it.
    Write-Step 'Building the setup and update window'
    cargo build --release --locked --manifest-path (Join-Path $repoRoot 'jerb_setup\Cargo.toml') --target-dir (Join-Path $repoRoot 'jerb_setup\target')
    Assert-LastExit 'cargo build of jerb_setup'
    $setupWindow = Join-Path $repoRoot 'jerb_setup\target\release\jerb-setup.exe'
    Copy-Item $setupWindow (Join-Path $packDir 'resources\jerb-setup.exe')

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
        --splashImage build_resources/jerb-setup.gif --splashProgressColor '#b46bfa' `
        --outputDir $outputDir `
        --delta None
    Assert-LastExit 'vpk pack'

    $setup = @(Get-ChildItem $outputDir -Filter '*-Setup.exe')
    if ($setup.Count -ne 1) { throw "Expected one Setup.exe, found $($setup.Count)" }
    # PowerShell does not wait for a program that has a window, so it is started this way.
    $installer = Join-Path (Resolve-Path $outputDir) "$fullName-win-x64.exe"
    $words = '--pack', "`"$($setup[0].FullName)`"", $packId, $title, $Version, "`"$installer`""
    $pack = Start-Process $setupWindow -ArgumentList $words -Wait -PassThru
    if ($pack.ExitCode -ne 0 -or -not (Test-Path $installer)) { throw 'The installer could not be put together' }
    Remove-Item $setup[0].FullName
    foreach ($pattern in 'releases.win.json', 'RELEASES', '*-full.nupkg') {
        if (-not (Get-ChildItem $outputDir -Filter $pattern)) { throw "Velopack did not produce $pattern" }
    }

    Get-ChildItem $outputDir -File | Where-Object { $_.Name -ne 'SHA256SUMS.txt' -and $_.Name -notlike '*-Portable.zip' } |
        ForEach-Object { "$((Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower())  $($_.Name)`n" } |
        Join-String | Set-Content -NoNewline (Join-Path $outputDir 'SHA256SUMS.txt') # Unix line ends, for sha256sum -c

    Write-Step "Done in $([math]::Round(((Get-Date) - $started).TotalMinutes, 1)) minutes: $desktopDir\$outputDir"
    Get-ChildItem $outputDir -File | Select-Object Name, @{ N = 'MB'; E = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table -AutoSize
    Write-Host 'Nothing was published. A release needs all of these files except the Portable zip.'
}
finally {
    Pop-Location
}
