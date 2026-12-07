# Backend troubleshooting

| Symptom | First check |
| --- | --- |
| API unavailable | Health endpoint, container status and backend logs |
| Migration blocked | Target database, Prisma journal, image migration checksums and operator approval |
| OAuth redirect error | Exact callback URI, client ID and effective SystemConfig |
| CV unavailable | Application authorization, document key and Cloudinary delivery settings |
| Drive backup paused | Account grant, selected folder, write permission and per-CV retry status |
| Inbox or Calendar out of date | Google grant, enabled sync flag and scheduled worker logs |

[Windows troubleshooting](../deploy/windows/TROUBLESHOOTING.md) · [Configuration](../SYSTEM-CONFIGURATION.md)
