import 'dotenv/config';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Store } from './store.js';
import { createMcpServer } from './server.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const dataDir=process.env.DATA_DIR??join(homedir(),'.continuity','data');
const staleAfterSeconds=Number(process.env.STALE_AFTER_SECONDS??120);
if(!Number.isInteger(staleAfterSeconds)||staleAfterSeconds<15) {
  throw new Error('STALE_AFTER_SECONDS must be at least 15');
}

const store=new Store(dataDir);
const server=createMcpServer(store,'local-development',staleAfterSeconds);
const transport=new StdioServerTransport();
let stopping=false;

async function shutdown() {
  if(stopping) return;
  stopping=true;
  try { await transport.close(); } catch { /* The parent MCP client may already have closed stdio. */ }
  try { store.close(); } finally { process.exit(0); }
}

process.once('SIGINT',()=>{ void shutdown(); });
process.once('SIGTERM',()=>{ void shutdown(); });
process.stdin.once('end',()=>{ void shutdown(); });

try {
  await server.connect(transport);
} catch(error) {
  console.error('CONTINUITY stdio startup failed:',error instanceof Error?error.message:'Unknown error');
  try { store.close(); } finally { process.exit(1); }
}
