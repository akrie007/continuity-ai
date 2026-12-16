# CONTINUITY

**A lightweight reliability and progress-preservation MCP connector for ChatGPT and other MCP clients.**

CONTINUITY gives AI-assisted work an external durable task record: progress updates, checkpoints, event history, idempotency protection, stall detection, and recovery briefings.

> **Important boundary:** CONTINUITY cannot inspect, repair, resume, or control ChatGPT's private generation stream, internal application state, or OpenAI infrastructure. It cannot guarantee that a disconnected model response will continue. It protects work explicitly recorded through its MCP tools and helps a newly connected assistant recover from durable state.

## Features
- Durable tasks, progress, milestones, and checkpoints.
- Recovery briefings after a conversation or connection interruption.
- Stale-task and repeated-failure detection.
- Idempotency keys to reduce duplicate writes.
- Append-only task event history.
- Tenant-scoped task dependencies with cycle detection and completion gating.
- Structured recovery briefings with blockers, checkpoint evidence, and recent failure context.
- Streamable HTTP MCP endpoint.
- Local SQLite storage; no external database required.

## Quick start
Requires Node.js 22.5+ (built-in node:sqlite).

```bash
npm install
cp .env.example .env
npm run dev
```

MCP endpoint: http://localhost:8787/mcp
For production, set a strong CONTINUITY_API_KEY, use HTTPS, and mount DATA_DIR on persistent storage.

## MCP tools
| Tool | Purpose |
|---|---|
| continuity_create_task | Create a task, optionally idempotently |
| continuity_update_progress | Update status, progress, current step, and summary |
| continuity_checkpoint | Save a durable named checkpoint |
| continuity_add_dependency | Link prerequisite tasks; prevent dependency cycles and premature completion |
| continuity_get_task | Retrieve task state and latest checkpoint |
| continuity_list_tasks | List recent tasks |
| continuity_add_event | Append an event, optionally idempotently |
| continuity_recovery_briefing | Generate a concise resume briefing |
| continuity_finish_task | Mark a task completed or failed |
| continuity_watchdog_scan | Find stale tasks and repeated-error patterns |
| continuity_health | Check service and storage health |

## Recommended use
1. Create a task before substantial multi-step work.
2. Record progress after meaningful milestones.
3. Save a checkpoint after verified outputs (tests, commits, generated files).
4. On reconnect, request a recovery briefing before continuing.
5. Mark completion only after verifying the deliverable.

Progress percentages are estimates supplied by the assistant, not proof of completion. Checkpoints should describe evidence. The watchdog detects stale records and repeated failures; it does not terminate or restart ChatGPT generations. Arbitrary actions are not retried automatically because writes, payments, deployments, and migrations may be unsafe to repeat.

## Security and privacy
- Set CONTINUITY_API_KEY for a private single-tenant deployment, or CONTINUITY_API_KEYS for separate API-key tenants.
- CONTINUITY_API_KEYS is a JSON object mapping bearer tokens to tenant IDs, e.g. {"token-for-team-a":"team-a","token-for-team-b":"team-b"}. Keep it in a secret manager; never commit real tokens.
- Use HTTPS and restrict filesystem access.
- Store only task metadata and concise notes; do not store secrets or full conversation transcripts.
- Default local development mode has no authentication and must not be exposed publicly.
- SQLite is for a single service instance with persistent disk. Use a shared database before horizontal scaling.

## Configuration
See .env.example. Settings include PORT, HOST, DATA_DIR, CONTINUITY_API_KEY, CONTINUITY_API_KEYS, and STALE_AFTER_SECONDS.

## Development
```bash
npm install
npm test
npm run build
npm start
```

## Roadmap
- [x] Durable task state, event log, checkpoints, and recovery briefings
- [x] Idempotency and watchdog detection
- [x] Dependency graph with cycle checks and completion gating
- [x] Structured recovery briefing with blockers and failure context
- [x] Streamable HTTP MCP endpoint
- [ ] ChatGPT Apps SDK progress widget
- [x] API-key tenant mapping with session-to-tenant binding
- [ ] OAuth-based hosted multi-user service
- [ ] PostgreSQL backend for multi-instance deployments
- [ ] Expanded chaos and cross-device integration tests

## License
Apache-2.0. See LICENSE.
