# Start the NDTC electronic game (CRUDE) — on a public URL from this machine.
#   Right-click -> Run with PowerShell, or: powershell -File ndtceg\start-public.ps1
#
# This is the recommended way to run a live round for a room of people: one
# node process holds the whole market in memory, so every trade is atomic for
# free, polling costs nothing, and there is no database to fall over.
# Keep this window open; closing it stops the site.

$ErrorActionPreference = "SilentlyContinue"
$ndtc = $PSScriptRoot

# 0. Make sure the app is built.
if (-not (Test-Path (Join-Path $ndtc "..\public\ndtceg\index.html"))) {
  Write-Host "Building the app (first run only) ..."
  Push-Location $ndtc
  npm install --no-audit --no-fund
  npm run build
  Pop-Location
}

# 1. Server (port 8090) — start only if nothing is listening there yet.
$up = Test-NetConnection -ComputerName localhost -Port 8090 -InformationLevel Quiet
if (-not $up) {
  Write-Host "Starting the market on :8090 ..."
  # KV_FORCE_MEMORY keeps the round in this process, which is what you want for
  # a live room. Drop it to use the shared Upstash database instead.
  $env:KV_FORCE_MEMORY = "1"
  Start-Process -WindowStyle Hidden node -ArgumentList "serve.js" -WorkingDirectory $ndtc
  Start-Sleep -Seconds 3
} else {
  Write-Host "Market already running on :8090."
}

Write-Host ""
Write-Host "  players -> <public-url>/ndtceg/"
Write-Host "  admin   -> <public-url>/ndtceg/admin     (password 123 until you change it)"
Write-Host "  screen  -> <public-url>/ndtceg/board"
Write-Host ""

# 2. Cloudflare tunnel — prints a fresh https URL each run.
Write-Host "Opening a public tunnel (this window must stay open) ..."
Write-Host "Watch below for:  https://<something>.trycloudflare.com  - add /ndtceg/ to it."
Write-Host ""
npx --yes cloudflared tunnel --url http://localhost:8090 --no-autoupdate
