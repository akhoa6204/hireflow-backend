# 07 — UI Design / Wireframes
Desktop-first responsive SaaS; shadcn/ui table, dialogs, tabs, form labels, keyboard navigation. Layout: sidebar (collapsible), topbar breadcrumbs + avatar, content, toast. List server pagination + filters. Avoid exposing private Google data. All designs below are wireframes, not running UI.
## Navigation / routes
| Screen | Route | Role |
|---|---|---|
| Login / Activate | /login, /activate | Public |
| Dashboard | /dashboard | All, scoped widgets |
| Users / details | /users, /users/:id | Admin, Lead own team via My Team |
| Groups | /groups, /groups/:id | Admin |
| My Team | /team | Lead |
| Jobs / details | /jobs, /jobs/:id | Admin metadata, Lead/Recruiter scoped |
| Candidates | /applications, /applications/:id | Lead/Recruiter |
| My Forms | /forms, /forms/:id | Lead/Recruiter own; team monitoring tab for Lead |
| Inbox | /inbox | Lead/Recruiter own Gmail |
| Talent Pool | /talent-pool | Lead/Recruiter |
| Interviews | /interviews | Lead/Recruiter |
| Reports | /reports | Lead, recruiter basic dashboard |
| Profile | /profile | All, Google connect HR only |
| Feedback | /feedback?token=... | Public bearer |

## Layout samples
### Job list / detail (Lead)
```text
Jobs                     [New Job]
Search ___  Status [All]  Group [My group]
Code      Title          Status     Hired/Target   Deadline
JOB-001   Backend        OPEN       7/10           Dec 20
----------------------------------------------------------
JOB-001 Backend         [Edit] [Pause] [Close] [Duplicate]
JD | Group Allocation | Recruiters | Applications | Sources
Total 7/10  Group A 3/6   Group B 4/4
[Add Group] [Edit quota] (Admin or Job Owner only)
My Group recruiters: A1, A2 [Assign]
```
Admin sees group allocation and aggregate only, no application tab content. Other Lead sees read-only aggregate/JD, own group work. Recruiter sees assigned Job, sources and group applications. Close dialog explains pending applications; warning if open offers/interviews. Job archive/duplicate distinct confirmation.
### Inbox + review
```text
Inbox                  [Sync status] [Templates tab]
[Pending review] [Replies] [Unclassified] [Ignored]
List: sender | subject | timestamp | attachment
---------------------------------------------------
Email thread                         Application review
[JOB-001] Backend                    Suggested Job [JOB-001 v]
From: candidate@example.com           Candidate name / email
CV.pdf [Preview]                     Duplicate warning if any
[Reply]                              [Ignore] [Approve]
```
Approve disabled until valid selected job/CV; no auto create email intake. Cross-group duplicate shows minimal alert and no detail link. Reply allowed for application owner/Lead through own account, thread reply only where mailbox access valid. Inbox only personal, not group mailbox browser. Lead exception queue shows safe metadata.
### My Forms
```text
My Forms                     [Connect Form]
Form / mapped Jobs / sync status / last sync / error
IT Hiring   JOB-001, JOB-002    Connected  10:32
Wizard: [1 Paste edit URL] -> [2 Field Mapping] -> [3 Job Mapping] -> [4 Confirm]
Full name -> q1; Email -> q2; CV -> q4; Position -> q5
Backend choice -> JOB-001 (my group) ; Frontend -> JOB-002
[Connect] [Copy applicant link] [Sync now] [Disconnect]
```
Single job hides position mapping; multi-job requires radio/dropdown. Show missing scopes, mapping mismatch, expired token, closed jobs, import exceptions. HR Lead My Team Forms tab shows owner, status, last sync/error; no foreign token access.
### Application detail
```text
Candidates | Group scope     [My applications toggle]
Name | Job | Owner | Stage | Source | Updated
---------------------------------------------------------
Nguyen Van A  JOB-001    SCREENING       Owner: HR A
Overview | CV versions | Timeline | Interviews | Feedback
[Next stage] [Schedule interview] [Propose decision]
Lead: [Reassign] [Review proposal] [Confirm hired]
Other recruiter same group: read-only actions
```
CV preview via authorized backend; download fallback DOCX. Timeline shows receipt source and stage history, not private email body unless mailbox authorized. Terminal applications no stage editing.
### Interviews + feedback
```text
Calendar / List    [Schedule]
Candidate  Job     Time       Mode    RSVP        Status
A          Backend Dec 5      Online  1/2 yes     Scheduled
Dialog: date/time, duration, mode, location if offline, interviewer emails
[Create] -> Pending -> Scheduled + actual Meet link or error
[Reschedule] [Cancel] [Complete] [Send feedback link]
```
Public feedback: candidate name/job, three 1–5 scores, strengths, weaknesses, recommendation, submit. No login; expired/used/revoked screen; no other application info. Lead feedback view includes per-interviewer response and missing feedback.
### Talent pool
```text
Talent Pool    [Job filter] [Skill/Level] [Expires soon]
Candidate | Past job | Skills | Level | Expiry | Match
[Invite via email] -> Await response -> [Confirm consent & reapply]
```
No expired entry; no auto offer or automatic new application before consent.
### Templates
Inbox tab Templates: Group / Personal; name, subject, body, allowed variable chips, preview, save/copy. Group Lead create/edit, recruiter read/use/copy. Show missing variables inline; confirm actual email recipients and content before send.
### Admin / Team / Profile / Dashboard
Admin Users: invite dialog (role, group, email), status, Google connected indicator, deactivate checklist, reactivate. Groups: name, one Lead, member list, add eligible unassigned HR; block existing group membership. Lead My Team: members, workload, assignment, Forms status; reassign within group. Profile: password update and Google Connect/Reconnect/Disconnect; show granted services, scope missing, last sync; no Integration menu. Dashboard Admin account counts; Lead group quota/pipeline/source/Recruiter metrics; Recruiter own workload and group read permitted. Reports use date filter and metric definitions; no cross-group PII.
## UX states and acceptance
Every API query loading/skeleton, empty CTA, error retry, permission denied, token expired; mutation disable while pending and invalidate relevant TanStack Query keys. External operation pending not success. Confirm irreversible actions. Use text + color for status, WCAG contrast, labeled inputs. Routes guarded for UX but server is authority. No manual candidate-create button, no website apply page, no separate Settings/Permissions/Audit Logs/Integrations menus.
