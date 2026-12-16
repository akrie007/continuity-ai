# Architecture and trust boundaries

## Design

CONTINUITY is an MCP service, not a ChatGPT client patch. It exposes a small set of explicit tools over the Model Context Protocol Streamable HTTP transport. A client can create a durable task, report progress, save a checkpoint, and request a recovery briefing in a later session.

The service stores task rows, append-only events, checkpoints, and idempotency records in SQLite using WAL mode. The default deployment is one process and one persistent data volume. The authenticated tenant identifier is derived from the bearer token. A single CONTINUITY_API_KEY maps to one default tenant; CONTINUITY_API_KEYS can map distinct tokens to distinct tenant IDs. Each MCP session is bound to the tenant that initialized it, and subsequent requests must authenticate as that same tenant.

## Failure model

CONTINUITY can recover its own persisted state after a client reconnects or the service restarts, subject to durable-volume guarantees. It can report stale heartbeats and repeated error patterns for tasks that clients have registered. It does not receive ChatGPT's private token stream, browser application state, internal request identifiers, or model execution status.

A task heartbeat means the client explicitly reported progress. It does not prove that a model is actively generating. A stale heartbeat is a signal for diagnosis, not proof of a hung model.

## Safety model

The recovery briefing is deterministic: it combines task state, the latest checkpoint, dependency blockers, recent events, and recent errors. It does not claim to infer unrecorded work or verify external side effects.

The service never retries arbitrary task actions. It records state and returns recovery guidance. The assistant/client must inspect the real environment before repeating an action. This avoids duplicate payments, deployments, migrations, or writes. Idempotency keys protect task creation and event insertion where the client supplies stable keys.

Task dependencies are tenant-scoped and cycle-checked. A task cannot be marked completed until all declared prerequisites are completed and progress is 100%. Dependency changes are rejected for terminal tasks.

Terminal tasks cannot be reopened through the normal progress update tool. Create a new task or follow-up instead. A task is only completed when the assistant has verified the actual deliverable.

## Deployment boundary

SQLite with a persistent disk supports a single service instance. The API-key tenant map provides basic account separation for controlled deployments, but is not a substitute for OAuth, key lifecycle management, quotas, retention controls, abuse protection, audit controls, and a shared transactional database before public SaaS launch.

## Future integration

An Apps SDK progress widget can be added as a separate ChatGPT app surface, but it cannot guarantee UI updates while ChatGPT is disconnected or suspended. Cross-device continuity refers to shared external task state, not synchronization of private ChatGPT generation state between clients.
