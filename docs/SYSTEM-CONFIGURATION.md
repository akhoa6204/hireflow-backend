# System configuration

| Class | Variables and values |
| --- | --- |
| Server infrastructure | `DATABASE_URL`, `APP_ORIGIN`, `PORT`, `HOST`, `NODE_ENV` |
| Server secrets | `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY` and database credentials |
| Bootstrap only | `ADMIN_EMAIL`, `ADMIN_PASSWORD` for `npm run db:seed` |
| Fixture runs only | `HIREFLOW_DEMO_SEED`, `HIREFLOW_LOCAL_SAMPLE_SEED`, `HIREFLOW_LOCAL_SAMPLE_DOCUMENTS`, `DEMO_REFERENCE_DATE` |
| Runtime settings | Google OAuth and Picker, Cloudinary, SMTP, company details and integration toggles |
| Production Compose | `POSTGRES_PASSWORD` and `BACKEND_PORT` are supplied by the production deployment environment |

Environment values initialize deployment infrastructure and act as defaults for recognized provider settings. Database SystemConfig values take priority for those provider settings. Sensitive values are stored encrypted and masked in Admin listing responses. Picker's restricted browser key is intentionally delivered to eligible frontend users when Picker is opened.

See the [maintained configuration runbook](../SYSTEM-CONFIGURATION.md), the [registry](../src/common/system-config-registry.ts) and the [environment template](../.env.example).
