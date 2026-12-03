# HireFlow ATS v1.0 — Design baseline
Bản thiết kế 30/11/2026, tiếng Việt, dành cho portfolio Fresher. Nguồn: bản TXT v0.1 và các quyết định tiếp theo trong hội thoại. Quy tắc mới nhất thay thế nội dung cũ. Đây là tài liệu thiết kế, không phải ứng dụng đã chạy.

Đọc theo thứ tự 01–07, sau đó 08 (kiến trúc, kiểm thử, triển khai). `schema.prisma` là schema dự thảo đồng bộ với thiết kế. ERD dạng Mermaid, có thể mở bằng VS Code Markdown preview hỗ trợ Mermaid. API là hợp đồng thiết kế, không phải Swagger đã chạy.

## Các quyết định cần xác nhận (đã dùng làm giả định triển khai)
- D01: Form cá nhân mặc định gán Owner cho người kết nối nếu còn quyền; HR Lead xử lý ngoại lệ trong nhóm. Không round-robin/claim. Người dùng đã đề xuất Form riêng nhưng chưa chốt owner trong phiếu duyệt.
- D02: Recruiter có My Forms; HR Lead xem Forms trong My Team, không menu riêng; Job Details chỉ hiện nguồn liên kết. Chưa duyệt vị trí menu.
- D03: Admin và HR Lead tạo Job được quyền thêm Group và chỉnh quota; chỉ HR Lead tạo Job (không hiểu câu trả lời về thêm Group là quyền Admin tạo Job). Job Owner chỉnh JD, đóng/mở; HR Lead tham gia chỉ quản lý nhóm mình.
- D04: Cho phép quota chưa phân bổ hết; không giảm dưới số HIRED; đủ quota chặn xác nhận HIRED, không tự đóng. Chỉ tiêu cần dương khi thêm nhóm.
- D05: Hồ sơ ngoài OPEN, lỗi mapping, thiếu CV vào hàng chờ; HR sửa mapping hoặc chọn Job từ dữ liệu nguồn, không nhập hồ sơ mới thủ công. Không chuyển Application qua Group.
- D06: HR Lead được mời Recruiter vào nhóm mình; Admin mời mọi role hợp lệ. Quyền assignment cả hai đã được xác nhận, quyền mời được suy ra.
- D07: Talent Pool giới hạn theo Group nguồn; dữ liệu ứng viên toàn công ty chỉ dùng chống trùng, không lộ chi tiết nhóm khác. Giữ dữ liệu tối thiểu chống trùng theo chính sách; chính sách retention ngoài pool cần doanh nghiệp chốt.
- D08: Thống kê cơ bản theo Recruiter; hệ thống dùng email giao dịch riêng (SMTP cấu hình server) gửi invite tài khoản; email tuyển dụng dùng Gmail người phụ trách.
- D09: Quy trình duyệt loại/tuyển cuối bởi HR Lead; Recruiter đề xuất, HR Lead duyệt OFFER/REJECTED và xác nhận HIRED sau chấp nhận offer. Không tự động gửi offer.
- D10: Tài khoản Google cá nhân dùng demo, một kết nối/user. OAuth testing có thể giới hạn vòng đời token; chưa xác minh Google API, quota, Cloudinary private delivery trên môi trường thật.

Không có code ứng dụng, migration đã chạy, API live hoặc UI triển khai. Prisma schema cần validate/migrate và bổ sung SQL constraints/transaction ở bước phát triển.
