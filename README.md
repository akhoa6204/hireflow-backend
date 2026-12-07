<img src="https://raw.githubusercontent.com/akhoa6204/hireflow-frontend/main/public/branding/hireflow-logo.svg" alt="HireFlow" width="220">

# HireFlow Backend

[Tiếng Việt](README.vi.md) · [Frontend repository](https://github.com/akhoa6204/hireflow-frontend) · [Live application](https://hireflow.io.vn/)

[![Backend CI and image release](https://github.com/akhoa6204/hireflow-backend/actions/workflows/ci-release.yml/badge.svg?branch=main)](https://github.com/akhoa6204/hireflow-backend/actions/workflows/ci-release.yml)

HireFlow is an applicant tracking system for recruitment teams. Its backend handles candidate intake, team-scoped hiring, CV storage, interview scheduling, and offer decisions. The production API base is `https://api.hireflow.io.vn/api/v1`. Local OpenAPI UI is served at `http://localhost:3000/docs` outside production.

## Contents

- [Product and access model](#product-and-access-model)
- [Architecture and data](#architecture-and-data)
- [Local setup](#local-setup)
- [Configuration](#configuration)
- [Testing and deployment](#testing-and-deployment)
- [Limitations and roadmap](#limitations-and-roadmap)
- [Documentation](#documentation)

## Product and access model

- **Admin** manages accounts, groups and integration settings, and can create jobs or review applications and interviews across groups.
- **HR Lead** operates their own group, creates jobs, handles applications and reviews eligible proposals. Lead replacement and work handover coordinate group membership, open work and interview responsibility.
- **Recruiter** works within their group and applicable job assignment or record ownership. A connected Gmail inbox belongs to its account holder.
- **Candidates and interviewers** interact through application channels, event invitations and supported public feedback links. Their interactions do not grant workspace membership.

New jobs have one responsible group. Intake supports Gmail, Google Forms and manual sources. Recruiters review routing suggestions before importing. Interviews can create Google Meet links through Calendar. CVs are stored in Cloudinary, with optional per-group Drive backup and retry status.

## Architecture and data

Node.js 24, TypeScript, NestJS, Prisma 6 and PostgreSQL 16. The API is a modular monolith organized around Nest modules, controllers, services and repositories. Zod validates business inputs. Google APIs, Cloudinary and SMTP are external integrations.

```mermaid
flowchart LR
    UI[React workspace] --> API[NestJS API]
    API --> DB[(PostgreSQL)]
    API --> G[Google APIs]
    API --> CV[Cloudinary]
    API --> SMTP[SMTP]
    Cron[Nest scheduled jobs] --> DB
    Cron --> G
    Cron --> CV
```

| Path | Responsibility |
| --- | --- |
| `src/module`, `src/controller` | Dependency wiring, API routes and role declarations |
| `src/service`, `src/repo` | Recruitment workflows, scoped queries and transactions |
| `src/common` | Authentication, validation, storage and shared helpers |
| `prisma/` | Models, migrations, bootstrap and fixture tools |
| `test/`, `integration/` | Unit tests and HTTP/DB integration tests |
| `deploy/windows/` | Image rollout, database backup and rollback tools |

See the [ERD](docs/ERD.md) and [API map](docs/API.md) for relationships and endpoint families.

## Local setup

Prerequisites are Node.js 24, npm, and PostgreSQL 16 or Docker Compose. Run these commands in the backend directory. The bundled Compose file provides local PostgreSQL. Use a development database and local-only credentials.

```bash
npm ci
cp .env.example .env
docker compose up -d postgres
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
npm run start:dev
curl -fsS http://localhost:3000/api/v1/health
```

Before starting, edit `.env`: set `JWT_SECRET`, a 64-hex-character `TOKEN_ENCRYPTION_KEY`, and your chosen `ADMIN_EMAIL` and `ADMIN_PASSWORD` for bootstrap. Bootstrap requires at least 12 password characters and does not send email. Use `npm run db:migrate` when authoring development migrations. Apply checked-in migrations using `db:migrate:deploy`. See [Testing](docs/TESTING.md) for isolated fictional data.

## Configuration

Infrastructure keys such as `DATABASE_URL`, `APP_ORIGIN`, `JWT_SECRET` and `TOKEN_ENCRYPTION_KEY` are server environment settings. `PORT` and `HOST` control binding. Admin bootstrap and fixture settings are used for their respective scripts. Provider settings such as Google OAuth, Picker, Cloudinary and SMTP are managed through **System Configuration**. Stored settings take precedence over matching environment defaults. See the [configuration reference](SYSTEM-CONFIGURATION.md).

## Testing and deployment

| Command | Purpose |
| --- | --- |
| `npm run lint` | Type checking |
| `npm test` / `npm run test:coverage` | Unit checks and coverage |
| `npm run build` / `npm start` | Compile and run the backend |
| `npm run db:validate` | Validate Prisma schema |
| `npm run test:integration` | HTTP and PostgreSQL tests against isolated `hireflow_test` |

[Backend CI](.github/workflows/ci-release.yml) performs dependency audit, quality checks, migration and integration checks, AMD64 image smoke testing and scanning. The main workflow can publish a verified image to GHCR. Production uses PostgreSQL and Docker Compose. An image containing pending migrations requires explicit operator approval, an immutable version and a backup before rollout. [Windows production runbook](deploy/windows/CI-CD-SETUP.md) · [Backup and restore](docs/BACKUP-RESTORE.md)

## Limitations and roadmap

- Google features depend on valid consent, permissions and the selected integration settings. See the [OAuth verification notes](GOOGLE-OAUTH-VERIFICATION.md) for scope and CASA considerations.
- Disconnecting Google clears stored credentials and attempts revocation. Imported records and existing Drive copies are handled separately.
- Internal interview handover preserves the original Google Calendar organizer.
- Candidate improvements for future work include narrower Drive intake consent and documented end-to-end data deletion verification. These are follow-up items.

## Documentation

| Topic | Reference |
| --- | --- |
| Architecture and operations | [Architecture](docs/ARCHITECTURE.md) · [Background operations](docs/BACKGROUND-OPERATIONS.md) · [Deployment](docs/DEPLOYMENT.md) |
| Business and authorization | [Rules](docs/BUSINESS-RULES.md) · [Use cases](docs/USE-CASES.md) · [Workflows](docs/BUSINESS-WORKFLOWS.md) · [RBAC](docs/RBAC.md) |
| Data and providers | [Database](docs/DATABASE.md) · [ERD](docs/ERD.md) · [Google](docs/GOOGLE-INTEGRATION.md) · [Storage](docs/STORAGE.md) |
| API and security | [API](docs/API.md) · [Authentication](docs/AUTHENTICATION.md) · [Security](docs/SECURITY.md) |
| Configuration and support | [SystemConfig](SYSTEM-CONFIGURATION.md) · [Testing](docs/TESTING.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) |
| User guide | [Admin and HR Lead guide in Vietnamese](HUONG-DAN-HIREFLOW-ADMIN-HR-LEAD.md) |

Maintained by [Anh Khoa](https://github.com/akhoa6204).
