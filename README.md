# CONTINUITY

**Local-first task continuity and recovery for MCP-compatible AI clients.**

CONTINUITY gives an assistant a small, explicit task record it can update with progress, verified checkpoints, events, and dependencies. It helps a later session reconstruct what was recorded and identify safe next steps. It supports a native stdio connection for desktop MCP clients and a loopback-only HTTP option.

> **Privacy by architecture:** the default installation runs on the user's own computer, binds only to loopback, and writes its SQLite database to the user's local home directory. There is no CONTINUITY-operated cloud service, analytics endpoint, telemetry, crash-report upload, or automatic conversation collection. The application does not ingest chat history or inspect private model-generation state.

## Data ownership and boundaries

- **Local by default:** records are stored in ~/.continuity/data/continuity.sqlite (Windows: %USERPROFILE%\.continuity\data\continuity.sqlite).
- **No CONTINUITY cloud:** this repository does not provide a hosted service and the application has no outbound data-sync or telemetry feature.
- **Explicit records only:** task titles, objectives, progress, summaries, events, checkpoints, and dependency metadata are stored only when the connected client explicitly calls a CONTINUITY tool.
- **No transcript capture:** CONTINUITY does not read or archive conversations. Do not paste full chat transcripts, secrets, credentials, or sensitive personal information into task fields.
- **Model-provider boundary:** an MCP client may include tool inputs and outputs in its conversation with its AI provider. That is governed by the client's/provider's own data practices; local storage does not mean the model provider never receives the text.
- **Remote mode is opt-in:** binding to a network interface requires ALLOW_REMOTE_ACCESS=true and an API key. In that mode data stays on the self-hosted machine or volume you selected, not on CONTINUITY infrastructure.
- **Backups are user-controlled:** stop CONTINUITY before copying the data directory. On shutdown the SQLite WAL is checkpointed. The SQLite database is not encrypted by the application; use filesystem permissions and OS-level disk encryption to protect the database and backups.

This design reduces data collection by CONTINUITY; it is not a legal guarantee or a substitute for the user's security, retention, or regulatory assessment.

## Quick start

Requires Node.js 22.5+ (built-in node:sqlite).

```bash
npm install
npm run build
npm run start:stdio
```

For MCP clients that can launch a local stdio process, use the native stdio transport. It opens no network port and writes protocol messages only to standard output. Startup errors go to standard error.

For local development over HTTP, copy .env.example to .env and run npm run dev. It binds only to 127.0.0.1 and exposes the MCP endpoint at http://127.0.0.1:8787/mcp and the read-only local dashboard at http://127.0.0.1:8787/dashboard. The dashboard is disabled in remote self-hosting mode and whenever API-key authentication is configured.

The database is created at ~/.continuity/data unless DATA_DIR is set. Existing installations that used ./data can preserve their database by setting DATA_DIR=./data before upgrading. See docs/MCP_CLIENTS.md for client configuration examples.

## MCP tools

| Tool | Purpose |
|---|---|
| continuity_create_task | Create a task, optionally idempotently |
| continuity_create_project | Create a local project workspace |
| continuity_list_projects | List local projects and record counts |
| continuity_link_task_to_project | Link a task to a local project |
| continuity_save_project_memory | Save or replace a short project note when explicitly requested |
| continuity_get_project_context | Retrieve saved notes and linked tasks for a project |
| continuity_forget_project_memory | Delete one saved project note |
| continuity_delete_project | Delete a project and its notes without deleting tasks |
| continuity_update_progress | Update status, progress, current step, and summary |
| continuity_checkpoint | Save a named checkpoint with evidence and next steps |
| continuity_add_dependency | Link prerequisite tasks; reject cycles and premature completion |
| continuity_get_task | Retrieve a task, latest checkpoint, and recent events |
| continuity_list_tasks | List recent tasks |
| continuity_add_event | Append a task event, optionally idempotently |
| continuity_recovery_briefing | Build a structured resume briefing |
| continuity_finish_task | Mark a task completed, failed, or cancelled |
| continuity_watchdog_scan | Find stale heartbeats and repeated error patterns |
| continuity_delete_task | Permanently delete a task and its associated records after explicit confirmation |
| continuity_health | Check local service and storage health |

Progress percentages are assistant-supplied estimates, not proof of completion. A heartbeat means that a client explicitly reported activity; it does not prove a model is generating. The watchdog cannot inspect, stop, or resume a model. CONTINUITY never automatically repeats external actions.

## Delete and back up your data

To delete one task, call continuity_delete_task with the task ID and the exact confirmation value DELETE. Its events, checkpoints, dependency links, and associated task-creation idempotency record are also removed.

Project notes are opt-in: the assistant must only call continuity_save_project_memory when the user has explicitly asked to retain the information. Each project supports up to 50 notes of 4,000 characters each; saving under the same key replaces the old note. Use continuity_forget_project_memory to remove one note or continuity_delete_project with confirmation DELETE to remove all notes and links for that project (linked tasks remain).

To erase all CONTINUITY records, stop the local process and delete the configured DATA_DIR folder. With the default path, remove ~/.continuity/data (Windows: %USERPROFILE%\.continuity\data). This is permanent. To back up, stop the process and copy that same folder to storage you control.

## Remote self-hosting (optional)

Remote access is disabled by default. To run on infrastructure you control, set ALLOW_REMOTE_ACCESS=true, bind HOST=0.0.0.0, configure a strong CONTINUITY_API_KEY or CONTINUITY_API_KEYS, terminate TLS, and restrict network access. The process deliberately refuses non-loopback binding without explicit opt-in and authentication. Do not expose an unauthenticated instance to the internet.

Docker Compose is an example of this opt-in self-hosted mode. Its named volume contains the records on the Docker host. It is not a CONTINUITY-managed cloud database.

## Development

```bash
npm install
npm test
npm run build
npm start
```

## Roadmap

- [x] Local SQLite persistence and recovery
- [x] API-key tenant separation and MCP session binding for self-hosting
- [x] Dependency graph and completion gating
- [x] Structured recovery briefings and watchdog
- [x] Explicit task deletion
- [x] Local-only network binding by default
- [x] Native stdio MCP transport (no listening port)
- [ ] Signed desktop packaging
- [x] Read-only local dashboard (served only from loopback)
- [ ] Expanded adversarial and restart integration tests

## License

Apache-2.0. See LICENSE.
