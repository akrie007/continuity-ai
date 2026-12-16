import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export type TaskStatus = 'queued' | 'running' | 'blocked' | 'completed' | 'failed' | 'cancelled';
export interface Task { id:string; tenantId:string; title:string; objective:string; status:TaskStatus; progress:number; currentStep:string|null; summary:string; createdAt:string; updatedAt:string; heartbeatAt:string; completedAt:string|null; metadata:unknown; }
export interface Checkpoint { id:string; taskId:string; label:string; summary:string; evidence:string; nextSteps:string; createdAt:string; }

export class Store {
  private db: DatabaseSync;
  private transactionDepth=0;
  constructor(dataDir:string) {
    const dir=resolve(dataDir); mkdirSync(dir,{recursive:true});
    this.db=new DatabaseSync(join(dir,'continuity.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, objective TEXT NOT NULL,
        status TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0, current_step TEXT, summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, heartbeat_at TEXT NOT NULL, completed_at TEXT, metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_tenant_updated ON tasks(tenant_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, task_id TEXT NOT NULL REFERENCES tasks(id),
        kind TEXT NOT NULL, message TEXT NOT NULL, details_json TEXT NOT NULL DEFAULT '{}', idempotency_key TEXT,
        created_at TEXT NOT NULL, UNIQUE(tenant_id, idempotency_key)
      );
      CREATE INDEX IF NOT EXISTS idx_events_task_created ON events(task_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS checkpoints (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, task_id TEXT NOT NULL REFERENCES tasks(id),
        label TEXT NOT NULL, summary TEXT NOT NULL, evidence TEXT NOT NULL, next_steps TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_checkpoints_task_created ON checkpoints(task_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS idempotency (
        tenant_id TEXT NOT NULL, key TEXT NOT NULL, resource_id TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY(tenant_id,key)
      );
    `);
  }
  close(){ this.db.close(); }
  private transaction<T>(work:()=>T):T {
    if(this.transactionDepth>0) return work();
    this.db.exec('BEGIN IMMEDIATE;'); this.transactionDepth++;
    try { const result=work(); this.db.exec('COMMIT;'); return result; }
    catch(error) { this.db.exec('ROLLBACK;'); throw error; }
    finally { this.transactionDepth--; }
  }
  createTask(tenantId:string,input:{title:string;objective:string;metadata?:unknown;idempotencyKey?:string}) {
    return this.transaction(()=>{
    if(input.idempotencyKey){ const old=this.db.prepare('SELECT resource_id FROM idempotency WHERE tenant_id=? AND key=?').get(tenantId,input.idempotencyKey) as any; if(old) return this.getTask(tenantId,old.resource_id)!; }
    const id=randomUUID(), now=new Date().toISOString();
    this.db.prepare('INSERT INTO tasks(id,tenant_id,title,objective,status,progress,summary,created_at,updated_at,heartbeat_at,metadata_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,tenantId,input.title,input.objective,'queued',0,'',now,now,now,JSON.stringify(input.metadata??{}));
    if(input.idempotencyKey) this.db.prepare('INSERT INTO idempotency(tenant_id,key,resource_id,created_at) VALUES(?,?,?,?)').run(tenantId,input.idempotencyKey,id,now);
    this.addEvent(tenantId,id,'created','Task created',{title:input.title}); return this.getTask(tenantId,id)!;
    });
  }
  private rowToTask(r:any):Task { return {id:r.id,tenantId:r.tenant_id,title:r.title,objective:r.objective,status:r.status,progress:r.progress,currentStep:r.current_step,summary:r.summary,createdAt:r.created_at,updatedAt:r.updated_at,heartbeatAt:r.heartbeat_at,completedAt:r.completed_at,metadata:JSON.parse(r.metadata_json)}; }
  getTask(tenantId:string,id:string):Task|null { const r=this.db.prepare('SELECT * FROM tasks WHERE tenant_id=? AND id=?').get(tenantId,id) as any; return r?this.rowToTask(r):null; }
  listTasks(tenantId:string,limit=20):Task[] { return (this.db.prepare('SELECT * FROM tasks WHERE tenant_id=? ORDER BY updated_at DESC LIMIT ?').all(tenantId,Math.min(Math.max(limit,1),100)) as any[]).map(r=>this.rowToTask(r)); }
  updateTask(tenantId:string,id:string,input:{status?:TaskStatus;progress?:number;currentStep?:string|null;summary?:string}) {
    return this.transaction(()=>{
    const task=this.getTask(tenantId,id); if(!task) throw new Error('Task not found');
    const now=new Date().toISOString(); const status=input.status??task.status;
    if(['completed','failed','cancelled'].includes(task.status) && status!==task.status) throw new Error('Terminal tasks cannot be reopened; create a new task or explicitly record a follow-up.');
    const progress=input.progress??task.progress; if(progress<0||progress>100) throw new Error('Progress must be between 0 and 100.');
    const completedAt=['completed','failed','cancelled'].includes(status)?(task.completedAt??now):null;
    this.db.prepare('UPDATE tasks SET status=?,progress=?,current_step=?,summary=?,updated_at=?,heartbeat_at=?,completed_at=? WHERE tenant_id=? AND id=?').run(status,progress,input.currentStep===undefined?task.currentStep:input.currentStep,input.summary??task.summary,now,now,completedAt,tenantId,id);
    this.addEvent(tenantId,id,'progress',input.summary??('Task updated: '+status),{status,progress,currentStep:input.currentStep??task.currentStep}); return this.getTask(tenantId,id)!;
    });
  }
  addEvent(tenantId:string,taskId:string,kind:string,message:string,details:unknown={},idempotencyKey?:string) {
    return this.transaction(()=>{
    if(!this.getTask(tenantId,taskId)) throw new Error('Task not found');
    const now=new Date().toISOString(), id=randomUUID();
    try { this.db.prepare('INSERT INTO events(id,tenant_id,task_id,kind,message,details_json,idempotency_key,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,tenantId,taskId,kind,message,JSON.stringify(details??{}),idempotencyKey??null,now); }
    catch(e:any){ if(idempotencyKey && String(e.message).includes('UNIQUE')) return {duplicate:true}; throw e; }
    this.db.prepare('UPDATE tasks SET updated_at=?,heartbeat_at=? WHERE tenant_id=? AND id=?').run(now,now,tenantId,taskId); return {duplicate:false,id,createdAt:now};
    });
  }
  checkpoint(tenantId:string,taskId:string,input:{label:string;summary:string;evidence:string;nextSteps:string}) {
    return this.transaction(()=>{
    if(!this.getTask(tenantId,taskId)) throw new Error('Task not found'); const id=randomUUID(),now=new Date().toISOString();
    this.db.prepare('INSERT INTO checkpoints(id,tenant_id,task_id,label,summary,evidence,next_steps,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,tenantId,taskId,input.label,input.summary,input.evidence,input.nextSteps,now);
    this.addEvent(tenantId,taskId,'checkpoint',input.label,{checkpointId:id,evidence:input.evidence});
    return {id,taskId,...input,createdAt:now};
    });
  }
  latestCheckpoint(tenantId:string,taskId:string):Checkpoint|null { const r=this.db.prepare('SELECT * FROM checkpoints WHERE tenant_id=? AND task_id=? ORDER BY created_at DESC LIMIT 1').get(tenantId,taskId) as any; return r?{id:r.id,taskId:r.task_id,label:r.label,summary:r.summary,evidence:r.evidence,nextSteps:r.next_steps,createdAt:r.created_at}:null; }
  events(tenantId:string,taskId:string,limit=20) { return this.db.prepare('SELECT id,kind,message,details_json,created_at FROM events WHERE tenant_id=? AND task_id=? ORDER BY created_at DESC LIMIT ?').all(tenantId,taskId,Math.min(Math.max(limit,1),100)).map((r:any)=>({id:r.id,kind:r.kind,message:r.message,details:JSON.parse(r.details_json),createdAt:r.created_at})); }
  watchdog(tenantId:string,staleSeconds:number) {
    const tasks=this.listTasks(tenantId,100).filter(t=>['queued','running','blocked'].includes(t.status)); const now=Date.now();
    return tasks.map(t=>{ const age=Math.max(0,Math.floor((now-Date.parse(t.heartbeatAt))/1000)); const recent=this.events(tenantId,t.id,20); const failures=recent.filter((e:any)=>e.kind==='error'); const repeated=failures.length>=3 && new Set(failures.slice(0,3).map((e:any)=>e.message)).size===1; return {taskId:t.id,title:t.title,status:t.status,progress:t.progress,heartbeatAgeSeconds:age,stale:age>=staleSeconds,repeatedFailurePattern:repeated,recentFailures:failures.slice(0,5)}; });
  }
  health(){ return {sqlite:'ok',journalMode:'WAL',timestamp:new Date().toISOString()}; }
}
