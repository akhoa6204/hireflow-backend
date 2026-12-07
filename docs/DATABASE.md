# Database

PostgreSQL and Prisma model organization, recruitment and external-provider state. [Schema](../prisma/schema.prisma) and [migration history](../prisma/migrations) are the authoritative definitions.

Use a disposable local database to validate migrations. Generate Prisma Client after a schema change. Review SQL, compatibility with the running release and constraint changes before a production rollout. Production uses checked-in migrations, an explicit image version and a verified backup. See [ERD](ERD.md) and [backup and restore](BACKUP-RESTORE.md).
