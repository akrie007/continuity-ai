# Security and privacy policy

## Reporting a vulnerability

Please do not report security vulnerabilities in public issues. Contact the repository maintainer privately through GitHub's security advisory feature.

## Default privacy posture

- The application binds to loopback by default and writes task records to a local SQLite database in the user's home directory.
- There is no CONTINUITY-operated hosted endpoint, analytics, telemetry, crash-report upload, or automatic chat-history collection.
- Only information explicitly submitted through MCP tool calls is recorded.
- Do not submit chat transcripts, credentials, secrets, or unnecessary personal information.
- AI clients may pass MCP tool content to their configured model provider; that flow is controlled by the AI client/provider, not by CONTINUITY.
- Users control backup, retention, and deletion of their local data.

## Remote self-hosting

- Remote access is disabled unless ALLOW_REMOTE_ACCESS=true is explicitly set.
- Remote mode requires CONTINUITY_API_KEY or CONTINUITY_API_KEYS, TLS, a protected host, and appropriate network restrictions.
- Keep the SQLite data directory private and on storage you control.
- Rotate API keys if exposed. Never commit credentials.
- The API-key tenant map is a basic separation control, not a complete hosted SaaS identity platform.

## User deletion

Use continuity_delete_task with the exact confirmation value DELETE to erase one task and its associated records. To erase all data, stop the process and delete the configured data directory. Consider backups separately; deleting a live database folder does not erase copies previously made by the user.
