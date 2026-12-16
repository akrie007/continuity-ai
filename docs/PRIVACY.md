# Privacy model

## What CONTINUITY stores

CONTINUITY stores only information explicitly sent to its MCP tools: task title and objective, status and progress, current step, summaries, event notes, checkpoint evidence and next steps, dependency edges, idempotency keys, and (only when requested) short project notes. Project notes are opt-in and bounded (50 notes per project, up to 4,000 characters per note); assistants are instructed to save them only when the user explicitly asks. The user can choose not to create a task or to keep descriptions minimal.

CONTINUITY does not connect to a chat-history API, scrape conversations, read hidden model state, or automatically collect prompts. It has no built-in telemetry, analytics, crash-upload, or cloud-sync client.

## Where records live

The default database is ~/.continuity/data/continuity.sqlite on the user's own device (Windows: %USERPROFILE%\.continuity\data\continuity.sqlite). The location can be changed with DATA_DIR. No CONTINUITY-operated server receives these records in the default configuration.

## Important third-party boundary

An MCP client can include tool arguments and tool results in the conversation sent to its selected AI model provider. CONTINUITY cannot control the provider's retention or processing. Local persistence only describes where CONTINUITY's own database is stored; it does not promise that information is never processed by the model provider.

## Network behavior

Native stdio mode communicates over the parent MCP client's process pipes and opens no network listener. The optional HTTP mode binds only to 127.0.0.1 by default and exposes a read-only dashboard/API that rejects non-local Host and cross-origin requests; the dashboard is disabled when remote mode or API-key authentication is enabled. Neither mode sends records to an external CONTINUITY endpoint. Remote HTTP binding requires explicit opt-in and authentication and is for deployment on infrastructure controlled by the operator.

Package installation and CI may contact package registries and GitHub to retrieve source/dependencies and run tests. Those operations are separate from the running application's handling of end-user task records.

## User controls

- Delete one task with continuity_delete_task and confirmation DELETE.
- Forget one project note or delete a project and its notes using the project memory tools.
- Delete all active local records by stopping the process and removing DATA_DIR.
- Back up the data folder only to storage the user controls; stop the process first.
- The SQLite database is not application-encrypted. Use filesystem permissions and OS-level full-disk encryption (such as BitLocker or FileVault) to protect the local database and backups.
