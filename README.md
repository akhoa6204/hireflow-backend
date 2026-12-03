# HireFlow ATS v1.0 — Backend

> Local development note: the internal documentation, test suites and helper scripts are kept separately. The demo and test commands below require those local files.

![HireFlow — Recruitment simplified.](../hireflow-frontend/public/branding/hireflow-logo-with-tagline.svg)

NestJS 10, TypeScript, PostgreSQL 16 and Prisma 6. The frontend lives in the sibling `hireflow-frontend` checkout. See the [completion report](audit/FINAL_COMPLETION_REPORT.md) and [traceability matrix](audit/REQUIREMENTS_TRACEABILITY_MATRIX.md) for current evidence and open requirements.

## Run the regular development stack

Install Node.js 22+ and Docker. Copy `.env.example` to `.env` only when the file does not already exist. Configure unique secrets and an admin password. Generate a key with `openssl rand -hex 32`.

```bash
npm ci
docker compose up -d
npm run db:validate
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
npm run start:dev
```

The API defaults to port 3000 and the Compose PostgreSQL host port is 5433. Health is `/api/v1/health`; Swagger is `/docs` outside production. Login, refresh and logout expect the configured `APP_ORIGIN` header. Keep the frontend origin at `http://localhost:5173` for the regular Vite command.

## Add fictional sample data to local development

For a single workspace at `http://localhost:5173`, keep `DATABASE_URL` pointing to local `hireflow`. Run `npm run db:seed:local-samples` after the migrations. This adds the fictional sample records alongside existing records. Set `HIREFLOW_LOCAL_SAMPLE_DOCUMENTS=true` in the backend `.env` to enable the built-in fictional CVs and bind the backend to localhost. Start with `npm run start:dev`. The normal Gmail, Calendar and SMTP paths use their configured credentials.

## Run a private demo or tests

Create separate local databases once. If one already exists, keep it and start with migration deployment. These commands do not reset either database.

```bash
docker compose exec -T postgres createdb -U hireflow hireflow_demo
docker compose exec -T postgres createdb -U hireflow hireflow_test
node scripts/with-local-db.cjs hireflow_demo npm run db:migrate:deploy
node scripts/with-local-db.cjs hireflow_demo npm run db:seed:demo
node scripts/with-local-db.cjs hireflow_demo npm run db:seed:verify
node scripts/with-local-db.cjs hireflow_test npm run db:migrate:deploy
node scripts/with-local-db.cjs hireflow_test npm run db:seed:demo
npm run build
npm run lint
npm test
npm run test:coverage
npm run test:integration
```

Run the demonstration backend from the built files:

```bash
node scripts/with-local-db.cjs hireflow_demo node dist/main.js
```

Use the [demo accounts](audit/DEMO_ACCOUNTS.md) only on loopback. The fixture launcher forces sync off, enables a local fictional document adapter, and prevents live OAuth/SMTP actions. `DEMO_REFERENCE_DATE` controls fixture dates on first seed. Existing fixture IDs retain their recorded dates on rerun.

## Gmail intake

With Gmail connected and `SYNC_ENABLED=true`, the backend checks for incoming email with PDF or DOCX attachments and the code of an open Job allocated to the connected user's group in its subject. These messages appear in **Inbox → Application review**. The **HireFlow** Gmail label can still be used to explicitly include mail without a Job code.

## Integrations and remaining work

Start with [integration setup](audit/INTEGRATION_SETUP.md) and the presence-only command `node scripts/check-integrations.cjs`. Live provider testing must use an explicitly authorized test account and synthetic data. The audit distinguishes mock verification from live verification.

The local app supports the planned endpoint paths, with contract and acceptance gaps recorded in [API coverage](audit/API_COVERAGE.md) and [implementation gaps](audit/IMPLEMENTATION_GAPS.md). Keep real applicant documents out of this demo until the live storage and operational protections are verified.
