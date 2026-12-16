# Local MCP client setup

CONTINUITY's native stdio transport is the preferred local integration for MCP clients that can launch a local process. It does not open a listening port. The client starts the executable and exchanges MCP protocol messages over stdin/stdout.

## Build once

From the repository directory:

```bash
npm install
npm run build
```

The compiled entry point is dist/stdio.js. Keep the repository and its dependencies on the user's own computer.

## Example client configuration

Use the configuration format supported by your MCP client. A common shape is:

```json
{
  "mcpServers": {
    "continuity": {
      "command": "node",
      "args": ["C:\\path\\to\\continuity-ai\\dist\\stdio.js"],
      "env": {
        "DATA_DIR": "C:\\Users\\your-user\\.continuity\\data"
      }
    }
  }
}
```

Replace the example paths with real local paths. On macOS or Linux, use the path to the local repository's dist/stdio.js and optionally set DATA_DIR to a directory under the user's home folder.

The MCP client must be able to launch Node.js 22.5 or newer. The stdio process must not print informational logs to stdout because stdout is reserved for MCP messages.

## What crosses the boundary

The process reads tool arguments from its MCP client and returns tool results to that same client. A client may place those inputs and outputs in its AI-provider conversation; that behavior is controlled by the client and provider. CONTINUITY itself does not upload, sync, or forward task records to a CONTINUITY server.

## Alternative: local HTTP and dashboard

For clients that cannot launch stdio servers, run the HTTP entry point. Its default bind address is 127.0.0.1 and it is not reachable from other machines unless remote mode is explicitly enabled. Use a local-only client connection to http://127.0.0.1:8787/mcp. The read-only dashboard is available at http://127.0.0.1:8787/dashboard. It is not served when remote mode or API-key authentication is enabled.

Remote access is an operator-managed deployment option, not the default integration.
