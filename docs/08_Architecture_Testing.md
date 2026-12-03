# 08 — Architecture, testing, implementation roadmap
## Architecture
React + TS + Tailwind + shadcn + TanStack Query (Redux Toolkit only if global client state warrants) → NestJS REST → Prisma/PostgreSQL. Nest Schedule calls Google adapter services; private Cloudinary file adapter. Docker Compose for API/web/DB; SMTP transactional account invites (D08). `googleapis` with separate OAuth client per operation/user. No Redis or microservices.
```text
backend/src/
  auth/ users/ groups/ jobs/ assignments/
  candidates/ applications/ intake/ documents/
  google-auth/ google-forms/ gmail/ calendar/
  interviews/ feedback/ talent-pool/ templates/ reports/
  scheduler/ operations/ common/{guards,filters,validation,crypto}/
frontend/src/
  app/ routes/ features/{auth,users,groups,jobs,applications,forms,inbox,interviews,talent,templates,reports,profile}/
  shared/{api,ui,types}/
```
Controller validates DTO and guard; service enforces business rules; repository Prisma; integrations adapters isolate external API; all sources go through IntakeService, DocumentService, ApplicationService. Scheduler uses PostgreSQL lease/advisory lock, persistent operation state, bounded retries with backoff. Never run duplicate overlapping polling for same source. Poll every 2 min; separate expiry tasks. Gmail incremental checkpoint and resync strategy; Forms list with timestamp overlap, pagination and responseId dedup. Source config changes require revalidation; no silent remap of pending historical response. Calendar polling only active/relevant interviews. HTTP timeouts and retry classification; monitor counts/errors without tokens.
## Environment / setup
DATABASE_URL, JWT_SECRET, JWT_REFRESH_SECRET or opaque refresh token settings, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, TOKEN_ENCRYPTION_KEY, CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET, SMTP_URL, APP_URL, FRONTEND_URL. Never commit .env. OAuth scopes least needed: Gmail readonly/send, Forms body.readonly/responses.readonly, Drive read scope appropriate to actual uploaded files, Calendar events, OpenID/email for account binding. Test OAuth consent with explicit test users; Google restricted scopes/verification and refresh lifetime may affect production. Google Forms upload file must be created manually. Use fake CVs and test inboxes only.
## Acceptance test matrix (Jest/Supertest + mocks)
| Test | Scenario | Expected |
|---|---|---|
| T01 | Invite token expired / reuse | rejected; no duplicate activation |
| T02 | Deactivated user presents valid JWT | denied |
| T03 | Recruiter already group A assigned B | 409 |
| T04 | Concurrent quota edits exceed target | only legal total persists |
| T05 | Lead B tries close Job owned A | denied |
| T06 | Recruiter maps form to unassigned Job | denied |
| T07 | Form option renamed / missing mapping | exception, no wrong app |
| T08 | Form same response retried | one intake/application |
| T09 | Same candidate + Job submitted via both sources concurrently | one app; owner unchanged |
| T10 | Cross-group duplicate | minimal warning, no CV/mail leakage |
| T11 | Same phone different email | flag, no auto merge |
| T12 | Same candidate new Job | new application |
| T13 | Gmail suggested Job then Ignore | no app, not rejected candidate |
| T14 | Candidate reply with CV | attach to existing conversation, no new app |
| T15 | Same CV hash / changed CV | dedup / new version |
| T16 | Malformed or oversize file | reject/quarantine, no public URL |
| T17 | Group peer tries change app stage | denied, read allowed |
| T18 | Lead reassigns across group | denied |
| T19 | Concurrent HIRED confirmations at remaining quota 1 | one succeeds |
| T20 | Deadline elapsed | warning, no auto close |
| T21 | Calendar API fails or pending Meet | pending/error, no fabricated link |
| T22 | RSVP accepted | interview not auto completed |
| T23 | Feedback token GET then concurrent POST | GET not consume, one POST succeeds |
| T24 | Feedback after 72h / resend old token | denied |
| T25 | Pool expiry end-month / other active app | expiry clamped, active app retained |
| T26 | Recruiter edits group template | denied, personal copy allowed |
| T27 | Refresh Google token invalid | reconnect required, other accounts continue |
| T28 | Crash after intake durable save before checkpoint | replay safe |
| T29 | Deactivate with pending app | handover required; emergency suspend blocks access |
| T30 | Admin tries download CV | denied |

Integration smoke tests with test Google accounts: consent callback, Forms inspect/list file response, Drive file download, Gmail send/receive/thread, Calendar invite/RSVP/Meet, Cloudinary private access, revoke OAuth. No live tests performed yet. Verify Prisma schema and migration SQL, OpenAPI generation after controllers implemented.
## Development roadmap (suggested 8 weeks, adjust to time)
1. Week 1: repo, Docker, schema, auth/invites, roles/groups, guards.
2. Week 2: Jobs/JobGroups quota, recruiter assignment, lifecycle.
3. Week 3: candidate/application/intake/document core, dedup/concurrency tests with fixtures.
4. Week 4: OAuth + Gmail poll/review/inbox/templates.
5. Week 5: Forms inspect/mapping/poll, Drive import, exception retries.
6. Week 6: Calendar interviews/feedback and operations reliability.
7. Week 7: Talent Pool, offboarding, dashboard/reports.
8. Week 8: integration smoke, security, tests, Docker deployment, demo README.
Demo narrative: create two groups, job 10 quota 6+4, personal forms and mail, duplicate across group, approve mail, schedule interview, collect secure feedback, approve hire, show quota, pool and offboarding. Use fake data and avoid exposing credentials. 
