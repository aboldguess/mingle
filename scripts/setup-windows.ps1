# One-time setup for running Mingle on Windows 10/11 (Intel or AMD).
# Installs Docker Desktop, Node.js LTS, Git and cloudflared with winget, then checks everything works.
#
#   powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1            install and check
#   powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1 -Tunnel    ...then set up Cloudflare
#   powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1 -Service   ...then start Mingle at sign-in
#
# Safe to run again: anything already installed is left alone.
param([switch]$Tunnel, [switch]$Service)
$ErrorActionPreference = 'Stop'
$Repo = Split-Path -Parent $PSScriptRoot

function Step($m) { Write-Host "`n$m" -ForegroundColor White }
function Ok($m) { Write-Host "  OK  $m" -ForegroundColor Green }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  throw 'winget is missing. Install "App Installer" from the Microsoft Store, then run this again.'
}

$apps = @(
  @{ Cmd = 'docker'; Id = 'Docker.DockerDesktop'; Name = 'Docker Desktop' },
  @{ Cmd = 'node'; Id = 'OpenJS.NodeJS.LTS'; Name = 'Node.js LTS' },
  @{ Cmd = 'git'; Id = 'Git.Git'; Name = 'Git' },
  @{ Cmd = 'cloudflared'; Id = 'Cloudflare.cloudflared'; Name = 'cloudflared' }
)
Step '1. Install tools'
foreach ($a in $apps) {
  if (Get-Command $a.Cmd -ErrorAction SilentlyContinue) { Ok "$($a.Name) already installed"; continue }
  Write-Host "  Installing $($a.Name)..."
  winget install --id $a.Id -e --accept-source-agreements --accept-package-agreements
  Refresh-Path
}
Refresh-Path

Step '2. Docker'
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  $exe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path $exe) {
    Write-Host '  Starting Docker Desktop (accept its terms the first time; it may ask to restart Windows for WSL 2)...'
    Start-Process $exe
    for ($i = 0; $i -lt 100; $i++) { docker info *> $null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 3 }
  }
}
docker info *> $null
if ($LASTEXITCODE -eq 0) { Ok 'Docker is running' } else { Write-Host '  Docker is not running yet. Open Docker Desktop, then run: .\mingle doctor' }

Step 'Checking everything'
Push-Location $Repo
try {
  node scripts\mingle.mjs doctor
  if ($Tunnel) { Step 'Cloudflare tunnel'; node scripts\mingle.mjs tunnel setup }
  if ($Service) { Step 'Start at sign-in'; node scripts\mingle.mjs service install }
} finally { Pop-Location }

Step 'Next steps'
Write-Host '  .\mingle up                 start Mingle (internet by default; --lan or --localhost to narrow it)'
Write-Host '  .\mingle tunnel setup       give it an https address on your domain via Cloudflare Zero Trust'
Write-Host '  .\mingle service install    start it automatically when you sign in'
Write-Host '  Guide: docs\SELF_HOSTING.md and docs\CLOUDFLARE.md'
