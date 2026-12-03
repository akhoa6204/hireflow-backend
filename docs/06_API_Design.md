# 06 — REST API Design
Base `/api/v1`, JSON, UTC ISO8601, UUID internal ID. Bearer ATS JWT except public invite/login/feedback; refresh via HttpOnly Secure SameSite cookie + CSRF/origin checks. Google token never leaves backend. Response success `{data, meta?}`; errors `{error:{code,message,details?},requestId}`. List `page=1&limit=20` (max100), filters by allowed scope; 400 invalid DTO, 401 auth, 403 forbidden, 404 missing/hidden resource, 409 conflict, 422 semantic issue, 429 rate limit, 502 external dependency. External commands return 202 + operationId if pending; poll operation by actor/scope. All mutating routes validate ownership and state, no trust client role/group.

Legend A=Admin, L=HR Lead, R=Recruiter; O=application owner or Lead of group, J=Job Owner, M=member of application group (read), X=public token holder. L/R operations on own Google connection; L also acts within assigned group scope. All path IDs internal except Google callback.

| Method / Path | Actor | Request or query | Result |
|---|---|---|---|
| POST /auth/login | public | email,password | JWT + refresh cookie |
| POST /auth/refresh | session | cookie | rotated session |
| POST /auth/logout | session | cookie | 204 |
| POST /auth/accept-invite | X | token,password | account activated |
| GET /me | A/L/R | — | profile, group, role |
| PATCH /me | A/L/R | fullName | profile |
| POST /me/password | A/L/R | current,newPassword | revoke other sessions |
| GET /users | A/L | status,groupId | scoped accounts |
| POST /users/invitations | A/L | email,fullName,role,groupId | invite operation |
| PATCH /users/:id | A | fullName,role | validated update |
| POST /users/:id/deactivate | A | reason | revoke + operation |
| POST /users/:id/reactivate | A | — | ACTIVE; OAuth reconnect |
| GET /groups | A/L/R | — | permitted groups |
| POST /groups | A | name | group |
| PUT /groups/:id/members/:userId | A/L | — | membership |
| DELETE /groups/:id/members/:userId | A/L | — | 204 after handover |
| GET /jobs | A/L/R | status,groupId,assigned | scoped jobs, Admin metadata |
| POST /jobs | L | title,department,description,skills,level,headcount,deadline | DRAFT |
| GET /jobs/:id | A/L/R | — | scoped detail, aggregate quota |
| PATCH /jobs/:id | J | title,description,skills,level,headcount,deadline | job |
| POST /jobs/:id/transition | J | to,reason | job |
| POST /jobs/:id/duplicate | J | — | new DRAFT |
| PUT /jobs/:id/groups/:groupId | A/J | quota | jobGroup |
| DELETE /jobs/:id/groups/:groupId | A/J | — | deactivate if eligible |
| PUT /job-groups/:id/recruiters/:userId | L | — | assignment |
| DELETE /job-groups/:id/recruiters/:userId | L | — | deactivate if no active work |
| GET /google/status | L/R | — | safe status/scopes |
| POST /google/connect | L/R | requestedServices | OAuth URL |
| GET /google/callback | public state | code,state | redirect UI |
| POST /google/disconnect | L/R | — | stop sync/revoke operation |
| POST /forms/inspect | L/R | editUrl | formId, questions, options |
| GET /forms | L/R | status | own forms; Lead group status only |
| POST /forms | L/R | externalId,mode,fieldMapping,jobMappings,responseUrl | validated connection |
| PATCH /forms/:id | owner | fieldMapping,jobMappings,responseUrl | updated mapping |
| POST /forms/:id/sync | owner | — | queued operation |
| POST /forms/:id/disconnect | owner | — | disconnected |
| GET /inbox/messages | L/R | classification,threadId | own mailbox messages |
| GET /inbox/messages/:id | mailbox owner | — | message, attachments, suggestion |
| GET /intakes | L/R | source,status | own receipts or Lead group exceptions, redact mailbox content |
| POST /intakes/:id/approve | source owner or Lead group | jobGroupId | imported/duplicate receipt |
| POST /intakes/:id/ignore | source owner or Lead group | reason | ignored |
| POST /intakes/:id/retry | source owner or Lead group | — | retry operation |
| GET /applications | M | jobId,status,ownerId,search | group-scoped applications |
| GET /applications/:id | M | — | detail, documents, histories, permitted feedback |
| PATCH /applications/:id/profile | O | skills,level | app-specific profile |
| PUT /applications/:id/owner | L | recruiterId | same-group reassignment |
| POST /applications/:id/transition | O/L | to,reason | allowed transition; final Lead only |
| POST /applications/:id/proposals | O | proposedStatus,reason,potential | pending decision |
| POST /proposals/:id/review | L | approve,reason,consentEvidence? | decision + transition |
| GET /documents/:id/download | M | — | authorized file proxy or short-lived URL |
| POST /applications/:id/interviews | O | startAt,endAt,timezone,mode,location,interviewerEmails | pending interview + operation |
| GET /interviews | M | from,to | group schedule |
| PATCH /interviews/:id | O | dates,location,mode,interviewerEmails | external update operation |
| POST /interviews/:id/cancel | O | reason | cancel operation |
| POST /interviews/:id/complete | O | — | completed |
| POST /interviews/:id/feedback-links | O | attendeeIds | send operation |
| GET /public/feedback | X | token | minimal candidate/job context, no secrets |
| POST /public/feedback | X | token,technical,communication,problemSolving,strengths,weaknesses,recommendation | feedback, consume token |
| GET /talent-pool | L/R | jobId,skills,level | nonexpired group entries |
| POST /talent-pool/:id/reinvite | L/R authorized | jobGroupId,consentEvidence | app after candidate consent, or duplicate |
| POST /talent-pool/:id/revoke | L | reason | remove pool access |
| GET /templates | L/R | scope | group + own |
| POST /templates | L/R | scope,name,subject,body | template |
| PATCH /templates/:id | creator/Lead group | name,subject,body | updated |
| DELETE /templates/:id | creator/Lead group | — | 204 |
| POST /templates/:id/preview | L/R | applicationId,interviewId? | rendered subject/body |
| POST /applications/:id/emails | O | subject,body,replyToMessageId?,idempotencyKey | send operation |
| GET /reports/recruitment | L/R | jobId,from,to | scoped metrics |
| GET /reports/accounts | A | — | counts only |
| GET /operations/:id | authorized requester | — | safe operation state |

## Example contracts
### Form connection
`POST /forms` body (IDs abbreviated for readability):
```json
{"externalId":"google-form-id","mode":"MULTIPLE_JOBS","fieldMapping":{"fullName":"q1","email":"q2","phone":"q3","cv":"q4","job":"q5"},"jobMappings":[{"optionValue":"[JOB-001] Backend","jobGroupId":"jg1"},{"optionValue":"[JOB-002] Frontend","jobGroupId":"jg2"}],"responseUrl":"https://docs.google.com/forms/d/e/example/viewform"}
```
201 data: `{id,status:"CONNECTED",lastSyncAt:null}`. SINGLE_JOB mapping uses reserved option `__SINGLE__`; backend reads actual form definition, rejects unauthorized jobs or question type mismatch.
### Gmail approval
`POST /intakes/i1/approve` body `{ "jobGroupId":"jg1" }`. 200 data `{status:"IMPORTED",applicationId:"app1"}` or `{status:"DUPLICATE",sameGroup:false,ownerGroupName:"Group A"}`; omit applicationId across groups. 409 `JOB_NOT_OPEN`, 422 `CV_INVALID`, 403 `JOB_NOT_ASSIGNED`. Source candidate fields extracted and reviewed; not arbitrary manual create. Source receipt remains pending on retryable failure.
### Interview
`POST /applications/app1/interviews` body `{ "startAt":"2026-12-05T02:00:00Z", "endAt":"2026-12-05T03:00:00Z", "timezone":"Asia/Ho_Chi_Minh", "mode":"ONLINE", "interviewerEmails":["lead@example.com"] }`. 202 `{data:{interviewId:"iv1",operationId:"op1",status:"PENDING"}}`; candidate email loaded server-side. Meet may be pending; only show actual link after success.
### Quota
`PUT /jobs/j1/groups/g1` `{ "quota":6 }`. 409 `{error:{code:"HEADCOUNT_EXCEEDED",message:"Tổng chỉ tiêu vượt headcount"}}`. Serialize changes and hired confirmation. No client-supplied hired count.
### Final decision
`POST /proposals/p1/review` `{ "approve":true,"reason":"Đạt yêu cầu" }`; offer/reject transition and history atomic; consent evidence mandatory to enter pool. `HIRED` requires accepted offer evidence in transition reason and quota availability. 

## Backend contracts not exposed as public endpoints
Scheduler Gmail/Forms/Calendar polls; process intake uses persistent operation lease. Feedback expiry and talent retention run independently. Server-generated idempotency keys for external operations; verify request actor scope on retries. No public endpoint for creating candidate/application outside source approval or consent-based reinvite. No endpoint accepts Google access token from frontend.
