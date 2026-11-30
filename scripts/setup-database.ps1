<#
.SYNOPSIS
    Creates the SkillSphere development database and its login role - safely.

.DESCRIPTION
    What this script does, step by step:
      1. Checks that the PostgreSQL server is reachable.
      2. Asks for the 'postgres' superuser password (hidden input).
      3. Creates the login role 'skillsphere' if it does not exist yet
         (you choose its password, hidden input). If it exists, it is reused.
      4. Creates the database 'skillsphere_dev' owned by that role if it does
         not exist yet. If it exists, it is reused.
      5. Connects as 'skillsphere' to prove the login works.
      6. Saves DATABASE_URL into apps\backend\.env (this file is git-ignored).

    Safety rules built into this script:
      - It NEVER drops, resets or truncates anything.
      - Passwords are never printed, logged or passed on a command line.
      - It asks before replacing an existing DATABASE_URL line.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File C:\dev\skillsphere\scripts\setup-database.ps1
#>
[CmdletBinding()]
param(
    [string]$PgBin     = 'C:\Program Files\PostgreSQL\19\bin',
    [string]$DbHost    = 'localhost',
    [int]   $Port      = 5432,
    [string]$SuperUser = 'postgres',
    [string]$AppUser   = 'skillsphere',
    [string]$Database  = 'skillsphere_dev'
)

$ErrorActionPreference = 'Stop'
$psql      = Join-Path $PgBin 'psql.exe'
$pgIsReady = Join-Path $PgBin 'pg_isready.exe'
$envFile   = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\apps\backend\.env'))
$utf8NoBom = New-Object System.Text.UTF8Encoding $false
# Send text to psql as UTF-8 (PowerShell 5.1 defaults to ASCII, which would
# corrupt passwords containing non-English characters).
$OutputEncoding = $utf8NoBom
$env:PGCLIENTENCODING = 'UTF8'

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text)   { Write-Host "    [OK] $Text" -ForegroundColor Green }
function Write-Info([string]$Text) { Write-Host "    $Text" }

function ConvertTo-PlainText([Security.SecureString]$Secure) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

# Runs SQL through psql. The SQL is sent on standard input (not the command
# line) and the password through the PGPASSWORD variable of THIS process only,
# so neither shows up in the Windows process list.
function Invoke-Psql {
    param(
        [string]$User, [string]$Password, [string]$Db, [string]$Sql,
        [switch]$Scalar, [string[]]$Redact = @()
    )
    $ErrorActionPreference = 'Continue'   # psql writes notices to stderr
    $env:PGPASSWORD = $Password
    try {
        $psqlArgs = @('-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', $DbHost, '-p', $Port, '-U', $User, '-d', $Db)
        if ($Scalar) { $psqlArgs += @('-t', '-A') }
        $out = ($Sql | & $psql @psqlArgs 2>&1 | ForEach-Object { "$_" }) -join "`n"
        $code = $LASTEXITCODE
        foreach ($secret in $Redact) { if ($secret) { $out = $out.Replace($secret, '********') } }
        if ($code -ne 0) { throw "psql failed (exit code $code): $out" }
        return $out.Trim()
    }
    finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
}

function Read-NewPassword([string]$ForUser) {
    while ($true) {
        $p1 = ConvertTo-PlainText (Read-Host "    Choose a password for '$ForUser' (min 12 characters)" -AsSecureString)
        if ($p1.Length -lt 12) { Write-Host '    Too short - please use at least 12 characters.' -ForegroundColor Yellow; continue }
        $p2 = ConvertTo-PlainText (Read-Host '    Type it again to confirm' -AsSecureString)
        if ($p1 -ne $p2) { Write-Host '    The passwords did not match - try again.' -ForegroundColor Yellow; continue }
        return $p1
    }
}

Write-Host '============================================================'
Write-Host ' SkillSphere - development database setup (non-destructive)'
Write-Host '============================================================'

# ---- 1. Server reachable? ------------------------------------------------
Write-Step "Checking PostgreSQL at ${DbHost}:$Port"
if (-not (Test-Path $psql)) { throw "psql.exe not found at '$psql'. Pass -PgBin with the correct folder." }
& $pgIsReady -h $DbHost -p $Port | Out-Null
if ($LASTEXITCODE -ne 0) { throw "PostgreSQL is not accepting connections on ${DbHost}:$Port. Is the 'postgresql-x64-19' service running?" }
Write-Ok 'Server is accepting connections.'

# ---- 2. Superuser login --------------------------------------------------
Write-Step "Signing in as the '$SuperUser' superuser"
Write-Info "This is the password you chose when you installed PostgreSQL."
$superPw = ConvertTo-PlainText (Read-Host "    Password for '$SuperUser'" -AsSecureString)
$null = Invoke-Psql -User $SuperUser -Password $superPw -Db 'postgres' -Sql 'SELECT 1;' -Scalar -Redact $superPw
Write-Ok 'Superuser login works.'

# ---- 3. Application role -------------------------------------------------
Write-Step "Login role '$AppUser'"
$roleInfo = Invoke-Psql -User $SuperUser -Password $superPw -Db 'postgres' -Scalar -Redact $superPw `
    -Sql "SELECT rolcreatedb FROM pg_roles WHERE rolname = '$AppUser';"
if (-not $roleInfo) {
    $appPw = Read-NewPassword $AppUser
    $escaped = $appPw.Replace("'", "''")
    # CREATEDB lets Prisma create its temporary "shadow" database during migrations.
    $null = Invoke-Psql -User $SuperUser -Password $superPw -Db 'postgres' -Redact @($superPw, $appPw, $escaped) `
        -Sql "CREATE ROLE `"$AppUser`" WITH LOGIN CREATEDB PASSWORD '$escaped';"
    Write-Ok "Created role '$AppUser' (LOGIN, CREATEDB)."
}
else {
    Write-Info "Role '$AppUser' already exists - reusing it (nothing changed)."
    $appPw = ConvertTo-PlainText (Read-Host "    Enter the EXISTING password for '$AppUser'" -AsSecureString)
    if ($roleInfo -ne 't') {
        $answer = Read-Host "    '$AppUser' cannot create databases (Prisma needs this for migrations). Grant CREATEDB? (y/N)"
        if ($answer -match '^(y|yes)$') {
            $null = Invoke-Psql -User $SuperUser -Password $superPw -Db 'postgres' -Redact $superPw -Sql "ALTER ROLE `"$AppUser`" CREATEDB;"
            Write-Ok 'Granted CREATEDB.'
        }
        else { Write-Info 'Skipped. Prisma migrations may fail until CREATEDB is granted.' }
    }
}

# ---- 4. Database ---------------------------------------------------------
Write-Step "Database '$Database'"
$owner = Invoke-Psql -User $SuperUser -Password $superPw -Db 'postgres' -Scalar -Redact $superPw `
    -Sql "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '$Database';"
if (-not $owner) {
    $null = Invoke-Psql -User $SuperUser -Password $superPw -Db 'postgres' -Redact $superPw `
        -Sql "CREATE DATABASE `"$Database`" OWNER `"$AppUser`" ENCODING 'UTF8' TEMPLATE template0;"
    Write-Ok "Created database '$Database' owned by '$AppUser'."
}
elseif ($owner -eq $AppUser) {
    Write-Info "Database '$Database' already exists and is owned by '$AppUser' - reusing it (nothing changed)."
}
else {
    Write-Host "    WARNING: '$Database' exists but is owned by '$owner'. It was NOT modified." -ForegroundColor Yellow
    Write-Host "    Ask for help before continuing - the app may lack permissions." -ForegroundColor Yellow
}
$superPw = $null

# ---- 5. Verify the application login -------------------------------------
Write-Step "Verifying login as '$AppUser'"
$check = Invoke-Psql -User $AppUser -Password $appPw -Db $Database -Scalar -Redact $appPw `
    -Sql "SELECT current_user || ' | ' || current_database() || ' | can create in public schema: ' || has_schema_privilege('public', 'CREATE');"
Write-Ok $check

# ---- 6. Save DATABASE_URL to apps\backend\.env ---------------------------
Write-Step "Saving DATABASE_URL to $envFile"
$url  = 'postgresql://{0}:{1}@{2}:{3}/{4}?schema=public' -f `
        [Uri]::EscapeDataString($AppUser), [Uri]::EscapeDataString($appPw), $DbHost, $Port, $Database
$line = "DATABASE_URL=`"$url`""
$appPw = $null; $url = $null

$dir = Split-Path $envFile -Parent
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }

if (Test-Path $envFile) {
    $lines = [IO.File]::ReadAllLines($envFile)
    $idx = -1
    for ($i = 0; $i -lt $lines.Length; $i++) { if ($lines[$i] -match '^\s*DATABASE_URL\s*=') { $idx = $i; break } }
    if ($idx -ge 0) {
        $answer = Read-Host '    .env already has a DATABASE_URL. Replace it? (y/N)'
        if ($answer -match '^(y|yes)$') { $lines[$idx] = $line; [IO.File]::WriteAllLines($envFile, $lines, $utf8NoBom); Write-Ok 'DATABASE_URL replaced.' }
        else { Write-Info 'Left the existing DATABASE_URL unchanged.' }
    }
    else { [IO.File]::AppendAllText($envFile, "`n$line`n", $utf8NoBom); Write-Ok 'DATABASE_URL added.' }
}
else {
    [IO.File]::WriteAllText($envFile, "# Local secrets - NEVER commit this file.`n$line`n", $utf8NoBom)
    Write-Ok 'Created .env with DATABASE_URL.'
}
$line = $null

Write-Host "`nDone. No passwords were displayed or written anywhere except apps\backend\.env." -ForegroundColor Green
