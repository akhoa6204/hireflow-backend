# Backup and restore

Use the production backup script for PostgreSQL and keep encrypted copies under restricted access. Before migration, the Windows deployment script checks the migration journal and makes a backup when approved migrations are pending.

Test restore in a disposable isolated stack. Validate the archive, check migration history and verify key application flows against the restored database. Protect the token encryption key separately and ensure version compatibility. PostgreSQL backups do not contain Cloudinary or Drive file bytes. [Restore exercise and retention](../deploy/windows/TROUBLESHOOTING.md)
