# Security Policy

## Reporting a vulnerability
Please do not report security vulnerabilities in public issues. Contact the repository maintainer privately through GitHub's security advisory feature.

## Deployment guidance
- Always set CONTINUITY_API_KEY before exposing the MCP endpoint.
- Terminate TLS at a trusted reverse proxy or hosting platform.
- Keep the SQLite data directory private and on persistent storage.
- Do not put secrets, credentials, or full conversation transcripts in task metadata, events, or checkpoints.
- Rotate the API key if it may have been exposed.
- The current single-key deployment is intended for a single trusted tenant or private deployment, not an open public multi-tenant service.
