# Security and privacy

- Keep database, signing, encryption and provider secrets on the server. Restrict production credentials and backups to authorized operators.
- Report possible authorization defects privately. Include a synthetic reproduction and the affected role or endpoint. Avoid sharing applicant data, tokens or live credentials.
- Treat Gmail data, CVs and interview feedback as sensitive. Verify group and owner boundaries, and retain provider copies only as required.
- Google tokens and sensitive SystemConfig values are encrypted before storage. Disconnect removes local credentials and attempts provider revocation. Handle already imported records and external copies under the appropriate deletion process.

[Privacy Policy](https://hireflow.io.vn/privacy) · [Data deletion](https://hireflow.io.vn/data-deletion) · [RBAC](RBAC.md)
