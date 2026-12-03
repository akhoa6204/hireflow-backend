param(
    [ValidatePattern('^([a-f0-9]{40}|sha256:[a-f0-9]{64})$')][string]$Version,
    [switch]$ApproveMigrations,
    [switch]$RetryFailed
)
. "$PSScriptRoot/common.ps1"
if ($ApproveMigrations -and -not $Version) { throw 'Approve migrations only with an explicit SHA or digest.' }
$lock = Enter-Deployment
try {
    if (-not $Version -and (Test-Path (Join-Path $State 'paused'))) { return }
    $running = Assert-Stack
    $old = ImageInfo $running.Image -Local
    $reference = if ($Version -like 'sha256:*') { "$Registry@$Version" } elseif ($Version) { "${Registry}:sha-$Version" } else { "${Registry}:production" }
    $remote = Docker buildx imagetools inspect $reference --format '{{json .Manifest.Digest}}' | ConvertFrom-Json
    if ($remote -notmatch '^sha256:[a-f0-9]{64}$') { throw 'Registry returned an invalid manifest digest.' }
    if ($Version -like 'sha256:*' -and $remote -ne $Version) { throw 'Registry digest mismatch.' }
    $immutable = "$Registry@$remote"
    if ($immutable -eq $old.ref -or $immutable -in (Docker image inspect $old.id --format '{{json .RepoDigests}}' | ConvertFrom-Json)) { return }
    $last = @(Read-Records | Where-Object { $_.ref -eq $immutable }) | Select-Object -Last 1
    if ($last.status -in 'failed','blocked' -and -not $RetryFailed -and -not $ApproveMigrations) { return }
    if ($last.status -eq 'deploying' -and -not $RetryFailed) {
        Write-Log "Interrupted deployment requires review for $immutable"
        Record 'blocked' $last
        return
    }
    $null = Docker pull --platform linux/amd64 $immutable
    $next = ImageInfo $immutable
    if ($Version -and $Version -notlike 'sha256:*' -and $next.commit -ne $Version) { throw 'Image commit label mismatch.' }
    if ($next.id -eq $old.id) { return }
    try {
        Assert-ImageConfig $next
        $pending = @(Get-MigrationPlan $next)
        if ($pending.Count -and -not $ApproveMigrations) { throw "Manual approval required for pending migrations: $($pending -join ', ')" }
        if ($pending.Count) { & "$PSScriptRoot/backup-database.ps1" }
    } catch {
        Write-Log $_.Exception.Message
        Record 'blocked' $next
        throw
    }
    Record 'previous' $old
    Record 'deploying' $next
    try {
        Switch-Backend $next
        Record 'success' $next
    } catch {
        Record 'failed' $next
        try {
            if (@(Get-MigrationPlan $old).Count) { throw 'Previous image would apply migrations.' }
            Switch-Backend $old
            Record 'automatic-rollback' $old
        } catch {
            New-Item -ItemType File -Path (Join-Path $State 'paused') -Force | Out-Null
            Write-Log 'Automatic rollback stopped. Review database compatibility before resuming.'
        }
        throw 'Backend deployment did not pass health checks.'
    }
} finally { $lock.Dispose() }
