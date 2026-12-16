import 'dotenv/config';
import { createServer } from 'node:http';
import { Store } from './store.js';
import { createApp } from './server.js';

const port=Number(process.env.PORT??8787);
const host=process.env.HOST??'0.0.0.0';
const dataDir=process.env.DATA_DIR??'./data';
const apiKey=process.env.CONTINUITY_API_KEY||undefined;
const staleAfterSeconds=Number(process.env.STALE_AFTER_SECONDS??120);
if(!Number.isInteger(port)||port<1||port>65535) throw new Error('PORT must be an integer between 1 and 65535');
if(!Number.isInteger(staleAfterSeconds)||staleAfterSeconds<15) throw new Error('STALE_AFTER_SECONDS must be at least 15');
if(process.env.NODE_ENV==='production'&&!apiKey) throw new Error('CONTINUITY_API_KEY is required in production');
const store=new Store(dataDir);
const app=createApp(store,{apiKey,staleAfterSeconds});
const http=createServer(app);
http.listen(port,host,()=>console.log('CONTINUITY listening on http://'+host+':'+port+'/mcp'));
const shutdown=()=>{http.close(()=>{store.close();process.exit(0);});setTimeout(()=>process.exit(1),10000).unref();};
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
