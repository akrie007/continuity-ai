import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { Store } from './store.js';

const transports=new Map<string,StreamableHTTPServerTransport>();
const taskStatus=z.enum(['queued','running','blocked','completed','failed','cancelled']);
const textResult=(value:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(value,null,2)}]});

function createMcp(store:Store,tenantId:string,staleAfter:number) {
  const server=new McpServer({name:'continuity',version:'0.1.0'});
  server.registerTool('continuity_health',{description:'Check CONTINUITY service health and storage status.'},async()=>textResult(store.health()));
  server.registerTool('continuity_create_task',{description:'Create a durable task before substantial multi-step work. Use an idempotency key when retrying a create request.',inputSchema:{title:z.string().min(1).max(200),objective:z.string().min(1).max(4000),metadata:z.record(z.string(),z.unknown()).optional(),idempotencyKey:z.string().max(200).optional()}},async a=>textResult(store.createTask(tenantId,a)));
  server.registerTool('continuity_update_progress',{description:'Record meaningful progress. Progress is an estimate, not proof of completion. Update the heartbeat and current state.',inputSchema:{taskId:z.string().uuid(),status:taskStatus.optional(),progress:z.number().min(0).max(100).optional(),currentStep:z.string().max(500).nullable().optional(),summary:z.string().max(4000).optional()}},async a=>textResult(store.updateTask(tenantId,a.taskId,a)));
  server.registerTool('continuity_checkpoint',{description:'Save a durable checkpoint after verifying an output. Include concrete evidence and next steps.',inputSchema:{taskId:z.string().uuid(),label:z.string().min(1).max(200),summary:z.string().min(1).max(4000),evidence:z.string().max(4000),nextSteps:z.string().max(4000)}},async a=>textResult(store.checkpoint(tenantId,a.taskId,a)));
  server.registerTool('continuity_get_task',{description:'Retrieve task state, latest checkpoint, and recent events.',inputSchema:{taskId:z.string().uuid()}},async a=>{const task=store.getTask(tenantId,a.taskId);return textResult(task?{task,latestCheckpoint:store.latestCheckpoint(tenantId,a.taskId),events:store.events(tenantId,a.taskId,20)}:{error:'Task not found'});});
  server.registerTool('continuity_list_tasks',{description:'List recent tasks for this authenticated CONTINUITY account.',inputSchema:{limit:z.number().int().min(1).max(100).optional()}},async a=>textResult(store.listTasks(tenantId,a.limit??20)));
  server.registerTool('continuity_add_event',{description:'Append an event to a task. Use an idempotency key when retrying a write.',inputSchema:{taskId:z.string().uuid(),kind:z.enum(['info','milestone','warning','error','decision']).default('info'),message:z.string().min(1).max(2000),details:z.record(z.string(),z.unknown()).optional(),idempotencyKey:z.string().max(200).optional()}},async a=>textResult(store.addEvent(tenantId,a.taskId,a.kind,a.message,a.details??{},a.idempotencyKey)));
  server.registerTool('continuity_recovery_briefing',{description:'Build a recovery briefing after reconnecting or switching devices. Call this before resuming substantial work.',inputSchema:{taskId:z.string().uuid()}},async a=>{const task=store.getTask(tenantId,a.taskId);if(!task)return textResult({error:'Task not found'});return textResult({task,latestCheckpoint:store.latestCheckpoint(tenantId,a.taskId),recentEvents:store.events(tenantId,a.taskId,30),resumeGuidance:task.status==='completed'?'Task is already marked complete; verify deliverables before further action.':task.status==='failed'?'Review the failure and create a new task or explicit follow-up; do not blindly repeat unsafe operations.':'Resume from the latest verified checkpoint. Inspect the working environment before repeating any action. Update progress after the next verified milestone.'});});
  server.registerTool('continuity_finish_task',{description:'Mark a task completed, failed, or cancelled. Only mark completed after verifying the deliverable.',inputSchema:{taskId:z.string().uuid(),status:z.enum(['completed','failed','cancelled']),summary:z.string().min(1).max(4000),progress:z.number().min(0).max(100).optional()}},async a=>textResult(store.updateTask(tenantId,a.taskId,{status:a.status,summary:a.summary,progress:a.progress??(a.status==='completed'?100:undefined)})));
  server.registerTool('continuity_watchdog_scan',{description:'Identify active tasks with stale heartbeats or repeated identical error patterns. This diagnoses tracked work; it cannot inspect or stop ChatGPT generation.',inputSchema:{staleAfterSeconds:z.number().int().min(15).max(86400).optional()}},async a=>textResult({scannedAt:new Date().toISOString(),staleAfterSeconds:a.staleAfterSeconds??staleAfter,findings:store.watchdog(tenantId,a.staleAfterSeconds??staleAfter)}));
  return server;
}

export function createApp(store:Store,opts:{apiKey?:string;staleAfterSeconds:number}) {
  const app=express(); app.disable('x-powered-by'); app.use(cors({origin:false,exposedHeaders:['Mcp-Session-Id']})); app.use(express.json({limit:'1mb'}));
  app.get('/healthz',(_req,res)=>res.json({status:'ok',service:'continuity',...store.health()}));
  app.get('/',(_req,res)=>res.json({name:'CONTINUITY',version:'0.1.0',mcp:'/mcp',health:'/healthz'}));
  app.use('/mcp',(req:Request,res:Response,next:NextFunction)=>{ if(opts.apiKey){const auth=req.header('authorization')??'';if(auth!=='Bearer '+opts.apiKey){res.status(401).json({error:'Unauthorized'});return;}} next(); });
  app.post('/mcp',async(req:Request,res:Response)=>{
    try {
      const sessionId=req.header('mcp-session-id'); let transport=sessionId?transports.get(sessionId):undefined;
      if(!transport){ if(sessionId){res.status(404).json({error:'MCP session not found; initialize a new session.'});return;} if(!isInitializeRequest(req.body)){res.status(400).json({error:'Expected MCP initialize request.'});return;}
        transport=new StreamableHTTPServerTransport({sessionIdGenerator:()=>randomUUID(),onsessioninitialized:(id)=>{transports.set(id,transport!);}});
        transport.onclose=()=>{const id=transport?.sessionId;if(id)transports.delete(id);};
        const tenantId=opts.apiKey?'default-authenticated-tenant':'local-development'; await createMcp(store,tenantId,opts.staleAfterSeconds).connect(transport);
      }
      await transport.handleRequest(req,res,req.body);
    } catch(err){ if(!res.headersSent)res.status(500).json({error:'MCP request failed',message:err instanceof Error?err.message:'Unknown error'}); }
  });
  app.get('/mcp',async(req:Request,res:Response)=>{const id=req.header('mcp-session-id');const t=id?transports.get(id):undefined;if(!t){res.status(400).send('Missing or unknown MCP session');return;}await t.handleRequest(req,res);});
  app.delete('/mcp',async(req:Request,res:Response)=>{const id=req.header('mcp-session-id');const t=id?transports.get(id):undefined;if(!t){res.status(404).end();return;}await t.handleRequest(req,res);});
  return app;
}
