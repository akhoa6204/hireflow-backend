# Xử lý sự cố HireFlow CI/CD

| Dấu hiệu | Kiểm tra |
|---|---|
| Task chưa chạy | Đăng nhập tài khoản đã cài task. Mở Docker Desktop. Xem Task Scheduler và `state\deployment.log`. |
| GHCR trả 401 hoặc 403 | Kiểm tra quyền đọc package. Chạy lại setup với `-RegistryUser` khi cần đăng nhập. |
| Tag production chưa có | Xem các job chất lượng, audit, smoke test và scan image trên GitHub Actions. Chỉ image đạt kiểm tra mới được publish. |
| Đã có tag nhưng không deploy | Xem bản ghi `blocked` hoặc `failed`, kiểm tra `state\paused`, biến ENV bắt buộc và migration Prisma. |
| Public health lỗi | Kiểm tra `http://127.0.0.1:3000/api/v1/health` trên ASUS và `https://api.hireflow.io.vn/api/v1/health` từ máy khác. Kiểm tra Cloudflared trong Services. |
| Không rollback được | Image cũ thiếu migration đã áp dụng hoặc checksum khác. Chọn bản đã tương thích hoặc xử lý khôi phục riêng sau khi xác nhận. |

## Kiểm thử khôi phục bản sao lưu

Chỉ dùng project riêng và database bỏ được. Ví dụ chọn tên container khác hẳn production, dùng image PostgreSQL hiện có và lưu backup ngoài ASUS trong vị trí mã hóa có kiểm soát truy cập.

```powershell
$backup = Get-ChildItem D:\hireflow-docker\cicd\state\backups\*.dump |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
docker run -d --rm --name hireflow-restore-check --tmpfs /var/lib/postgresql/data -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=restore_check hireflow-postgres:16
docker exec hireflow-restore-check pg_isready -h 127.0.0.1 -U postgres -d restore_check
# Khi PostgreSQL báo accepting connections
docker cp $backup.FullName hireflow-restore-check:/tmp/restore.dump
docker exec hireflow-restore-check pg_restore -U postgres -d restore_check --no-owner --no-privileges --exit-on-error /tmp/restore.dump
docker exec hireflow-restore-check psql -U postgres -d restore_check -c 'SELECT count(*) FROM public._prisma_migrations;'
docker stop hireflow-restore-check
```

Bản sao lưu cục bộ được giữ 14 ngày theo mặc định. Chính sách xóa chỉ chạy sau khi tạo được backup mới và đã kiểm tra archive. Lưu thêm một bản mã hóa ngoài ASUS và giữ riêng thông tin khóa để khôi phục dữ liệu tích hợp.
