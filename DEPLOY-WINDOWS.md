# Chạy HireFlow Backend trên Windows AMD64

Cần Docker Desktop đang chạy Linux containers và PowerShell. Đặt ba tệp `hireflow-bundle.tar`, `docker-compose.prod.yml` và `.env.production.example` vào cùng một thư mục. Nếu có tệp `hireflow-bundle.tar.sha256`, đối chiếu mã băm sau khi chép sang Windows.

## 1. Nạp image

Mở PowerShell tại thư mục triển khai.

```powershell
docker info --format '{{.OSType}}/{{.Architecture}}'
docker compose version
Get-FileHash .\hireflow-bundle.tar -Algorithm SHA256
docker image load --input .\hireflow-bundle.tar
docker image inspect hireflow-backend:1.0 hireflow-postgres:16 --format '{{.Os}}/{{.Architecture}} {{json .RepoTags}}'
```

Docker Desktop phải báo hệ điều hành `linux`. Hai image phải báo `linux/amd64`. Compose dùng đúng hai tag trong file tar và chạy từ image đã nạp.

## 2. Tạo cấu hình riêng trên laptop

Chạy khối dưới đây ở lần cài đầu tiên. Nếu `.env.production` đã có, giữ lại file để tiếp tục dùng khóa mã hóa và mật khẩu PostgreSQL hiện tại.

```powershell
function New-HireFlowSecret {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
}

if (-not (Test-Path .\.env.production)) {
    $config = Get-Content .\.env.production.example -Raw -Encoding UTF8
    foreach ($name in @('POSTGRES_PASSWORD', 'JWT_SECRET', 'TOKEN_ENCRYPTION_KEY')) {
        $config = $config -replace "(?m)^${name}=\r?$", "$name=$(New-HireFlowSecret)"
    }
    [IO.File]::WriteAllText((Join-Path (Get-Location).Path '.env.production'), $config)
}
```

Giữ file `.env.production` riêng trên laptop. Đặt `APP_ORIGIN` đúng origin của client khi tích hợp giao diện. Với cấu hình mẫu, API chỉ nghe tại `127.0.0.1:3000` trên laptop. Đổi `BACKEND_PORT` nếu cổng 3000 đã được dùng. PostgreSQL chỉ được truy cập trong mạng Docker. Khi dùng trình duyệt từ xa về sau, cấu hình HTTPS để cookie xác thực của chế độ production hoạt động.

## 3. Khởi động và tạo quản trị viên

```powershell
function HF {
    docker compose --env-file .env.production -f docker-compose.prod.yml @args
}

HF config --quiet
HF up -d --wait --wait-timeout 240
HF ps
Invoke-RestMethod http://127.0.0.1:3000/api/v1/health
```

Khi khởi động, backend đợi PostgreSQL sẵn sàng rồi áp dụng migration trước khi mở API. Health endpoint trả về `status = ok`. Nếu đã đổi `BACKEND_PORT`, dùng cổng mới trong lệnh PowerShell.

Tạo tài khoản quản trị trên database mới. Mật khẩu seed cần ít nhất 12 ký tự và tối đa 72 byte UTF-8.

```powershell
$env:ADMIN_EMAIL = Read-Host 'Email quản trị viên'
$password = Read-Host 'Mật khẩu quản trị viên' -AsSecureString
try {
    $env:ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $password).Password
    HF run --rm --no-deps -T -e ADMIN_EMAIL -e ADMIN_PASSWORD backend node bootstrap/seed.js
    if ($LASTEXITCODE -ne 0) { throw 'Tạo quản trị viên thất bại.' }
} finally {
    Remove-Item Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
    $password.Dispose()
}
```

Chạy seed lại với cùng email sẽ giữ mật khẩu hiện có. Seed này tạo quản trị viên trên database mới.

## 4. Kiểm tra và vận hành

```powershell
HF logs --tail 100 backend postgres
HF exec -T backend ./node_modules/.bin/prisma migrate status
HF exec -T postgres psql -U hireflow -d hireflow -c 'SELECT version();'
HF down
HF up -d --wait --wait-timeout 240
```

`HF down` giữ volume `hireflow-prod_pgdata`. Lệnh `HF down -v` xóa dữ liệu PostgreSQL. File tar chứa hai image và dùng cho cài đặt mới. Để chuyển dữ liệu thật, sao lưu và khôi phục PostgreSQL riêng. Mật khẩu khởi tạo PostgreSQL được áp dụng khi volume trống. Khi đổi mật khẩu trên volume đang dùng, cập nhật cả mật khẩu role trong PostgreSQL và file cấu hình. Giữ khóa `TOKEN_ENCRYPTION_KEY` cùng bản sao lưu để đọc được dữ liệu tích hợp đã mã hóa.
