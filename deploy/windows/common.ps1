$ErrorActionPreference = 'Stop'
$script:Root = Split-Path -Parent $PSScriptRoot
$script:State = Join-Path $PSScriptRoot 'state'
$script:Registry = 'ghcr.io/akhoa6204/hireflow-backend'
$script:Task = 'HireFlow Backend Deployment'
$script:Backend = 'hireflow-prod-backend-1'
$script:Database = 'hireflow-prod-postgres-1'

function Docker {
    $cli = (Get-Command docker.exe -CommandType Application -ErrorAction Stop |
        Select-Object -First 1 -ExpandProperty Source)
    $result = & $cli @args
    if ($LASTEXITCODE -ne 0) { throw "Docker returned exit code $LASTEXITCODE." }
    $result
}
function Compose([string]$Image) {
    $env:HIREFLOW_BACKEND_IMAGE = $Image
    Docker compose -p hireflow-prod --project-directory $Root --env-file (Join-Path $Root '.env.production') -f (Join-Path $Root 'docker-compose.prod.yml') -f (Join-Path $PSScriptRoot 'docker-compose.cicd.yml') @args
}
function ContainerInfo([string]$Name) {
    (Docker inspect $Name | Out-String | ConvertFrom-Json)[0]
}
function Write-Log([string]$Message) {
    $line = "{0:o} {1}" -f [DateTimeOffset]::UtcNow, $Message
    Add-Content -LiteralPath (Join-Path $State 'deployment.log') -Value $line -Encoding UTF8
    Write-Host $line
}
function Read-Records {
    $file = Join-Path $State 'history.jsonl'
    if (Test-Path $file) { Get-Content $file | ForEach-Object { $_ | ConvertFrom-Json } }
}
function Record([string]$Status, $ImageInfo) {
    [pscustomobject]@{
        at = [DateTimeOffset]::UtcNow.ToString('o'); status = $Status
        ref = $ImageInfo.ref; id = $ImageInfo.id; commit = $ImageInfo.commit
    } | ConvertTo-Json -Compress | Add-Content -LiteralPath (Join-Path $State 'history.jsonl') -Encoding UTF8
    Write-Log "$Status $($ImageInfo.ref) commit=$($ImageInfo.commit)"
}
function ImageInfo([string]$Reference, [switch]$Local) {
    $image = (Docker image inspect $Reference | Out-String | ConvertFrom-Json)[0]
    if ($image.Os -ne 'linux' -or $image.Architecture -ne 'amd64') { throw 'Image must be linux/amd64.' }
    $digest = @($image.RepoDigests | Where-Object { $_ -match ('^' + [regex]::Escape($Registry) + '@sha256:[a-f0-9]{64}$') }) | Select-Object -First 1
    $commit = $image.Config.Labels.'org.opencontainers.image.revision'
    if (-not $Local -and (-not $digest -or $commit -notmatch '^[a-f0-9]{40}$' -or $image.Config.Labels.'org.opencontainers.image.source' -ne 'https://github.com/akhoa6204/hireflow-backend')) {
        throw 'Image does not identify the expected registry and source repository.'
    }
    if ($Reference.StartsWith("$Registry@")) {
        if ($Reference -notin $image.RepoDigests) { throw 'Pulled image digest differs from requested digest.' }
        $digest = $Reference
    }
    if (-not $digest) {
        $digest = "hireflow-backend:rollback-$($image.Id.Substring(7))"
        $null = Docker tag $image.Id $digest
    }
    [pscustomobject]@{ ref = $digest; id = $image.Id; commit = $commit }
}
function Assert-Stack {
    if (-not (Test-Path (Join-Path $Root '.env.production') -PathType Leaf)) { throw 'Missing .env.production.' }
    $db = ContainerInfo $Database
    $api = ContainerInfo $Backend
    if (-not ($db.Mounts | Where-Object { $_.Name -eq 'hireflow-prod_pgdata' -and $_.Destination -eq '/var/lib/postgresql/data' })) { throw 'Production database volume mismatch.' }
    if (-not $db.State.Running -or $db.State.Health.Status -ne 'healthy') { throw 'PostgreSQL is not healthy.' }
    if ($db.HostConfig.PortBindings -and $db.HostConfig.PortBindings.PSObject.Properties.Count -gt 0) { throw 'PostgreSQL must have no published ports.' }
    $binding = $api.HostConfig.PortBindings.'3000/tcp'
    if (@($binding).Count -ne 1 -or $binding[0].HostIp -ne '127.0.0.1' -or $binding[0].HostPort -ne '3000') { throw 'Backend bind must be 127.0.0.1:3000.' }
    $api
}
function Wait-Backend {
    $deadline = (Get-Date).AddSeconds(120)
    do {
        try {
            $api = ContainerInfo $Backend
            if ($api.State.Running -and $api.State.Health.Status -eq 'healthy') {
                $local = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/v1/health' -TimeoutSec 5
                $public = Invoke-RestMethod -Uri 'https://api.hireflow.io.vn/api/v1/health' -TimeoutSec 8
                if ($local.status -eq 'ok' -and $public.status -eq 'ok') { return }
            }
        } catch {}
        Start-Sleep -Seconds 4
    } while ((Get-Date) -lt $deadline)
    throw 'Docker health, local API or public HTTPS did not pass.'
}
function Get-MigrationPlan($Image) {
    # Compare both names and checksums against the actual production migration journal.
    $code = 'const fs=require("node:fs"),c=require("node:crypto");const dir="/app/prisma/migrations";console.log(JSON.stringify(fs.readdirSync(dir,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>({name:x.name,checksum:c.createHash("sha256").update(fs.readFileSync(dir+"/"+x.name+"/migration.sql")).digest("hex")}))))'
    # Use a base64 payload so native PowerShell argument handling preserves JavaScript quotes.
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($code))
    $candidate = Docker run --rm --network none --entrypoint node $Image.id -e "eval(Buffer.from('$encoded','base64').toString())" | ConvertFrom-Json
    $applied = Docker exec $Database psql -X -At -v ON_ERROR_STOP=1 -U hireflow -d hireflow -c 'SELECT migration_name, checksum, finished_at IS NOT NULL FROM public._prisma_migrations WHERE rolled_back_at IS NULL ORDER BY migration_name'
    $remaining = @{}
    foreach ($item in $candidate) { $remaining[$item.name] = $item.checksum }
    $last = ''
    foreach ($row in $applied) {
        $name, $checksum, $finished = $row -split '\|', 3
        if ($finished -ne 't' -or -not $remaining.ContainsKey($name) -or $remaining[$name] -ne $checksum) { throw "Incompatible or incomplete database migration: $name" }
        $remaining.Remove($name)
        $last = $name
    }
    $pending = @($remaining.Keys | Sort-Object)
    if ($pending | Where-Object { [string]::CompareOrdinal($_, $last) -le 0 }) { throw 'New migration precedes an already applied migration.' }
    $pending
}
function Assert-ImageConfig($Image) {
    $config = Compose $Image.ref config --format json | Out-String | ConvertFrom-Json
    $binding = @($config.services.backend.ports)
    if ($binding.Count -ne 1 -or $binding[0].host_ip -ne '127.0.0.1' -or [string]$binding[0].published -ne '3000' -or @($config.services.postgres.ports | Where-Object { $_ }).Count) {
        throw 'Effective Compose port configuration differs from production.'
    }
    foreach ($name in 'DATABASE_URL','APP_ORIGIN','JWT_SECRET','TOKEN_ENCRYPTION_KEY') {
        if (-not $config.services.backend.environment.$name) { throw "Required configuration missing: $name" }
    }
    $labels = ((Docker image inspect $Image.id | Out-String | ConvertFrom-Json)[0]).Config.Labels
    foreach ($name in ($labels.'vn.hireflow.required-env' -split ',' | Where-Object { $_ })) {
        if ($name -notmatch '^[A-Z][A-Z0-9_]*$' -or -not $config.services.backend.environment.$name) { throw "Image requires additional configuration: $name" }
    }
}
function Switch-Backend($Image) {
    $null = Compose $Image.ref up -d --no-deps --pull never --force-recreate backend
    if ((ContainerInfo $Backend).Image -ne $Image.id) { throw 'Backend started with an unexpected image.' }
    Wait-Backend
}
function Enter-Deployment {
    try {
        [IO.File]::Open((Join-Path $State 'deployment.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    } catch { throw 'Another HireFlow deployment is in progress.' }
}
