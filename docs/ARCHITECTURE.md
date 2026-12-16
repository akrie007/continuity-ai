# Architecture and trust boundaries

## Local-first deployment

The native stdio entry point communicates only through its parent MCP client's stdin/stdout pipes and opens no network listener. The optional HTTP entry point binds to 127.0.0.1 by default and can serve a read-only dashboard from the local host only. Dashboard routes enforce a loopback Host and same-origin check and are disabled when remote mode is enabled. Both store SQLite under the current user's home directory at ~/.continuity/data. DATA_DIR can override this path. The application does not have an outbound telemetry, analytics, crash-upload, or synchronization client. It does not call a CONTINUITY cloud API because no hosted CONTINUITY endpoint is part of this architecture.

HTTP network binding to a non-loopback interface is rejected unless ALLOW_REMOTE_ACCESS=true and at least one API-key credential is configured. This mode is intended only for a machine or private infrastructure controlled by the operator. API-key tenant IDs isolate records within that self-hosted service; they do not make a third-party hosted service part of the product.

## Data minimization

CONTINUITY persists only tool inputs explicitly submitted by an MCP client: task fields, progress updates, event notes, checkpoints, dependencies, and idempotency keys. It does not read conversation history, capture prompts automatically, inspect private model streams, or store model-provider credentials. The application does not transmit stored records to a CONTINUITY-operated endpoint.

An MCP client may pass tool calls and results into its own conversation with an AI provider. That provider's handling is outside CONTINUITY's control. Avoid recording full transcripts, personal data, credentials, or secrets. Task deletion removes the task row and its associated local events, checkpoints, dependency links, and creation-idempotency record. Full erasure is performed by stopping the process and deleting the configured data directory.

## Task and recovery model

The service stores task rows, append-only events, checkpoints, idempotency records, dependency edges, project workspaces, and explicitly saved project notes in SQLite using WAL mode. Project notes are never automatically extracted from chats; the client should save them only after the user asks to retain them. Each project is limited to 50 notes, with a maximum of 4,000 characters per note. Notes are replaceable by key and deletable individually or with the whole project. Recovery briefings deterministically combine recorded state, the latest checkpoint, dependency blockers, recent events, and errors. They cannot infer unrecorded work or verify external side effects.

A heartbeat is an explicit client update, not proof of model activity. Watchdog findings are diagnostic only. The service never retries arbitrary actions; the assistant/client must inspect the real environment before repeating a write, payment, deployment, or migration.

Dependencies are tenant-scoped and cycle-checked. Tasks cannot be completed until all declared prerequisites are completed and progress is 100%. Terminal tasks cannot be reopened through the normal progress update tool.

## Reliability limits

A running process uses an in-memory MCP session map; a service restart may require the client to initialize a new MCP session. The task database remains available if its local directory persists. SQLite is intended for one service instance and one local disk, not horizontal scaling over multiple hosts.

## User-controlled persistence

The default data directory is local to the OS user. A clean shutdown checkpoints the SQLite WAL before closing the database. Users should stop the service before making filesystem-level backups or deleting the database directory. SQLite is not encrypted at the application layer. OS-level disk encryption and filesystem permissions remain the user's responsibility.
