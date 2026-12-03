param([ValidateRange(1,365)][int]$RetentionDays = 14)
. "$PSScriptRoot/common.ps1"
$null = Assert-Stack
$folder = Join-Path $State 'backups'
New-Item -ItemType Directory -Force $folder | Out-Null
$name = 'hireflow-{0}-{1}.dump' -f [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss'), ([guid]::NewGuid().ToString('N').Substring(0,8))
$temp = "/tmp/$name"
$target = Join-Path $folder $name
try {
    $null = Docker exec $Database pg_dump -U hireflow -d hireflow -Fc -f $temp
    $null = Docker exec $Database pg_restore --list $temp
    # Read the full archive to detect corrupt data blocks before retaining it.
    $null = Docker exec $Database pg_restore --file=/dev/null $temp
    $null = Docker cp "${Database}:$temp" "$target.partial"
    if ((Get-Item "$target.partial").Length -le 0) { throw 'PostgreSQL backup is empty.' }
    Move-Item "$target.partial" $target
    Get-ChildItem $folder -Filter '*.dump' -File |
        Where-Object { $_.FullName -ne $target -and $_.LastWriteTimeUtc -lt [DateTime]::UtcNow.AddDays(-$RetentionDays) } |
        Remove-Item
    Write-Log "Backup verified: $name"
} finally {
    $null = Docker exec $Database rm -f $temp
    Remove-Item "$target.partial" -ErrorAction SilentlyContinue
}
