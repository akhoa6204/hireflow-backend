# Background operations and retry

Nest Scheduler runs Google intake, Calendar sync and Drive CV backup jobs according to integration settings. Tests replace or disable providers. Provider operations can fail independently of the main application record.

Drive backup uses database-backed file IDs, a retry timestamp, destination and completion status. The team status endpoint reports pending and failed eligible copies. Once the connection is restored, retries can continue for the configured destination. Email and interview operations also record workflow results where supported. [Drive worker](../src/service/drive-backup.service.ts) · [Communication service](../src/service/communication.service.ts) · [Interview service](../src/service/interviews.service.ts)
