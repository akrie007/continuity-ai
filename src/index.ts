import 'dotenv/config';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { assertSafeNetworkBinding } from './network-policy.js';
import { Store } from './store.js';
import { createApp } from './server.js';

const port=Number(process.env.PORT??8787);
const host=process.env.HOST??'127.0.0.1';
const dataDir=process.env.DATA_DIR??join(homedir(),'.continuity','data');
const allowRemoteAccess=process.env.ALLOW_REMOTE_ACCESS==='true';
const apiKey=process.env.CONTINUITY_API_KEY||undefined;
let apiKeys:Record<string,string>|undefined;
if(process.env.CONTINUITY_API_KEYS){
  try { apiKeys=JSON.parse(process.env.CONTINUITY_API_KEYS) as Record<string,string>; }
  catch { throw new Error('CONTINUITY_API_KEYS must be a JSON object mapping bearer tokens to tenant IDs'); }
  if(!apiKeys || Array.isArray(apiKeys) || Object.entries(apiKeys).some(([token,tenant])=>!token || typeof tenant!=='string' || !tenant.trim())) throw new Error('CONTINUITY_API_KEYS must map non-empty tokens to non-empty tenant IDs');
}
const staleAfterSeconds=Number(process.env.STALE_AFTER_SECONDS??120);
if(!Number.isInteger(port)||port<1||port>65535) throw new Error('PORT must be an integer between 1 and 65535');
if(!Number.isInteger(staleAfterSeconds)||staleAfterSeconds<15) throw new Error('STALE_AFTER_SECONDS must be at least 15');
assertSafeNetworkBinding(host,allowRemoteAccess,Boolean(apiKey)||Boolean(apiKeys));
const store=new Store(dataDir);
const app=createApp(store,{apiKey,apiKeys,staleAfterSeconds,dashboardEnabled:!allowRemoteAccess&&!apiKey&&!apiKeys});
const http=createServer(app);
http.listen(port,host,()=>console.log('CONTINUITY listening on http://'+host+':'+port+'/mcp'+(allowRemoteAccess?' (remote access explicitly enabled; data stays on this host)':' (local-only; task data stays on this device)')));
const shutdown=()=>{http.close(()=>{store.close();process.exit(0);});setTimeout(()=>process.exit(1),10000).unref();};
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
