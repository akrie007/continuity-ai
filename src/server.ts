import express, { type Request, type Response, type NextFunction } from 'express';
import { readFileSync } from 'node:fs';
import cors from 'cors';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { Store } from './store.js';

type Session = { transport: StreamableHTTPServerTransport; tenantId: string };
const transports=new Map<string,Session>();
type TenantRequest = Request & { continuityTenantId?: string };
function secureEqual(left:string,right:string) {
  const a=Buffer.from(left); const b=Buffer.from(right);
  return a.length===b.length && timingSafeEqual(a,b);
}
const taskStatus=z.enum(['queued','running','blocked','completed','failed','cancelled']);
const textResult=(value:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(value,null,2)}]});
function isLocalDashboardRequest(req:Request):boolean {
  const hostname=(req.hostname??'').toLowerCase().replace(/^\[|\]$/g,'');
  if(!['127.0.0.1','::1','localhost'].includes(hostname)) return false;
  const origin=req.header('origin');
  if(!origin) return true;
  try { return new URL(origin).host.toLowerCase()===(req.header('host')??'').toLowerCase(); }
  catch { return false; }
}

export function createMcpServer(store:Store,tenantId:string,staleAfter:number) {
  const server=new McpServer({name:'continuity',version:'0.1.0'});
  server.registerTool('continuity_health',{description:'Check CONTINUITY service health and storage status.'},async()=>textResult(store.health()));
  server.registerTool('continuity_create_task',{description:'Create a durable task before substantial multi-step work. Use an idempotency key when retrying a create request.',inputSchema:{title:z.string().min(1).max(200),objective:z.string().min(1).max(4000),metadata:z.record(z.string(),z.unknown()).optional(),idempotencyKey:z.string().max(200).optional()}},async a=>textResult(store.createTask(tenantId,a)));
  server.registerTool('continuity_create_project',{description:'Create a local project workspace. Project records stay in this machine’s CONTINUITY database.',inputSchema:{name:z.string().min(1).max(120),description:z.string().max(2000).optional()}},async a=>textResult(store.createProject(tenantId,a)));
  server.registerTool('continuity_list_projects',{description:'List local projects and their memory/task counts.',inputSchema:{}},async()=>textResult(store.listProjects(tenantId)));
  server.registerTool('continuity_link_task_to_project',{description:'Link a task to a local project so its status appears in project context.',inputSchema:{taskId:z.string().uuid(),projectId:z.string().uuid()}},async a=>textResult(store.linkTaskToProject(tenantId,a.taskId,a.projectId)));
  server.registerTool('continuity_save_project_memory',{description:'Save or replace one short project note in the user’s local database. Only call when the user explicitly asks to retain this information for the project. Never save full chat transcripts, credentials, secrets, or unnecessary personal data. Reusing a key replaces its previous note.',inputSchema:{projectId:z.string().uuid(),key:z.string().min(1).max(80),content:z.string().min(1).max(4000)}},async a=>textResult(store.saveProjectMemory(tenantId,a.projectId,a)));
  server.registerTool('continuity_get_project_context',{description:'Retrieve the explicitly saved local project notes and linked task records. Only fetch when needed for the current work.',inputSchema:{projectId:z.string().uuid()}},async a=>textResult(store.projectContext(tenantId,a.projectId)??{error:'Project not found'}));
  server.registerTool('continuity_forget_project_memory',{description:'Delete one explicitly saved project note from the local database.',inputSchema:{projectId:z.string().uuid(),key:z.string().min(1).max(80)}},async a=>textResult(store.forgetProjectMemory(tenantId,a.projectId,a.key)));
  server.registerTool('continuity_delete_project',{description:'Destructive local action: delete a project and its saved notes and task links. Tasks themselves are preserved. Requires confirmation exactly equal to DELETE.',inputSchema:{projectId:z.string().uuid(),confirmation:z.literal('DELETE')}},async a=>textResult(store.deleteProject(tenantId,a.projectId)));
  server.registerTool('continuity_update_progress',{description:'Record meaningful progress. Progress is an estimate, not proof of completion. Update the heartbeat and current state.',inputSchema:{taskId:z.string().uuid(),status:taskStatus.optional(),progress:z.number().min(0).max(100).optional(),currentStep:z.string().max(500).nullable().optional(),summary:z.string().max(4000).optional()}},async a=>textResult(store.updateTask(tenantId,a.taskId,a)));
  server.registerTool('continuity_add_dependency',{description:'Declare that a task depends on another task. Dependencies are tenant-scoped, cycle-checked, and prevent completion until prerequisites are complete.',inputSchema:{taskId:z.string().uuid(),dependsOnTaskId:z.string().uuid()}},async a=>textResult(store.addDependency(tenantId,a.taskId,a.dependsOnTaskId)));
  server.registerTool('continuity_checkpoint',{description:'Save a durable checkpoint after verifying an output. Include concrete evidence and next steps.',inputSchema:{taskId:z.string().uuid(),label:z.string().min(1).max(200),summary:z.string().min(1).max(4000),evidence:z.string().max(4000),nextSteps:z.string().max(4000)}},async a=>textResult(store.checkpoint(tenantId,a.taskId,a)));
  server.registerTool('continuity_get_task',{description:'Retrieve task state, latest checkpoint, and recent events.',inputSchema:{taskId:z.string().uuid()}},async a=>{const task=store.getTask(tenantId,a.taskId);return textResult(task?{task,latestCheckpoint:store.latestCheckpoint(tenantId,a.taskId),events:store.events(tenantId,a.taskId,20)}:{error:'Task not found'});});
  server.registerTool('continuity_list_tasks',{description:'List recent tasks for this authenticated CONTINUITY account.',inputSchema:{limit:z.number().int().min(1).max(100).optional()}},async a=>textResult(store.listTasks(tenantId,a.limit??20)));
  server.registerTool('continuity_add_event',{description:'Append an event to a task. Use an idempotency key when retrying a write.',inputSchema:{taskId:z.string().uuid(),kind:z.enum(['info','milestone','warning','error','decision']).default('info'),message:z.string().min(1).max(2000),details:z.record(z.string(),z.unknown()).optional(),idempotencyKey:z.string().max(200).optional()}},async a=>textResult(store.addEvent(tenantId,a.taskId,a.kind,a.message,a.details??{},a.idempotencyKey)));
  server.registerTool('continuity_recovery_briefing',{description:'Build a structured recovery briefing including verified checkpoint, dependencies, blockers, recent errors, and safe resume guidance. Call before resuming substantial work.',inputSchema:{taskId:z.string().uuid()}},async a=>textResult(store.recoveryBriefing(tenantId,a.taskId)??{error:'Task not found'}));
  server.registerTool('continuity_finish_task',{description:'Mark a task completed, failed, or cancelled. Only mark completed after verifying the deliverable.',inputSchema:{taskId:z.string().uuid(),status:z.enum(['completed','failed','cancelled']),summary:z.string().min(1).max(4000),progress:z.number().min(0).max(100).optional()}},async a=>textResult(store.updateTask(tenantId,a.taskId,{status:a.status,summary:a.summary,progress:a.progress??(a.status==='completed'?100:undefined)})));
  server.registerTool('continuity_delete_task',{description:'Destructive local action: permanently delete this task, its event history, checkpoints, dependency links, and task-creation idempotency record from this machine’s SQLite database. Requires confirmation exactly equal to DELETE. This does not delete any external files.',inputSchema:{taskId:z.string().uuid(),confirmation:z.literal('DELETE')}},async a=>textResult(store.deleteTask(tenantId,a.taskId)));
  server.registerTool('continuity_watchdog_scan',{description:'Identify active tasks with stale heartbeats or repeated identical error patterns. This diagnoses tracked work; it cannot inspect or stop ChatGPT generation.',inputSchema:{staleAfterSeconds:z.number().int().min(15).max(86400).optional()}},async a=>textResult({scannedAt:new Date().toISOString(),staleAfterSeconds:a.staleAfterSeconds??staleAfter,findings:store.watchdog(tenantId,a.staleAfterSeconds??staleAfter)}));
  return server;
}

export function createApp(store:Store,opts:{apiKey?:string;apiKeys?:Record<string,string>;staleAfterSeconds:number;dashboardEnabled?:boolean}) {
  const app=express(); app.disable('x-powered-by'); app.use((_,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');next();}); app.use(cors({origin:false,exposedHeaders:['Mcp-Session-Id']})); app.use(express.json({limit:'1mb'}));
  app.get('/healthz',(_req,res)=>res.json({status:'ok',service:'continuity',...store.health()}));
  app.get('/',(_req,res)=>res.json({name:'CONTINUITY',version:'0.1.0',mcp:'/mcp',health:'/healthz',...(opts.dashboardEnabled?{dashboard:'/dashboard'}:{})}));
  if(opts.dashboardEnabled) {
    const dashboardHtml=readFileSync(new URL('../public/dashboard.html',import.meta.url),'utf8');
    const localOnly=(req:Request,res:Response,next:NextFunction)=>{if(!isLocalDashboardRequest(req)){res.status(403).json({error:'Dashboard is available only from this local machine.'});return;}next();};
    app.get('/dashboard',localOnly,(_req,res)=>{res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'");res.setHeader('X-Frame-Options','DENY');res.type('html').send(dashboardHtml);});
    app.get('/api/overview',localOnly,(_req,res)=>{
      const tasks=store.listTasks('local-development',100).map(({metadata,...task})=>task);
      res.json({generatedAt:new Date().toISOString(),health:store.health(),tasks,projects:store.listProjects('local-development'),watchdog:store.watchdog('local-development',opts.staleAfterSeconds)});
    });
    app.get('/api/tasks/:taskId',localOnly,(req,res)=>{
      const parsed=z.string().uuid().safeParse(req.params.taskId);
      if(!parsed.success){res.status(400).json({error:'Invalid task ID'});return;}
      const task=store.getTask('local-development',parsed.data);
      if(!task){res.status(404).json({error:'Task not found'});return;}
      const {metadata,...safeTask}=task;
      res.json({task:safeTask,checkpoint:store.latestCheckpoint('local-development',task.id),events:store.events('local-development',task.id,30),dependencies:store.dependencies('local-development',task.id)});
    });
    app.get('/api/projects/:projectId',localOnly,(req,res)=>{
      const parsed=z.string().uuid().safeParse(req.params.projectId);
      if(!parsed.success){res.status(400).json({error:'Invalid project ID'});return;}
      const context=store.projectContext('local-development',parsed.data);
      if(!context){res.status(404).json({error:'Project not found'});return;}
      res.json({...context,tasks:context.tasks.map(({metadata,...task})=>task)});
    });
  }
  app.use('/mcp',(req:TenantRequest,res:Response,next:NextFunction)=>{
    const configured=Object.keys(opts.apiKeys??{}).length>0 || Boolean(opts.apiKey);
    if(!configured){req.continuityTenantId='local-development';next();return;}
    const auth=req.header('authorization')??''; const token=auth.startsWith('Bearer ')?auth.slice(7):'';
    let tenantId:string|undefined;
    for(const [candidate,tenant] of Object.entries(opts.apiKeys??{})){if(secureEqual(token,candidate)){tenantId=tenant;break;}}
    if(!tenantId && opts.apiKey && secureEqual(token,opts.apiKey)) tenantId='default-authenticated-tenant';
    if(!tenantId){res.status(401).json({error:'Unauthorized'});return;}
    req.continuityTenantId=tenantId;next();
  });
  app.post('/mcp',async(req:Request,res:Response)=>{
    try {
      const tenantId=(req as TenantRequest).continuityTenantId??'local-development';
      const sessionId=req.header('mcp-session-id'); const session=sessionId?transports.get(sessionId):undefined;
      if(sessionId && !session){res.status(404).json({error:'MCP session not found; initialize a new session.'});return;}
      if(session && session.tenantId!==tenantId){res.status(404).json({error:'MCP session not found for this account.'});return;}
      let transport=session?.transport;
      if(!transport){ if(sessionId){res.status(404).json({error:'MCP session not found; initialize a new session.'});return;} if(!isInitializeRequest(req.body)){res.status(400).json({error:'Expected MCP initialize request.'});return;}
        transport=new StreamableHTTPServerTransport({sessionIdGenerator:()=>randomUUID(),onsessioninitialized:(id)=>{transports.set(id,{transport:transport!,tenantId});}});
        transport.onclose=()=>{const id=transport?.sessionId;if(id)transports.delete(id);};
        await createMcpServer(store,tenantId,opts.staleAfterSeconds).connect(transport);
      }
      await transport.handleRequest(req,res,req.body);
    } catch(err){ if(!res.headersSent)res.status(500).json({error:'MCP request failed',message:err instanceof Error?err.message:'Unknown error'}); }
  });
  app.get('/mcp',async(req:TenantRequest,res:Response)=>{const id=req.header('mcp-session-id');const s=id?transports.get(id):undefined;if(!s || s.tenantId!==(req.continuityTenantId??'local-development')){res.status(400).send('Missing or unknown MCP session');return;}await s.transport.handleRequest(req,res);});
  app.delete('/mcp',async(req:TenantRequest,res:Response)=>{const id=req.header('mcp-session-id');const s=id?transports.get(id):undefined;if(!s || s.tenantId!==(req.continuityTenantId??'local-development')){res.status(404).end();return;}await s.transport.handleRequest(req,res);});
  return app;
}
