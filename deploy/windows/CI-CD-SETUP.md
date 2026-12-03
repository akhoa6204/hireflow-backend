# Thiết lập tự động cập nhật HireFlow trên ASUS

GitHub Actions kiểm tra và xuất bản image backend cho Linux AMD64. Task trên ASUS đọc tag `production` mỗi 5 phút và dùng digest cụ thể để cập nhật riêng container backend. Compose override chỉ đổi image backend. Thư mục production, file ENV, PostgreSQL, volume và cấu hình Tunnel được giữ nguyên.

## Cài đặt một lần

1. Đăng nhập Windows bằng tài khoản đang chạy Docker Desktop. Xác nhận dịch vụ production đang hoạt động tại `D:\hireflow-docker`.
2. Chép ZIP sang ASUS. Mở PowerShell ngay tại thư mục chứa ZIP rồi chạy:

```powershell
Unblock-File .\hireflow-cicd.zip
Expand-Archive .\hireflow-cicd.zip -DestinationPath .\hireflow-cicd
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\hireflow-cicd\setup-cicd.ps1
```

Nếu GHCR private, thêm `-RegistryUser <tên-tài-khoản-GitHub>` vào lệnh cài đặt. Dùng token classic chỉ có `read:packages` và tài khoản có quyền đọc package. Token được nhập tại prompt và chuyển qua stdin cho Docker. Docker Desktop quản lý credential theo tài khoản Windows. Task chạy khi tài khoản này đăng nhập và Docker Desktop đang hoạt động.

Setup chỉ đăng ký task sau khi đọc được tag `production`. Nếu workflow bị chặn ở bước kiểm tra hoặc tag chưa tồn tại, giữ bản đang chạy và thử setup lại sau khi GitHub đã publish thành công.

```powershell
Get-ScheduledTaskInfo -TaskName 'HireFlow Backend Deployment'
Get-Content D:\hireflow-docker\cicd\state\deployment.log -Tail 30
```

## Bản có migration hoặc cần biến môi trường mới

Mọi migration mới cần người vận hành kiểm tra SQL tương thích, kiểm tra ENV và xác nhận một digest cụ thể. Script so khớp tên và checksum migration với PostgreSQL, sao lưu trước khi cập nhật có migration và không tự khôi phục dữ liệu. Nếu thêm ENV bắt buộc trong một release, khai báo tên trong nhãn OCI `vn.hireflow.required-env` của bước build image, dưới dạng danh sách cách nhau bằng dấu phẩy, đồng thời cập nhật cách Compose truyền biến trước khi phát hành.

```powershell
cd D:\hireflow-docker\cicd
.\deploy-production.ps1 -Version 'sha256:<digest>' -ApproveMigrations
```

Có thể dùng SHA commit đầy đủ làm `-Version`. Dùng `-Version` cùng `-RetryFailed` sau khi đã xử lý nguyên nhân thất bại. Một bản có migration đã chạy sẽ chỉ rollback backend nếu image đích hỗ trợ toàn bộ migration hiện có. Sau rollback chủ động, tự động cập nhật được tạm dừng. Xóa `state\paused` khi đã chọn tiếp tục theo dõi production.

```powershell
.\rollback-production.ps1
.\rollback-production.ps1 -Version 'sha256:<digest hoặc image ID đã ghi>'
.\backup-database.ps1
.\uninstall-cicd.ps1
```

Sau khi dùng CI/CD, tránh chạy lệnh Compose cập nhật backend chỉ với file gốc, vì file gốc trỏ tới image local trước khi chuyển đổi.

## Frontend và Vercel

Kiểm tra trong project đang phục vụ `hireflow.io.vn` rằng Git repository là `akhoa6204/hireflow-frontend`, Production Branch là `main`, Build Command lấy từ repo và `VITE_API_URL` production vẫn là giá trị hiện tại. Bản build Vercel chạy audit, lint, unit test và build từ cấu hình trong repo. Nếu gói hiện tại hỗ trợ Deployment Checks, thêm kiểm tra **Frontend quality** để chờ kiểm thử Chromium trước khi promote. Giữ domain hiện tại và các preview Git của project. Khi cần rollback, mở Deployments trong cùng project và chọn Instant Rollback cho deployment production đã xác nhận ổn định.

- [Vercel Deployment Checks](https://vercel.com/docs/deployment-checks)
- [GitHub package permissions](https://docs.github.com/en/packages/learn-github-packages/about-permissions-for-github-packages)
