# Backend testing

Run `npm run db:generate`, `npm run lint`, `npm test` and `npm run build`. For integration tests use an isolated PostgreSQL database named `hireflow_test`. Apply migrations, set `HIREFLOW_DEMO_SEED=1`, seed with `npm run db:seed:demo` and execute `npm run test:integration`. Set provider integrations and background sync off for fixture runs. The GitHub workflow contains the full environment pattern.

Use fictional records only. Production PostgreSQL, credentials and email delivery are outside the test workflow. [CI manifest](../.github/workflows/ci-release.yml) · [Fixtures](../prisma/demo-seed.ts)
