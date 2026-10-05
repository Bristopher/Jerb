# Modo-Build-Desktop.ps1
# Builds a Modo-branded Windows desktop client locally (no GitHub Actions / S3 / signing).
#
# The desktop app is a thin Electron shell that loads the remote instance URL
# (fluxer_desktop/src/common/Constants.ts -> STABLE_APP_URL = https://modo.bigweld.duckdns.org),
# so the in-app name/logo/theme come from your server's instance branding config. This script only
# controls OS-level branding: the .exe name, the installer, and the taskbar icon.
#
# It mirrors what .github/workflows/build-desktop.yaml + tools/ci `build-desktop` do for Windows,
# but drives Velopack (vpk) directly so we can stamp Modo branding (the Rust CI step hardcodes
# "Fluxer"). Branding is injected via MODO_* env vars that electron-builder.config.cjs reads.
#
# Usage (from the Pre-Self-Hosting repo root):
#   .\scripts\Modo-Build-Desktop.ps1                       # full build, x64 (needs LLVM/clang for native addons)
#   .\scripts\Modo-Build-Desktop.ps1 -SkipNative           # fast build, skips Rust native addons (no voice/screenshare)
#   .\scripts\Modo-Build-Desktop.ps1 -Arch arm64 -Version 0.1.0
#
# Output: fluxer_desktop\dist-electron\velopack-windows-<arch>\Modo-<version>-win-<arch>.exe  (the Setup.exe)

[CmdletBinding()]
param(
    [ValidateSet('x64', 'arm64')]
    [string]$Arch = 'x64',
    [ValidateSet('stable', 'canary')]
    [string]$Channel = 'stable',
    [string]$Version = '0.1.0',
    [string]$ProductName = 'Modo',
    [string]$AppId = 'app.modo',
    [string]$PackId = 'modo_desktop',
    [switch]$SkipNative
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$desktopDir = Join-Path $repoRoot 'fluxer_desktop'
if (-not (Test-Path $desktopDir)) { throw "fluxer_desktop not found at $desktopDir" }
Set-Location $desktopDir

Write-Host "==> Modo desktop build: product='$ProductName' arch=$Arch channel=$Channel version=$Version skipNative=$SkipNative" -ForegroundColor Cyan

# --- Branding + build env (electron-builder.config.cjs reads the MODO_* vars) ---
$env:MODO_PRODUCT_NAME = $ProductName
$env:MODO_APP_ID = $AppId
$env:MODO_COPYRIGHT = "Copyright (c) 2026 Modo (a self-hosted Fluxer instance)"
$env:BUILD_CHANNEL = $Channel
$env:ELECTRON_ARCH = $Arch
$env:NODE_ENV = 'production'
$env:FLUXER_DESKTOP_PRODUCTION = 'true'
$env:VERSION = $Version
$env:BUILD_VERSION = $Version
$env:PUBLIC_BUILD_VERSION = $Version
$env:RELEASE_CHANNEL = $Channel
$env:PUBLIC_RELEASE_CHANNEL = $Channel
# Let the .NET 8-targeted vpk tool run on a newer (9.x) runtime if that's all that's installed.
$env:DOTNET_ROLL_FORWARD = 'Major'
if ($SkipNative) {
    $env:FLUXER_SKIP_NATIVE = 'true'
    Write-Host "    (native Rust addons skipped: voice/webrtc, clipboard, toasts, global keybinds won't be bundled)" -ForegroundColor Yellow
} else {
    Remove-Item Env:\FLUXER_SKIP_NATIVE -ErrorAction SilentlyContinue
    # Build the Windows screen/window capture module. Without this the build produces the 'default'
    # variant where desktop screen share is compiled out and fails at runtime with
    # "Native screen capture unavailable (disabled-by-launch)". Setting the build variant makes
    # scripts/build.mjs compile @fluxer/win-game-capture and electron-builder package + verify its
    # native artifacts. (Pass -SkipNative for a fast smoke build without it.)
    $env:FLUXER_DESKTOP_BUILD_VARIANT = 'windows-game-capture'
    $env:FLUXER_WINDOWS_GAME_CAPTURE_MODULE_ENABLED = 'true'
    Write-Host "    (screen capture enabled: building @fluxer/win-game-capture native module)" -ForegroundColor DarkGray
    # winget installs LLVM here but doesn't refresh the current shell's PATH; wire it up so the
    # native Rust addons (bindgen/clang) can find it.
    $llvmBin = 'C:\Program Files\LLVM\bin'
    if ((Test-Path $llvmBin) -and ($env:PATH -notlike "*$llvmBin*")) {
        $env:PATH = "$llvmBin;$env:PATH"
        $env:LIBCLANG_PATH = $llvmBin
    }
    $clang = (Get-Command clang -ErrorAction SilentlyContinue)
    if (-not $clang) {
        throw "clang/LLVM not found on PATH. Native addons need it. Install LLVM (winget install LLVM.LLVM) and reopen the shell, or run with -SkipNative for a quick build."
    }
}

function Assert-LastExit($what) {
    if ($LASTEXITCODE -ne 0) { throw "$what failed with exit code $LASTEXITCODE" }
}

# Make sure clang/LLVM is reachable for the native Rust addons (winget installs here but doesn't
# refresh the current shell's PATH).
if (-not $SkipNative) {
    $llvmBin = 'C:\Program Files\LLVM\bin'
    if ((Test-Path $llvmBin) -and ($env:PATH -notlike "*$llvmBin*")) {
        $env:PATH = "$llvmBin;$env:PATH"
    }
    if (Test-Path $llvmBin) { $env:LIBCLANG_PATH = $llvmBin }
}

# --- 1. Install workspace deps ---
Write-Host "==> pnpm install --frozen-lockfile" -ForegroundColor Cyan
pnpm install --frozen-lockfile
Assert-LastExit 'pnpm install'

# --- 2. Stamp version into package.json ---
Write-Host "==> pnpm version $Version" -ForegroundColor Cyan
pnpm version $Version --no-git-tag-version --allow-same-version | Out-Null

# --- 3. Build main/preload (+ native addons unless skipped) via scripts/build.mjs ---
Write-Host "==> pnpm build (electron main/preload + native addons)" -ForegroundColor Cyan
pnpm build
Assert-LastExit 'pnpm build'

# --- 4. electron-builder: produce the unpacked app dir (dist-electron\win-unpacked\<Product>.exe) ---
Write-Host "==> electron-builder --win --$Arch" -ForegroundColor Cyan
pnpm exec electron-builder --config electron-builder.config.cjs --win "--$Arch"
Assert-LastExit 'electron-builder'

$mainExe = "$ProductName.exe"
$packDir = if ($Arch -eq 'arm64') { 'dist-electron\win-arm64-unpacked' } else { 'dist-electron\win-unpacked' }
if (-not (Test-Path (Join-Path $packDir $mainExe))) {
    # Fall back to the generic unpacked dir.
    if (Test-Path (Join-Path 'dist-electron\win-unpacked' $mainExe)) { $packDir = 'dist-electron\win-unpacked' }
    else { throw "Unpacked app with $mainExe not found under dist-electron. electron-builder may have failed." }
}
Write-Host "    unpacked app: $packDir ($mainExe)" -ForegroundColor DarkGray

# --- 5. Ensure the Velopack CLI (vpk) is available ---
$vpk = Join-Path $desktopDir '.velopack\vpk.exe'
if (-not (Test-Path $vpk)) {
    Write-Host "==> installing Velopack CLI (vpk 0.0.1298) into .velopack" -ForegroundColor Cyan
    dotnet tool install --tool-path .velopack vpk --version 0.0.1298
}
if (-not (Test-Path $vpk)) { throw "vpk not found at $vpk after install" }

# --- 6. Package the installer with Velopack ---
$runtime = if ($Arch -eq 'arm64') { 'win-arm64' } else { 'win-x64' }
$outputDir = "dist-electron\velopack-windows-$Arch"
Remove-Item -Recurse -Force $outputDir -ErrorAction SilentlyContinue
$icon = "build_resources/icons-stable/icon.ico"
if ($Channel -eq 'canary') { $icon = "build_resources/icons-canary/icon.ico" }

Write-Host "==> vpk pack (Velopack installer)" -ForegroundColor Cyan
& $vpk --yes pack `
    --packId $PackId `
    --packVersion $Version `
    --packDir $packDir `
    --mainExe $mainExe `
    --packTitle $ProductName `
    --packAuthors "Modo" `
    --shortcuts "Desktop,StartMenu" `
    --runtime $runtime `
    --icon $icon `
    --outputDir $outputDir `
    --delta BestSpeed
if ($LASTEXITCODE -ne 0) { throw "vpk pack failed with exit code $LASTEXITCODE" }

# Rename the Setup.exe to a descriptive name (matches the CI naming scheme).
$setup = Get-ChildItem -Path $outputDir -Filter '*-Setup.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
$desiredName = "$ProductName-$Version-win-$Arch.exe"
if ($setup) {
    Move-Item -Force $setup.FullName (Join-Path $outputDir $desiredName)
}

Write-Host ""
Write-Host "==> DONE. Installer + update payload in: $desktopDir\$outputDir" -ForegroundColor Green
Get-ChildItem -Path $outputDir | Select-Object Name, @{N='SizeMB';E={[math]::Round($_.Length/1MB,1)}} | Format-Table -AutoSize
Write-Host "Upload these to your GitHub release (the in-app 'Download Modo' button points at"
Write-Host "github.com/Bristopher/Modo/releases/latest):" -ForegroundColor DarkGray
Write-Host "  - $desiredName            (the installer users download)"
Write-Host "  - *-full.nupkg, RELEASES, releases.win.json   (needed for in-app auto-update)"
