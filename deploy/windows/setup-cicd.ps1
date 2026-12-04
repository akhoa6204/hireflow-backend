param(
    [string]$InstallRoot = 'D:\hireflow-docker',
    [string]$RegistryUser
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $InstallRoot -PathType Container)) { throw "Deployment directory not found: $InstallRoot" }
$target = Join-Path $InstallRoot 'cicd'
$state = Join-Path $target 'state'
$taskName = 'HireFlow Backend Deployment'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$account = $identity.Name
$docker = (Get-Command docker.exe -CommandType Application -ErrorAction Stop |
        Select-Object -First 1 -ExpandProperty Source)
if ((& $docker info --format '{{.OSType}}/{{.Architecture}}') -notin 'linux/x86_64','linux/amd64') { throw 'Start Docker Desktop in Linux AMD64 container mode.' }
& $docker compose version
if ($LASTEXITCODE -ne 0) { throw 'Docker Compose is required.' }
foreach ($name in '.env.production','docker-compose.prod.yml') {
    if (-not (Test-Path (Join-Path $InstallRoot $name) -PathType Leaf)) { throw "Missing $name." }
}
New-Item -ItemType Directory -Force $state | Out-Null
& icacls $state /inheritance:r /grant:r "*$($identity.User.Value):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect deployment state and database backup folder.' }
$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existing -and $existing.Principal.UserId -notin $account,$identity.User.Value) { throw 'The existing task belongs to a different Windows account.' }
$sourcePath = (Resolve-Path $PSScriptRoot).Path
$targetPath = (Resolve-Path $target).Path
if ($sourcePath -ne $targetPath) {
    foreach ($file in 'common.ps1','setup-cicd.ps1','deploy-production.ps1','rollback-production.ps1','backup-database.ps1','uninstall-cicd.ps1','docker-compose.cicd.yml') {
        Copy-Item (Join-Path $sourcePath $file) (Join-Path $targetPath $file) -Force
    }
}
. (Join-Path $targetPath 'common.ps1')
$lock = Enter-Deployment
try {
    $running = Assert-Stack
    $old = ImageInfo $running.Image -Local
    Assert-ImageConfig $old
    $backup = Join-Path $State "compose-before-cicd-$([DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')).yml"
    Copy-Item (Join-Path $InstallRoot 'docker-compose.prod.yml') $backup
    if ($RegistryUser) {
        $secret = Read-Host 'GHCR token (classic, read:packages)' -AsSecureString
        try {
            [Net.NetworkCredential]::new('', $secret).Password | & $docker login ghcr.io --username $RegistryUser --password-stdin
            if ($LASTEXITCODE -ne 0) { throw 'GHCR authentication failed.' }
        } finally { $secret.Dispose() }
    }
    $digest = Docker buildx imagetools inspect "${Registry}:production" --format '{{json .Manifest.Digest}}' | ConvertFrom-Json
    if ($digest -notmatch '^sha256:[a-f0-9]{64}$') { throw 'Published production tag not readable. Verify GHCR access.' }
    $launch = Join-Path $targetPath 'deploy-production.ps1'
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File `"$launch`"" -WorkingDirectory $targetPath
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Record 'previous' $old
    Write-Log 'Scheduled every five minutes while the Docker Desktop user is logged in.'
} finally { $lock.Dispose() }
