# Business rules

- A newly created job belongs to one recruitment group. Existing historical allocations are retained. Group assignment and quota are separate from authorization to operate on a specific application.
- A lead's group scopes job administration and team operations. Recruiters use assigned jobs and owned applications where required. The Admin role provides organization-wide visibility, subject to endpoint-specific restrictions.
- Inbound email matching proposes a position. An operator validates the candidate and destination job before import. The database constrains duplicate candidate/job applications and duplicate provider source keys.
- Hiring stages are validated by the service. Approval, recorded feedback, quota and current state can constrain later actions. Check the [workflow](BUSINESS-WORKFLOWS.md) for the standard path.
- Group departure, role changes and lead replacement are explicit operations. A pending handover can require reassignment of open work before removal. An internal interview transfer preserves the source Calendar event.
