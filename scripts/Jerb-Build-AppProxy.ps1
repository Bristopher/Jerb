# Jerb-Build-AppProxy.ps1
# Builds the jerb web client image (app-proxy) from this patched source and pushes it to the Unraid
# registry. Upstream's fluxer_app_proxy/Dockerfile now builds the SPA from source inside the image
# (stage 1) and serves it from the same Rust proxy the official self-hosted image uses, so no overlay
# Dockerfile is needed: building it on our tree bakes every web patch (P1, P6, P9-P11) in.
#
# Needs Docker Desktop running, with the registry in Settings -> Docker Engine:
#     "insecure-registries": ["192.168.1.200:5024"]
#
# Usage (from the Pre-Self-Hosting repo root):
#   .\scripts\Jerb-Build-AppProxy.ps1              # build + push 192.168.1.200:5024/fluxer-app-proxy-self-hosted:jerb
#   .\scripts\Jerb-Build-AppProxy.ps1 -NoPush      # build only
#
# Deploy on Unraid: compose app-proxy image = 127.0.0.1:5024/fluxer-app-proxy-self-hosted:jerb, then
#   docker compose pull app-proxy && docker compose up -d app-proxy

[CmdletBinding()]
param(
    [string]$Registry = '192.168.1.200:5024',
    [string]$Tag = 'jerb',
    [switch]$NoPush
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$image = "$Registry/fluxer-app-proxy-self-hosted:$Tag"
$sha = (git rev-parse --short HEAD).Trim()
$version = "jerb-$sha"

Write-Host "==> docker build $image (BUILD_VERSION=$version)" -ForegroundColor Cyan
docker build `
    -f fluxer_app_proxy/Dockerfile `
    --build-arg "BUILD_VERSION=$version" `
    --build-arg "SOURCE_SHA=$sha" `
    -t $image .
if ($LASTEXITCODE -ne 0) { throw "docker build failed with exit code $LASTEXITCODE" }

if (-not $NoPush) {
    Write-Host "==> docker push $image" -ForegroundColor Cyan
    docker push $image
    if ($LASTEXITCODE -ne 0) { throw "docker push failed with exit code $LASTEXITCODE" }
}
Write-Host "==> DONE: $image" -ForegroundColor Green
