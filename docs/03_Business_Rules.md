# 03 — Business Rules
## Identity & access
BR01 Single organization; role cố định. Admin không có quyền CV/email mặc định. Lead chỉ quản lý group mình, recruiter xem application toàn nhóm, chỉ owner xử lý; Lead có thể xử lý thay. Mailbox cá nhân chỉ chủ mailbox truy cập, lịch sử ứng tuyển hiển thị metadata phù hợp, nội dung email không tự chia sẻ. CV cross-group chỉ bản nộp thuộc nhóm được phép.
BR02 Một HR tối đa một group; một Lead/group; role và membership kiểm tra trong transaction. Không chuyển thành viên khi còn assignment/application/event chưa bàn giao. Không chuyển application giữa group. Không xóa user lịch sử.
BR03 Invitation 24h, token random 32 bytes/hash, consume atomically. Session rotation/revoke; mọi guard kiểm ACTIVE. Admin seed từ env, không mật khẩu mặc định.
## Jobs
BR04 Job ID duy nhất cho một đợt. DRAFT→OPEN; OPEN→ON_HOLD/CLOSED; ON_HOLD→OPEN/CLOSED; CLOSED→OPEN (cùng đợt) hoặc ARCHIVED; ARCHIVED terminal. Duplicate tạo DRAFT ID/code mới, copy JD/skills, không copy quota/assignment/app mặc định.
BR05 Group-job unique, allocation >0; sum allocation <= headcount; headcount không giảm dưới allocated. Không giảm quota dưới HIRED, không remove group có lịch sử app (deactivate assignment thay vì delete). Job Owner/ Admin thêm group; chỉ owner lifecycle. Quota check khi HIRED khóa row jobGroup trong transaction; deadline và quota chỉ cảnh báo, không tự close. D01–D09 xem README.
BR06 Job assignment thuộc đúng jobGroup; owner app phải là thành viên ACTIVE có assignment; HR Lead xử lý thay không đổi owner. Khi owner không hợp lệ đưa intake vào exception, không tự chuyển group.
## Intake
BR07 Forms owner cá nhân, mapping lưu questionId; option text chính xác map tới JobGroup được phép, khuyến nghị chứa mã Job. SINGLE_JOB hoặc MULTIPLE_JOBS; mỗi response chọn một. Không đổi nghĩa lịch sử: snapshot mapping tại intake; thay option cho đợt mới, không remap response đã nhập. Form edits thiếu mapping → pause/import exception. Form upload thường yêu cầu Google login.
BR08 Gmail gợi ý job code trước, tên normalized sau; ambiguity chọn thủ công. Chỉ job được giao; không tự approve. Reply nhận dạng bằng mailbox+thread và headers, không suy đoán chỉ vì keyword. Ignore không phải REJECTED. Approve từ dữ liệu email không phải nhập tay hồ sơ mới.
BR09 Source keys: form:<formId>:<responseId>; mail:<mailboxId>:<gmailMessageId>; reinvite:<poolEntryId>:<jobId>. Unique key; raw payload tối thiểu, không lưu token. Store pending trước checkpoint; retry không tạo trùng.
BR10 Candidate normalized email trim/lowercase (không bỏ dấu chấm/+ Gmail), unique; khác email cùng phone flag review, không auto merge. App unique candidate+job toàn công ty. First successful valid transaction wins owner/group; duplicate same group liên kết submission/CV mới, không reset status. Duplicate cross-group ghi receipt restricted cho nhóm nguồn, không tự lộ CV/mail hay đổi owner; cảnh báo group/owner tối thiểu theo quyền. Không gắn file cross-group cho nhóm kia mặc định (D07). Candidate global profile không bị ghi đè bởi submission trùng.
BR11 Job non-OPEN hoặc quota đầy: pending exception; Lead quyết định reopen/ignore, quota điều chỉnh trước tiếp nhận nếu cần. Form invalid CV/phone/email/mapping → retry hoặc resolve từ dữ liệu nguồn. Không tạo app tay.
BR12 CV PDF/DOCX <=5MB; kiểm magic bytes/ZIP structure, không tin extension, hạn chế decompression, scan nếu có; sha256 dedup trong cùng app, version tăng khi khác. Private delivery, auth proxy/signed URL ngắn hạn; xóa reference trước, chỉ xóa physical blob khi không còn reference. Xóa Cloudinary không xóa nguồn Google.
## Pipeline
| From | To | Actor / điều kiện |
|---|---|---|
| NEW | SCREENING | Owner/Lead |
| SCREENING | INTERVIEW | Owner/Lead, lịch có thể tạo sau |
| INTERVIEW | EVALUATION | Owner/Lead, ít nhất một interview completed |
| EVALUATION | OFFER | Lead duyệt đề xuất |
| OFFER | HIRED | Lead, candidate accept + quota |
| NEW/SCREENING/INTERVIEW/EVALUATION/OFFER | REJECTED | Lead, reason, potential flag |
| NEW/SCREENING/INTERVIEW/EVALUATION/OFFER | WITHDRAWN | Owner/Lead, candidate withdraw hoặc từ chối offer |
BR13 Không reset terminal; Job mới → app mới. Ghi status history actor/time/reason; Recruiter submit decision proposal riêng, không tự chuyển OFFER/HIRED/REJECTED. Không tự gửi email quyết định. Feedback hỗ trợ quyết định, không auto score tuyển.
## Interview, email, talent
BR14 Start < end, online Meet link chỉ khi Google tạo thành công; offline location required. Calendar event lifecycle PENDING/SCHEDULED/COMPLETED/CANCELLED/ERROR; RSVP riêng accepted/declined/tentative/needsAction. Không suy ra attendance. Calendar invite không có feedback nội bộ.
BR15 Feedback token per attendee interviewer, hash, 72h, single-use atomic; GET không consume; resend revoke active token; chỉ gửi sau completed. Link bearer có thể bị forward, không xác minh tuyệt đối danh tính; rate limit, HTTPS, không log URL. Scores 1–5, recommendation enum.
BR16 Group template Lead edit, member use/copy; personal owner edit/use. Allowlist variables, preview escaped, missing var chặn send; reply dùng proper thread/headers. Không tự retry send khi outcome không rõ.
BR17 Pool entry từ REJECTED potential + consent evidence; 2 calendar months, timezone nghiệp vụ, clamp cuối tháng; query expiresAt > now; job match skill overlap/level, group source scope; consent reapply evidence trước new app, old app không đổi. Expiry remove pool access, xóa/ẩn danh dữ liệu chỉ khi không còn legal/active references; retention ngoài pool chưa chốt.
BR18 Offboarding: chuyển app trong nhóm, form/event external quyền riêng; deactivate revoke ATS sessions, stop cron immediately, revoke OAuth best-effort tracked; old mailbox replies cần forwarding ngoài hệ thống. Không giả định chuyển ownership Google từ DB.
