# Jerb-ReleaseInfo.ps1
# Prints a ready-to-paste GitHub release tag / title / notes, stamped with the Fluxer (upstream)
# commit this build is based on, so each Jerb release records which Fluxer version it tracks.
#
# Usage (from the Pre-Self-Hosting repo root):
#   .\scripts\Jerb-ReleaseInfo.ps1            # defaults to version 0.3.0
#   .\scripts\Jerb-ReleaseInfo.ps1 -Version 0.3.0

param([string]$Version = "0.3.0")

# Make sure we know the latest upstream Fluxer state.
git fetch upstream main --quiet 2>$null

# Upstream's self-host branch is now `main` (the old `refactor` was merged in). The Fluxer base is
# the merge-base of our HEAD with the fetched upstream main.
$flx = (git merge-base HEAD FETCH_HEAD 2>$null).Trim()
if (-not $flx) {
    Write-Error "Could not determine the Fluxer base commit (is the 'upstream' remote set to fluxerapp/fluxer?)."
    exit 1
}
$short = $flx.Substring(0, 10)
$jerb  = (git rev-parse --short HEAD).Trim()

Write-Host ""
Write-Host "Tag:    v$Version"                              -ForegroundColor Cyan
Write-Host "Title:  Jerb v$Version - Fluxer $short"         -ForegroundColor Cyan
Write-Host ""
Write-Host "Release notes (paste below the rest):"          -ForegroundColor Cyan
Write-Host "----------------------------------------"
Write-Host "Built on Fluxer (main) @ $short"
Write-Host "https://github.com/fluxerapp/fluxer/commit/$flx"
Write-Host ""
Write-Host "Jerb source commit: $jerb"
Write-Host "----------------------------------------"
