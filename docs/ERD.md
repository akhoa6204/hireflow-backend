# Data model overview

```mermaid
erDiagram
    Group o|--o{ User : contains
    Group ||--o{ JobGroup : receives
    Job ||--o{ JobGroup : allocates
    JobGroup ||--o{ JobAssignment : assigns
    User ||--o{ JobAssignment : holds
    Candidate ||--o{ Application : submits
    JobGroup ||--o{ Application : scopes
    Application ||--o{ Document : stores
    Application ||--o{ Interview : schedules
    User ||--o| GoogleAccount : connects
    GoogleAccount ||--o{ GoogleForm : owns
    GoogleAccount ||--o{ EmailMessage : caches
```

`JobGroup` binds a job to its recruitment group and quota. It also anchors group-scoped applications. Documents carry storage metadata and optional Drive backup status. Interview coordination is separate from the original Google organizer. See the [full Prisma schema](../prisma/schema.prisma).
