# 04 — ERD
```mermaid
erDiagram
  Group ||--o{ User : membership
  User ||--o{ Job : owns
  Job ||--o{ JobGroup : allocates
  Group ||--o{ JobGroup : participates
  JobGroup ||--o{ JobAssignment : assigns
  User ||--o{ JobAssignment : recruiter
  Candidate ||--o{ Application : applies
  Job ||--o{ Application : receives
  JobGroup ||--o{ Application : scope
  User ||--o{ Application : owns
  User ||--o| GoogleAccount : connects
  GoogleAccount ||--o{ GoogleForm : manages
  GoogleAccount ||--o{ EmailMessage : receives
  GoogleForm ||--o{ FormMapping : maps
  JobGroup ||--o{ FormMapping : targets
  Application ||--o{ Intake : sources
  Application ||--o{ Document : cv
  Application ||--o{ StatusHistory : changes
  Application ||--o{ DecisionProposal : proposes
  Application ||--o{ Interview : schedules
  Interview ||--o{ Attendee : includes
  Attendee ||--o{ FeedbackToken : authorizes
  Attendee ||--o| Feedback : submits
  Application ||--o| TalentEntry : retains
  User ||--o{ Template : creates
  Group ||--o{ Template : shares
  User ||--o{ Session : authenticates
  User ||--o{ Invitation : activates
```
Quan hệ optional: Intake có thể chưa có application; User chưa được gán group; group template có groupId, personal không có. Mỗi Application tham chiếu JobGroup và Job nhất quán. `JobGroup(jobId,groupId)` unique; `Application(candidateId,jobId)` unique toàn công ty; `JobAssignment(jobGroupId,userId)` unique. Lead unique có điều kiện theo group. Các FK và unique được thể hiện ở schema hoặc migration constraints trong 05.

## Data ownership
Candidate là định danh toàn công ty; không expose danh sách global cho HR. Application là đơn vị authorization theo JobGroup; document và status history phụ thuộc application. Intake chứa nguồn riêng của HR, cross-group duplicate có applicationId nội bộ nhưng API không expand chi tiết ngoài quyền. EmailMessage lưu metadata/body riêng theo GoogleAccount. FormMapping snapshot tại intake ngăn đổi lịch sử. Không cascade xóa hồ sơ nghiệp vụ khi deactivate user. 
