# HireFlow CI/CD

- Thêm frontend CI và kiểm tra trước khi Vercel hoàn tất build.
- Thêm CI backend với PostgreSQL riêng, kiểm tra Prisma, Docker AMD64 và các cổng kiểm soát phát hành.
- Thêm trình cập nhật Windows theo digest, sao lưu PostgreSQL, kiểm tra health và rollback có điều kiện.
- Giữ cơ chế production hiện có bằng Compose override chỉ thay image backend.
