# CV storage

The primary CV is stored as an authenticated Cloudinary raw asset. The API verifies application access before returning authorized downloads. Storage supports the configured root and Cloudinary folder mode. Existing documents keep their stored asset keys.

Optional team Drive backup uses a selected folder and the Google connection authorized for it. Cloudinary remains the primary record. The worker reserves a Drive file ID so retrying the same destination avoids duplicate creation after an ambiguous response. The workspace distinguishes pending, completed and failed copies. [Storage settings](../SYSTEM-CONFIGURATION.md) · [Backup worker](../src/service/drive-backup.service.ts)
