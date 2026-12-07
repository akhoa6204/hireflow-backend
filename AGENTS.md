# Working on HireFlow

- Follow existing module and component boundaries, TypeScript conventions and package scripts. Keep changes focused.
- Preserve recruitment rules, stage transitions and provider workflows unless the task explicitly changes them.
- Enforce permissions on the backend. Check role, group, assignment and ownership independently when they apply.
- Use synthetic data and a disposable local database for tests. Keep production credentials and production databases out of test runs.
- Review migration SQL for compatibility and conflicts. Do not reset shared environments. Follow the deployment and backup runbooks for authorized production changes.
- Change CI/CD or deploy only when requested. Do not include credentials, live applicant records or real CVs in commits, screenshots, fixtures or logs.
