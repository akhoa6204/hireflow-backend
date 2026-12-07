# Role-based access control

Authorization combines role, group membership, job assignment and ownership. A hidden UI action is never an API permission check.

| Area | Admin | HR Lead | Recruiter |
| --- | --- | --- | --- |
| Users and team configuration | Company-wide account and group operations | Own-group member operations where exposed | Own profile and team view |
| Jobs | Company-wide management and group selection on creation | Creation and management scoped to group | Read within authorized recruiting scope |
| Applications | Company-wide visibility | Group-scoped visibility | Ownership and assignment restrictions apply |
| Calendar | Company-wide visibility | Group operations subject to organizer checks | Own authorized application or coordination scope |
| Gmail | Personal mailbox access is scoped to connected account | Own connection | Own connection |
| Forms | Company catalog | Group catalog and owned connections | Own connections |
| Drive backup | Group configuration and status | Configure and retry for own group | Per-document status within application scope |
| SystemConfig | Admin-only | Runs with approved provider configuration | Runs with approved provider configuration |

Use controller role annotations for route eligibility and inspect service predicates for a specific action. Examples include [application access](../src/common/core.ts), [organization](../src/service/organization.service.ts) and [interviews](../src/service/interviews.service.ts).
