# 05 — PostgreSQL / Prisma
Xem `schema.prisma` (Prisma 6, PostgreSQL). ID UUID, UTC timestamps, enum cho trạng thái hữu hạn; JSON cho mapping, skills, raw source tối thiểu và job payload. Tiền đề: backend chỉ cấp UUID, không tin ID từ client. Không dùng public URL lưu CV.
## Data dictionary
| Table | Mục đích / khóa nghiệp vụ |
|---|---|
| User, Group | role, trạng thái, group membership; Lead unique theo group |
| Invitation, Session | hash token, expiry, used/revoked |
| Job, JobGroup, JobAssignment | job code, quota, group/recruiter assignment |
| GoogleAccount, GoogleForm, FormMapping | encrypted tokens, scopes, mapping questionId/option, checkpoint |
| EmailMessage | googleAccountId+externalId unique; thread và RFC headers |
| Candidate, Application | normalizedEmail unique; candidateId+jobId unique |
| Intake | source key unique, trạng thái, nguồn, proposed/selected job, snapshot, lỗi |
| Document | app, private storage key, hash, version, MIME |
| StatusHistory, DecisionProposal | actor, transition, proposal/review |
| Interview, Attendee | calendar/event IDs, lifecycle, attendees RSVP |
| FeedbackToken, Feedback | hash unique, one feedback/attendee |
| TalentEntry | rejected application unique, expiry, consent evidence |
| Template | group/personal, subject/body |
| Operation | external side effects retry/reconcile/lease |
## Constraints cần bổ sung migration SQL
```sql
CREATE UNIQUE INDEX one_lead_per_group ON "User" ("groupId") WHERE role = 'HR_LEAD' AND "groupId" IS NOT NULL AND status IN ('ACTIVE','INVITED','SUSPENDED');
ALTER TABLE "Job" ADD CHECK (headcount > 0);
ALTER TABLE "JobGroup" ADD CHECK (quota > 0);
ALTER TABLE "Document" ADD CHECK (size > 0 AND size <= 5242880);
ALTER TABLE "Interview" ADD CHECK ("endAt" > "startAt");
ALTER TABLE "Feedback" ADD CHECK (technical BETWEEN 1 AND 5 AND communication BETWEEN 1 AND 5 AND "problemSolving" BETWEEN 1 AND 5);
```
SQL trên chưa được chạy. Dùng transaction + lock Job trước quota thay đổi; khi HIRED lock JobGroup và Job theo thứ tự nhất quán Job → JobGroup; query count HIRED. Cần kiểm role, group, assignment, JobGroup.jobId = Application.jobId, template scope, ownership token, form mapping; DB FK đơn lẻ không bảo đảm toàn bộ. Có thể thêm composite FK/trigger sau. 
## Transaction intake
1. Upsert receipt by sourceKey; lease processing. Validate source, actor, job, group, mapping snapshot. Upload private file với key idempotent staging, không giữ DB lock trong network call.
2. Transaction upsert Candidate normalizedEmail (không overwrite profile tự động), insert Application unique; xử lý conflict bằng retry/re-read. Same group link intake & CV; cross group receipt restricted, không gắn CV ngoài quyền; owner giữ nguyên. Update receipt state + status history. Document version serialize bằng lock application. Cleanup staged file không được reference.
3. Advance checkpoint chỉ khi tất cả source đã lưu bền (pending/retry cũng được). Retry chỉ chạy receipt chưa terminal. External send/event create cần operation key và reconciliation, không blindly retry outcome unknown.
## Indexes & retention
Indexes cho application jobGroup/status, owner/status, email thread, intake state, talent expiry, operation state/nextAttempt. Token mã hóa bằng AEAD với key ngoài DB; invitation/session/feedback token lưu hash. Xóa/anonymize theo chính sách, không xóa candidate đang có app active; ghi nhận lỗi xóa storage. 
## Khởi tạo
`npm install prisma@6 @prisma/client@6`; đặt DATABASE_URL; `npx prisma validate --schema schema.prisma`; `npx prisma migrate dev --schema schema.prisma --name init`; tạo migration SQL bổ sung và chạy trên DB test. Schema chưa được chạy Prisma validate/migration thực tế.
