<#
.SYNOPSIS
    Starts Mailpit, the local email inbox used during development.

.DESCRIPTION
    The backend sends emails (verification, password reset) to Mailpit on
    127.0.0.1:1025. Nothing is delivered to real addresses. Read them at:
        http://localhost:8025

    Mailpit listens on 127.0.0.1 only, so it is not reachable from other
    computers. Press Ctrl+C to stop it.

    Mailpit itself is not committed to Git. If tools\mailpit\mailpit.exe is
    missing, download v1.34.0 (mailpit-windows-amd64.zip) from
    https://github.com/axllent/mailpit/releases and check its SHA-256:
    8f080d41374bf22686606374a0a483c8563c1bf29ae078179792392ff8c911d7

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\start-mailpit.ps1
#>
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot '..\tools\mailpit\mailpit.exe'
if (-not (Test-Path $exe)) {
    throw "Mailpit not found at $exe. See the instructions at the top of this script."
}
Write-Host 'Mailpit inbox: http://localhost:8025   (SMTP on 127.0.0.1:1025, Ctrl+C to stop)' -ForegroundColor Cyan
& $exe --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025
