# Jerb-Test-Update.ps1
# Proves that a built jerb app updates itself: unpacks the version that Jerb-Build-Desktop.ps1 just made, offers it a
# higher version from a feed on this PC, and checks that the app finds it, downloads it and restarts into it.
#
# Usage, from the repo root, in pwsh 7:   .\scripts\Jerb-Test-Update.ps1
#
# The installed jerb is not touched and nothing goes online. The app has to run as a normal copy, so it uses the profile
# folder %APPDATA%\jerb. The test therefore refuses to run on a PC where that folder exists, and removes only its own.

[CmdletBinding()]
param([string]$WorkDir = 'dist-electron\update-test')

$ErrorActionPreference = 'Stop'
$desktopDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'fluxer_desktop'
$buildDir = Join-Path $desktopDir 'dist-electron\velopack-windows-x64'
$work = Join-Path $desktopDir $WorkDir
$profileDir = Join-Path $env:APPDATA 'jerb'
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'

if (Test-Path $profileDir) { throw "$profileDir exists: somebody uses jerb here, so this test does not run" }
if (Test-Path $work) { throw "$work exists from an earlier run, remove it first" }

$from = (Get-Content (Join-Path $buildDir 'releases.win.json') -Raw | ConvertFrom-Json).Assets[0].Version
$parts = $from.Split('.')
$to = "$($parts[0]).$($parts[1]).$([int]$parts[2] + 1)"
$app = Join-Path $work 'app'
$feedRoot = Join-Path $work 'feed'
$feed = Join-Path $feedRoot 'desktop\stable\win32\x64'
$exe = Join-Path $app 'current\jerb.exe'
$runBefore = (Get-Item $runKey).Property
$server = $null
$ok = $false

function Get-TestProcess { Get-CimInstance Win32_Process -Filter "Name='jerb.exe'" | Where-Object ExecutablePath -EQ $exe }

try {
    Write-Host "==> Unpacking $from and packing $to"
    New-Item -ItemType Directory -Force $app, $feed | Out-Null
    $unpack = Start-Process tar -ArgumentList '-xf', "`"$(Join-Path $buildDir 'jerb_desktop-win-Portable.zip')`"", '-C', "`"$app`"" -NoNewWindow -PassThru
    Push-Location $desktopDir
    try {
        vpk --yes pack --packId jerb_desktop --packVersion $to --packDir dist-electron\win-unpacked --mainExe jerb.exe `
            --packTitle jerb --packAuthors jerb --shortcuts None --runtime win-x64 --outputDir $feed --delta None | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'vpk pack failed' }
    }
    finally { Pop-Location }
    $unpack.WaitForExit()
    if (-not (Test-Path $exe)) { throw "$exe is missing" }

    New-Item -ItemType Directory $profileDir | Out-Null
    # Tells the app that autostart was already decided, so the test copy never adds itself to Windows' startup list.
    Set-Content (Join-Path $profileDir 'autostart-initialized-v2') '1' -NoNewline

    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    $listener.Start(); $feedPort = $listener.LocalEndpoint.Port
    $second = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    $second.Start(); $debugPort = $second.LocalEndpoint.Port
    $listener.Stop(); $second.Stop()
    $server = Start-Process uv -ArgumentList 'run', '--no-project', 'python', '-m', 'http.server', $feedPort, '--bind', '127.0.0.1', '--directory', "`"$feedRoot`"" -WindowStyle Hidden -PassThru

    Write-Host "==> Starting $from"
    $env:FLUXER_DESKTOP_PACKAGE_ORIGIN = "http://127.0.0.1:$feedPort"
    Start-Process $exe -ArgumentList "--remote-debugging-port=$debugPort"
    node (Join-Path $PSScriptRoot 'jerb-update-click.mjs') $debugPort
    if ($LASTEXITCODE -ne 0) { throw 'The app never offered the update' }

    Write-Host "==> Waiting for the restart into $to"
    $deadline = (Get-Date).AddSeconds(90)
    $installed = $from
    while ((Get-Date) -lt $deadline) {
        $marker = Join-Path $app 'current\sq.version'
        if (Test-Path $marker) { $installed = ([xml](Get-Content $marker -Raw)).package.metadata.version }
        if ($installed -eq $to -and (Get-TestProcess)) { $ok = $true; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ok) { throw "The app is still on $installed" }
    Write-Host "OK: $from updated itself to $to and started again" -ForegroundColor Green
}
finally {
    $env:FLUXER_DESKTOP_PACKAGE_ORIGIN = $null
    # The updater starts the app once more after it was closed, so look until it has stayed away for 10 seconds.
    $quietSince = Get-Date
    $giveUp = $quietSince.AddSeconds(60)
    while ((Get-Date) -lt $quietSince.AddSeconds(10) -and (Get-Date) -lt $giveUp) {
        $running = @(Get-TestProcess)
        if ($running) {
            $running | ForEach-Object { taskkill /PID $_.ProcessId /T /F 2>$null | Out-Null }
            $quietSince = Get-Date
        }
        Start-Sleep -Milliseconds 500
    }
    if (Get-TestProcess) { Write-Warning "The test copy is still open, close it by hand: $exe" }
    if ($server -and -not $server.HasExited) { taskkill /PID $server.Id /T /F 2>$null | Out-Null }
    $log = Join-Path $profileDir 'logs\main.log'
    if (Test-Path $log) { Get-Content $log | Select-String 'JerbUpdates|ShellSelfUpdate|update' | Select-Object -Last 15 }
    $added = (Get-Item $runKey).Property | Where-Object { $_ -notin $runBefore }
    if ($added) { Write-Warning "New startup entries appeared during the test: $($added -join ', ')" }
    Write-Host "Left for a look, remove when done: $work and $profileDir"
}
