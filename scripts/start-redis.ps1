<#
.SYNOPSIS
    Starts Redis, the local job-queue server used during development.

.DESCRIPTION
    The backend keeps its background jobs (push notifications, session
    reminders) in Redis on 127.0.0.1:6379. Redis listens on 127.0.0.1 only, so
    it is not reachable from other computers. Press Ctrl+C to stop it; waiting
    jobs are kept in tools\redis\data and continue after a restart.

    The API also works without Redis: in-app notifications are still created,
    only push notifications and session reminders wait until Redis is back.

    Redis itself is not committed to Git. If tools\redis\redis-server.exe is
    missing, download v8.10.3 (Redis-8.10.3-Windows-x64-msys2.zip) from
    https://github.com/redis-windows/redis-windows/releases, check its SHA-256:
    af16df340525b431e9ec8dabfd625d5e7a233f82805b5418819904ea909c447f
    and extract the .exe and .dll files into tools\redis.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\start-redis.ps1
#>
$ErrorActionPreference = 'Stop'

$dir = Join-Path $PSScriptRoot '..\tools\redis'
$exe = Join-Path $dir 'redis-server.exe'
if (-not (Test-Path $exe)) {
    throw "Redis not found at $exe. See the instructions at the top of this script."
}
New-Item -ItemType Directory -Force -Path (Join-Path $dir 'data') | Out-Null

Write-Host 'Redis: 127.0.0.1:6379 (this computer only, Ctrl+C to stop)' -ForegroundColor Cyan
Push-Location $dir
try {
    # noeviction: BullMQ must never lose a queued job to memory clean-up.
    # appendonly: queued jobs survive a restart.
    & $exe --bind 127.0.0.1 --port 6379 --protected-mode yes --maxmemory-policy noeviction --appendonly yes --dir ./data
}
finally { Pop-Location }
