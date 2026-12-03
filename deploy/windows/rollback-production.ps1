param([ValidatePattern('^([a-f0-9]{40}|sha256:[a-f0-9]{64})$')][string]$Version)
. "$PSScriptRoot/common.ps1"
$lock = Enter-Deployment
try {
    $null = Assert-Stack
    $history = @(Read-Records | Where-Object { $_.status -in 'previous','success','rollback','automatic-rollback' })
    if (-not $Version) {
        $history | Select-Object at,status,commit,ref | Format-Table -AutoSize
        return
    }
    $entry = $history | Where-Object { $_.commit -eq $Version -or $_.ref -eq "$Registry@$Version" -or $_.id -eq $Version } | Select-Object -Last 1
    if (-not $entry) { throw 'No deployed version matches this SHA or digest.' }
    $current = ImageInfo (ContainerInfo $Backend).Image -Local
    if ($entry.ref.StartsWith("$Registry@")) {
        $null = Docker pull --platform linux/amd64 $entry.ref
        $target = ImageInfo $entry.ref
    } else {
        $target = ImageInfo $entry.id -Local
    }
    Assert-ImageConfig $target
    if (@(Get-MigrationPlan $target).Count) { throw 'Rollback must not apply migrations.' }
    New-Item -ItemType File -Path (Join-Path $State 'paused') -Force | Out-Null
    Record 'previous' $current
    try {
        Switch-Backend $target
        Record 'rollback' $target
    } catch {
        Record 'rollback-failed' $target
        if (-not @(Get-MigrationPlan $current).Count) {
            Switch-Backend $current
            Record 'rollback-reverted' $current
        }
        throw
    }
} finally { $lock.Dispose() }
