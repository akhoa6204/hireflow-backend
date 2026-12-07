# HireFlow Backend

[English](README.md) · [Ứng dụng](https://hireflow.io.vn/) · [Repo frontend](https://github.com/akhoa6204/hireflow-frontend)

HireFlow là hệ thống quản lý tuyển dụng. Backend tập trung các quy tắc về tài khoản, nhóm, vị trí, hồ sơ, lịch phỏng vấn và quyết định tuyển dụng. API production dùng tiền tố `https://api.hireflow.io.vn/api/v1`.

## Mục lục

- [Nghiệp vụ và phân quyền](#nghiệp-vụ-và-phân-quyền)
- [Kiến trúc và dữ liệu](#kiến-trúc-và-dữ-liệu)
- [Cài đặt local](#cài-đặt-local)
- [Kiểm thử và vận hành](#kiểm-thử-và-vận-hành)
- [Giới hạn và tài liệu](#giới-hạn-và-tài-liệu)

## Nghiệp vụ và phân quyền

Admin quản trị tài khoản, nhóm, vị trí và cấu hình tích hợp, đồng thời có thể xem hồ sơ và lịch phỏng vấn toàn bộ nhóm. HR Lead quản lý nhóm của mình và xét duyệt đề xuất phù hợp. Chuyên viên tuyển dụng làm việc theo vị trí được giao, nhóm và quyền sở hữu hồ sơ. Ứng viên và người phỏng vấn tương tác qua các kênh ứng tuyển, thư mời hoặc link đánh giá.

Một vị trí mới có một nhóm phụ trách. Hồ sơ đến từ Gmail, Google Forms hoặc nhập thủ công. HR xác nhận hồ sơ và vị trí, sàng lọc CV, đặt lịch, ghi nhận phản hồi, duyệt đề xuất theo quyền và cập nhật kết quả tuyển. Xem [quy tắc nghiệp vụ](docs/BUSINESS-RULES.md), [luồng tuyển dụng](docs/BUSINESS-WORKFLOWS.md) và [ma trận quyền](docs/RBAC.md).

## Kiến trúc và dữ liệu

Backend dùng Node.js 24, NestJS, TypeScript, Prisma 6 và PostgreSQL 16. Controller công bố API, service xử lý nghiệp vụ và repository đọc ghi dữ liệu. Tác vụ định kỳ đồng bộ Google và sao lưu CV. Cloudinary giữ bản CV chính. Bản sao Drive là tùy chọn theo nhóm. Google Calendar quản lý sự kiện phỏng vấn và tạo link Meet cho cuộc phỏng vấn trực tuyến.

[Kiến trúc](docs/ARCHITECTURE.md) · [ERD](docs/ERD.md) · [Danh mục API](docs/API.md) · [Tích hợp Google](docs/GOOGLE-INTEGRATION.md)

## Cài đặt local

Chuẩn bị Node.js 24, npm và PostgreSQL 16 hoặc Docker Compose.

```bash
npm ci
cp .env.example .env
docker compose up -d postgres
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
npm run start:dev
```

Trước khi chạy backend, điền các giá trị local cho `DATABASE_URL`, `APP_ORIGIN`, `JWT_SECRET` và `TOKEN_ENCRYPTION_KEY`. Khai báo `ADMIN_EMAIL`, `ADMIN_PASSWORD` để tạo Admin ban đầu. Giữ khóa mã hóa dạng 64 ký tự hex. Health check tại `http://localhost:3000/api/v1/health` và Swagger tại `http://localhost:3000/docs`.

Cấu hình provider trong bảng SystemConfig có thể ghi đè mặc định ENV. Cấu hình hạ tầng và khóa máy chủ nằm trong môi trường backend. [Tham chiếu SystemConfig](SYSTEM-CONFIGURATION.md)

## Kiểm thử và vận hành

Chạy `npm run lint`, `npm test`, `npm run build`. Integration test cần DB local riêng `hireflow_test` và dữ liệu giả. Pipeline GitHub kiểm tra chất lượng, audit, smoke test và quét image AMD64. Khi triển khai image có migration mới, dùng phiên bản xác định, sao lưu trước và xác nhận lại health check cùng Prisma status.

[Kiểm thử](docs/TESTING.md) · [Windows production](deploy/windows/CI-CD-SETUP.md) · [Sao lưu và khôi phục](docs/BACKUP-RESTORE.md)

## Giới hạn và tài liệu

Thu hồi Google dừng truy cập theo kết nối nhưng cần xử lý riêng dữ liệu đã nhập và các bản sao. Bàn giao lịch nội bộ giữ nguyên người tổ chức Calendar ban đầu. Các hạng mục cần kiểm chứng thêm gồm giảm scope Drive nhập liệu và quy trình xóa dữ liệu xuyên các nơi lưu trữ.

[Hướng dẫn Admin và HR Lead](HUONG-DAN-HIREFLOW-ADMIN-HR-LEAD.md) · [Xác minh OAuth](GOOGLE-OAUTH-VERIFICATION.md) · [Khắc phục sự cố](docs/TROUBLESHOOTING.md) · [Mục lục tài liệu](README.md#documentation)
