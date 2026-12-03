# 02 — Use cases
Mỗi hàng: actor, tiền điều kiện, luồng chính, ngoại lệ/hậu điều kiện. Mọi thao tác nội bộ yêu cầu ACTIVE và quyền resource.
| UC | Actor / FR | Tiền điều kiện | Luồng chính | Ngoại lệ / kết quả |
|---|---|---|---|---|
| UC01 Invite | Admin/Lead FR01 | Có quyền role/group | Nhập email, role, group → gửi link → đặt password → ACTIVE | Email trùng, hết hạn, dùng lại, group đổi: từ chối |
| UC02 Login | HR FR01 | ACTIVE | Xác thực → JWT + refresh → rotate/logout | Sai mật khẩu/rate limit; revoke session |
| UC03 Manage group | Admin/Lead FR02 | Lead quản lý nhóm mình | Tạo nhóm (Admin), gán Lead/Recruiter | Đang thuộc nhóm khác: chặn; bàn giao trước khi chuyển |
| UC04 Create job | Lead FR03/04 | Có group | Nhập JD, skill, level, deadline, quota → DRAFT | Thiếu trường, quota sai → validate |
| UC05 Allocate | Admin/Job Owner FR03 | Job chưa archive | Chọn group và quota → lưu transaction | Vượt headcount, dưới hired → 409 |
| UC06 Lifecycle | Job Owner FR04 | Transition hợp lệ | Publish/pause/resume/close/reopen/duplicate | Duplicate tạo ID mới, không copy hồ sơ; close giữ lịch sử |
| UC07 Assign recruiter | Lead FR05 | Group tham gia job | Chọn recruiter cùng nhóm → cấp quyền | Khác nhóm hoặc inactive → chặn |
| UC08 Connect Google | HR FR06 | ACTIVE | Redirect, consent, callback, validate state, exchange code, lưu encrypted | Denied/missing scope → reconnect, không leak token |
| UC09 Connect Form | HR FR07 | OAuth Forms/Drive, Job được giao | Dán edit URL, đọc questions, chọn mapping, validate, lưu | Không quyền, thiếu upload, multi-select → báo lỗi |
| UC10 Poll Form | Scheduler FR08 | Form active, owner có quyền | List responses → lưu intake → map job → tải file → dedup → application | Closed/invalid/Drive error → review/retry; không bỏ dữ liệu |
| UC11 Poll Gmail | Scheduler FR09 | Mailbox active | List/query/history → parse MIME/thread → lưu email và intake | Reply link existing; ambiguous queue; token error reconnect |
| UC12 Review email | HR FR10/11 | Email của mình, Job được giao | Preview CV → suggested job → approve/change/ignore | Không CV, duplicate, closed → exception/linked; ignore không reject |
| UC13 Resolve intake | HR/Lead FR08/10 | Pending lỗi trong phạm vi | Chỉnh mapping/chọn Job hợp lệ hoặc bỏ qua/retry | Không tự tạo ứng viên từ blank form; không chuyển group app cũ |
| UC14 View candidate | Recruiter/Lead FR11/12 | Application cùng nhóm | Xem thông tin, CV gắn với hồ sơ, timeline | Nhóm khác chỉ cảnh báo duplicate tối thiểu |
| UC15 Pipeline | Owner/Lead FR13 | App active | Screening → interview → evaluation → propose decision | Transition sai/không owner → 409/403 |
| UC16 Final decision | Lead FR13 | App cùng nhóm | Duyệt offer/reject; xác nhận hired sau accept | Quota hết → chặn HIRED; potential cần consent |
| UC17 Schedule interview | Owner/Lead FR14 | Google calendar scope, app hợp lệ | Tạo record pending → create event → save external IDs → invite | External lỗi → retry/reconcile, không báo thành công giả |
| UC18 Update/cancel | Owner/Lead FR14 | Event tồn tại | Sửa/hủy → sync Google → cập nhật record | Event xóa ngoài Google → cảnh báo |
| UC19 Collect feedback | Owner/Lead, interviewer FR15 | Interview completed | Gửi link riêng → mở form → submit điểm/notes/recommendation | Expired/used/revoked → từ chối; resend token mới |
| UC20 Talent pool | Lead/Owner FR16 | Rejected potential, consent | Tạo entry expiry → suggest job → mời → ứng viên đồng ý → app mới | Expired/duplicate/closed → chặn |
| UC21 Email templates | HR FR17/18 | Scope được phép | Tạo/chọn mẫu → render preview → sửa → gửi Gmail | Missing var, token lỗi → không gửi; uncertain send → reconcile |
| UC22 Offboarding | Admin/Lead FR19 | Cần deactivate | Lead bàn giao app/job/event cùng nhóm, Admin revoke sessions, stop sync, revoke OAuth | Google không chuyển được event/form → manual remediation |
| UC23 Reports | Lead/Recruiter/Admin FR20 | Phạm vi quyền | Lọc job/group/time, tổng hợp app/hired/source | Không expose CV/mail nhóm khác; Admin account metrics |
