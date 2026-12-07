# API map

Use the `/api/v1` base. Swagger UI is available under `/docs` outside production. Controllers below define request shapes and access. Consult the corresponding service for ownership rules, side effects and conflicts.

| Area | Source |
| --- | --- |
| Login, refresh, invitations and password changes | [Authentication controller](../src/controller/auth.controller.ts) |
| Users, groups and succession | [Organization controller](../src/controller/organization.controller.ts) |
| Jobs and allocations | [Jobs controller](../src/controller/jobs.controller.ts) |
| Applications and documents | [Applications controller](../src/controller/applications.controller.ts) |
| Intake, mailbox and forms | [Communication controller](../src/controller/communication.controller.ts) |
| Interviews and feedback | [Interviews controller](../src/controller/interviews.controller.ts) |
| Talent | [Talent controller](../src/controller/talent.controller.ts) |
| Google and configuration | [Google controller](../src/controller/google.controller.ts) · [SystemConfig controller](../src/controller/system-config.controller.ts) |

`GET /api/v1/health` is the runtime health endpoint.
