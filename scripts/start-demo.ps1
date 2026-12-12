<#
.SYNOPSIS
    Starts the SkillSphere demo: Redis (if it isn't running) and the backend on
    the separate database "skillsphere_demo".

.DESCRIPTION
    The first run creates the demo database and its students. Your .env and the
    other databases are not changed. Stop any other SkillSphere backend first:
    both use port 3000. Press Ctrl+C to stop the demo. See docs\DEMO.md.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\start-demo.ps1
#>
$ErrorActionPreference = 'Stop'

if (-not (Get-NetTCPConnection -State Listen -LocalPort 6379 -ErrorAction SilentlyContinue)) {
    $redis = Join-Path $PSScriptRoot 'start-redis.ps1'
    Start-Process powershell -ArgumentList '-ExecutionPolicy', 'Bypass', '-File', "`"$redis`""
}

Push-Location (Join-Path $PSScriptRoot '..\apps\backend')
try {
    npm run demo:seed
    if ($LASTEXITCODE -ne 0) { throw 'The demo data could not be prepared. See the message above.' }
    npm run demo:start
}
finally { Pop-Location }
