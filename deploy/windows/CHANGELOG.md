# HireFlow CI/CD

- Thêm frontend CI và kiểm tra trước khi Vercel hoàn tất build.
- Thêm CI backend với PostgreSQL riêng, kiểm tra Prisma, Docker AMD64 và các cổng kiểm soát phát hành.
- Thêm trình cập nhật Windows theo digest, sao lưu PostgreSQL, kiểm tra health và rollback có điều kiện.
- Giữ cơ chế production hiện có bằng Compose override chỉ thay image backend.

## Cập nhật bảo mật backend

- Nâng NestJS và Google APIs, vá dependency Prisma CLI trong lockfile và giữ nguyên các migration hiện có.
- Image production dùng Node.js 24 trên Alpine 3.24, tách npm và công cụ build khỏi runtime.
- CI lưu báo cáo npm và Trivy. Bản có phát hiện High hoặc Critical trong image, kể cả lỗ hổng chưa có bản vá, không được phát hành.

## Sửa tìm Docker trên Windows

- PowerShell chọn duy nhất một đường dẫn thực thi `docker.exe` khi Docker Desktop cung cấp đồng thời `docker` và `docker.exe`.
