# 01 — Software Requirements Specification
## 1. Mục tiêu và phạm vi
ATS single organization, quản lý nhu cầu tuyển, nguồn CV, chống trùng, trao đổi, phỏng vấn và tuyển thành công. Người dùng nội bộ: Admin, HR Lead, Recruiter. Candidate và Interviewer không có tài khoản. Hai nguồn intake tự động duy nhất Gmail và Google Forms; không có tạo hồ sơ thủ công hoặc Careers website. Talent Pool chỉ tái ứng tuyển sau đồng ý, không phải nguồn intake mới tùy ý.
## 2. Actors và quyền
| Chức năng | Admin | HR Lead | Recruiter |
|---|---|---|---|
| Users, role, status | Toàn hệ thống | Mời Recruiter nhóm mình (D06) | Profile |
| Groups | Tạo, thêm/chuyển thành viên | Thêm thành viên chưa có nhóm vào nhóm mình | Xem nhóm mình |
| Job | Thêm Group, quota | Tạo; owner chỉnh JD và lifecycle; quản lý nhóm mình | Xem Job được giao |
| Applications | Không đọc CV/mail mặc định | Toàn nhóm, điều phối và duyệt | Xem toàn nhóm, xử lý hồ sơ mình |
| Forms/Gmail | Chỉ trạng thái kết nối | Kết nối cá nhân; giám sát Forms nhóm | Kết nối và quản lý của mình |
| Feedback/Reports | Không đọc nội dung mặc định | Toàn nhóm; Job Owner xem aggregate toàn Job | Hồ sơ mình thao tác, nhóm chỉ đọc; báo cáo được phép |
## 3. Functional requirements
| ID | Yêu cầu | Tiêu chí nghiệm thu |
|---|---|---|
| FR01 | Invite, login, refresh, logout, deactivate | Invite hash một lần 24h; JWT cũ bị chặn khi inactive |
| FR02 | Group membership | Một Lead/group, một HR tối đa một group; không gán trùng |
| FR03 | Job + quota | Nhiều group/job, quota từng group, tổng không vượt headcount |
| FR04 | Job lifecycle | Owner publish/pause/resume/close/reopen/duplicate; cảnh báo deadline/đủ người |
| FR05 | Assignment | Recruiter thuộc đúng group/job; chuyển owner cùng group |
| FR06 | Google OAuth | State ràng buộc user, scope riêng, token encrypted server, reconnect khi lỗi |
| FR07 | Personal Forms | Đọc cấu trúc, field mapping questionId, mapping option->job; single choice |
| FR08 | Form polling | 2 phút, response idempotent, tải CV Drive, auto intake hợp lệ theo D01 |
| FR09 | Gmail polling | Mailbox riêng, label/query tuyển dụng, thread/header, attachment, retry |
| FR10 | Email review | Gợi ý mã/tên Job, approve/change/ignore; không tự tạo hồ sơ email |
| FR11 | Candidate/Application | Unique email chuẩn hóa, unique candidate+job toàn công ty, lịch sử nguồn |
| FR12 | Documents | PDF/DOCX <=5MB, private Cloudinary, hash, CV version theo application |
| FR13 | Pipeline | NEW/SCREENING/INTERVIEW/EVALUATION/OFFER/HIRED, REJECTED/WITHDRAWN |
| FR14 | Interview | Calendar event, online Meet hoặc offline location, attendees RSVP, reschedule/cancel |
| FR15 | Feedback | Mỗi interviewer link hash một lần 72h, resend vô hiệu link cũ, không cần login |
| FR16 | Talent Pool | Potential + consent, 2 tháng lịch, skill/level suggestions, expiry |
| FR17 | Templates | GROUP do Lead tạo; PERSONAL do HR tạo; preview biến và sửa trước gửi |
| FR18 | Inbox | Reply/send qua mailbox được phép, lưu threading; không đọc mailbox đồng nghiệp |
| FR19 | Offboarding | Bàn giao cùng nhóm, dừng sync, revoke session/OAuth, giữ lịch sử |
| FR20 | Reports | Pipeline, nguồn, quota, hired theo recruiter/group, phạm vi quyền |
## 4. Non-functional requirements
- Security: password Argon2id/bcrypt, JWT ngắn hạn và refresh rotation hash, TLS, OAuth state/PKCE, CSRF phù hợp cookie, rate limit login/public token, RBAC + row scope, validate DTO, không log token/CV/email body. Escape HTML email, không tải link tùy ý chống SSRF.
- Reliability: polling có lease chống chồng, phân trang, retry exponential có giới hạn, nguồn lưu bền trước advance checkpoint, không tạo trùng khi crash/retry. External side effects không nằm trong DB transaction; operation/outbox và reconciliation.
- Privacy: chỉ tài khoản/mail tuyển dụng test; private file, download qua backend kiểm quyền, retention và xóa theo chính sách; Admin không mặc định đọc dữ liệu cá nhân.
- Performance mục tiêu demo: list có pagination mặc định 20 tối đa 100; phản hồi nội bộ p95 < 1s mục tiêu chưa benchmark; đồng bộ 2 phút + thời gian API, không cam kết real-time.
- Usability: loading/error/empty states; timezone Asia/Ho_Chi_Minh hiển thị, DB UTC; thao tác destructive có confirm.
## 5. Loại khỏi MVP
Apps Script, Sheets, webhooks Forms, website apply, nhập thủ công, multi-select job, cross-group transfer, Messenger/Zalo/LinkedIn, AI, custom permissions, audit/integration/settings dashboard, shared mailbox, candidate portal, interviewer role, video call tự xây, microservices, Redis/BullMQ, Socket.IO, push Google.
