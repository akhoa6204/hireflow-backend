# Backend architecture

NestJS is deployed as one application. Feature modules wire controllers, business services and Prisma repositories. Controllers define HTTP roles and DTO boundaries. Services enforce membership, ownership and workflow state and use transactions for coupled changes. Scheduled jobs poll external services from the same runtime.

```mermaid
flowchart TB
    HTTP[Versioned REST API] --> Auth[Authentication and role guards]
    Auth --> Services[Business services]
    Services --> Repo[Prisma repositories]
    Repo --> DB[(PostgreSQL)]
    Services --> Providers[Google, Cloudinary and SMTP]
    Cron[Nest Scheduler] --> Services
```

Main domains are authentication, organization, jobs, applications, communication, interviews, talent and system configuration. Cross-domain decisions belong in services. See [database](DATABASE.md) and [authorization](RBAC.md).
