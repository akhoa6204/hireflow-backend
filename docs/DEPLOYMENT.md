# Backend deployment

GitHub Actions verifies quality and the Linux AMD64 image before publication. Docker Compose runs the backend and PostgreSQL. The backend starts with `prisma migrate deploy` and then starts Nest. Check `GET /api/v1/health` after rollout.

Use the existing operator workflow for production: inspect the pending migration plan, use an immutable release, create and verify the backup, then confirm backend health and Prisma status. [Compose](../docker-compose.prod.yml) · [Windows release runbook](../deploy/windows/CI-CD-SETUP.md)
