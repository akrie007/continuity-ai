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
      CREATE TABLE IF NOT EXISTS task_dependencies (
        tenant_id TEXT NOT NULL, task_id TEXT NOT NULL REFERENCES tasks(id),
        depends_on_task_id TEXT NOT NULL REFERENCES tasks(id), created_at TEXT NOT NULL,
        PRIMARY KEY(tenant_id, task_id, depends_on_task_id),
        CHECK(task_id <> depends_on_task_id)
      );
      CREATE INDEX IF NOT EXISTS idx_task_dependencies_parent ON task_dependencies(tenant_id, depends_on_task_id);
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(tenant_id,id)
      );
      CREATE INDEX IF NOT EXISTS idx_projects_tenant_updated ON projects(tenant_id,updated_at DESC);
      CREATE TABLE IF NOT EXISTS project_memories (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        memory_key TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        UNIQUE(tenant_id,project_id,memory_key)
      );
      CREATE INDEX IF NOT EXISTS idx_project_memories_project ON project_memories(tenant_id,project_id,updated_at DESC);
      CREATE TABLE IF NOT EXISTS task_projects (
        tenant_id TEXT NOT NULL, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, created_at TEXT NOT NULL,
        PRIMARY KEY(tenant_id,task_id,project_id)
      );
      CREATE INDEX IF NOT EXISTS idx_task_projects_project ON task_projects(tenant_id,project_id);
      CREATE TABLE IF NOT EXISTS idempotency (
        tenant_id TEXT NOT NULL, key TEXT NOT NULL, resource_id TEXT NOT NULL, created_at TEXT NOT NULL,
        PRIMARY KEY(tenant_id,key)
      );
    `);
  }
  close(){ this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); this.db.close(); }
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
  createProject(tenantId:string,input:{name:string;description?:string}) {
    return this.transaction(()=>{
      const id=randomUUID(),now=new Date().toISOString();
      this.db.prepare('INSERT INTO projects(id,tenant_id,name,description,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id,tenantId,input.name,input.description??'',now,now);
      return {id,tenantId,name:input.name,description:input.description??'',createdAt:now,updatedAt:now};
    });
  }
  listProjects(tenantId:string) {
    return this.db.prepare(`SELECT p.id,p.name,p.description,p.created_at AS createdAt,p.updated_at AS updatedAt,
      (SELECT COUNT(*) FROM project_memories m WHERE m.tenant_id=p.tenant_id AND m.project_id=p.id) AS memoryCount,
      (SELECT COUNT(*) FROM task_projects tp WHERE tp.tenant_id=p.tenant_id AND tp.project_id=p.id) AS taskCount
      FROM projects p WHERE p.tenant_id=? ORDER BY p.updated_at DESC`).all(tenantId) as any[];
  }
  linkTaskToProject(tenantId:string,taskId:string,projectId:string) {
    return this.transaction(()=>{
      if(!this.getTask(tenantId,taskId)) throw new Error('Task not found');
      const project=this.db.prepare('SELECT id,name FROM projects WHERE tenant_id=? AND id=?').get(tenantId,projectId) as any;
      if(!project) throw new Error('Project not found');
      const inserted=this.db.prepare('INSERT OR IGNORE INTO task_projects(tenant_id,task_id,project_id,created_at) VALUES(?,?,?,?)').run(tenantId,taskId,projectId,new Date().toISOString());
      if(inserted.changes>0) this.addEvent(tenantId,taskId,'project','Task linked to project',{projectId,projectName:project.name});
      return {taskId,projectId,projectName:project.name,created:inserted.changes>0};
    });
  }
  saveProjectMemory(tenantId:string,projectId:string,input:{key:string;content:string}) {
    return this.transaction(()=>{
      const project=this.db.prepare('SELECT id FROM projects WHERE tenant_id=? AND id=?').get(tenantId,projectId);
      if(!project) throw new Error('Project not found');
      const existing=this.db.prepare('SELECT id,created_at FROM project_memories WHERE tenant_id=? AND project_id=? AND memory_key=?').get(tenantId,projectId,input.key) as any;
      if(!existing) {
        const count=this.db.prepare('SELECT COUNT(*) AS count FROM project_memories WHERE tenant_id=? AND project_id=?').get(tenantId,projectId) as any;
        if(count.count>=50) throw new Error('Project memory limit reached (50 entries). Forget an outdated entry before adding another.');
      }
      const now=new Date().toISOString(),id=existing?.id??randomUUID();
      this.db.prepare(`INSERT INTO project_memories(id,tenant_id,project_id,memory_key,content,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant_id,project_id,memory_key)
        DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at`).run(id,tenantId,projectId,input.key,input.content,existing?.created_at??now,now);
      this.db.prepare('UPDATE projects SET updated_at=? WHERE tenant_id=? AND id=?').run(now,tenantId,projectId);
      return {projectId,key:input.key,content:input.content,updatedAt:now};
    });
  }
  forgetProjectMemory(tenantId:string,projectId:string,key:string) {
    const result=this.db.prepare('DELETE FROM project_memories WHERE tenant_id=? AND project_id=? AND memory_key=?').run(tenantId,projectId,key);
    if(result.changes) this.db.prepare('UPDATE projects SET updated_at=? WHERE tenant_id=? AND id=?').run(new Date().toISOString(),tenantId,projectId);
    return {deleted:result.changes>0,projectId,key};
  }
  projectContext(tenantId:string,projectId:string) {
    const project=this.db.prepare('SELECT id,name,description,created_at AS createdAt,updated_at AS updatedAt FROM projects WHERE tenant_id=? AND id=?').get(tenantId,projectId) as any;
    if(!project) return null;
    const memories=this.db.prepare('SELECT memory_key AS key,content,updated_at AS updatedAt FROM project_memories WHERE tenant_id=? AND project_id=? ORDER BY updated_at DESC LIMIT 50').all(tenantId,projectId) as any[];
    const tasks=(this.db.prepare('SELECT t.* FROM tasks t JOIN task_projects tp ON tp.task_id=t.id AND tp.tenant_id=t.tenant_id WHERE tp.tenant_id=? AND tp.project_id=? ORDER BY t.updated_at DESC LIMIT 30').all(tenantId,projectId) as any[]).map(r=>this.rowToTask(r));
    return {project,memories,tasks};
  }
  deleteProject(tenantId:string,projectId:string) {
    const result=this.db.prepare('DELETE FROM projects WHERE tenant_id=? AND id=?').run(tenantId,projectId);
    return {deleted:result.changes>0,projectId,tasksPreserved:true};
  }
  updateTask(tenantId:string,id:string,input:{status?:TaskStatus;progress?:number;currentStep?:string|null;summary?:string}) {
    return this.transaction(()=>{
    const task=this.getTask(tenantId,id); if(!task) throw new Error('Task not found');
    const now=new Date().toISOString(); const status=input.status??task.status;
    if(['completed','failed','cancelled'].includes(task.status) && status!==task.status) throw new Error('Terminal tasks cannot be reopened; create a new task or explicitly record a follow-up.');
    const progress=input.progress??task.progress; if(progress<0||progress>100) throw new Error('Progress must be between 0 and 100.');
    if(status==='completed' && progress!==100) throw new Error('A task can only be completed at 100% progress.');
    if(status==='completed') {
      const blocked=this.db.prepare(`SELECT t.id,t.title,t.status FROM task_dependencies d JOIN tasks t ON t.id=d.depends_on_task_id AND t.tenant_id=d.tenant_id WHERE d.tenant_id=? AND d.task_id=? AND t.status<>'completed'`).all(tenantId,id) as any[];
      if(blocked.length) throw new Error('Task has incomplete dependencies: '+blocked.map(x=>x.title+' ('+x.status+')').join(', '));
    }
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
  addDependency(tenantId:string,taskId:string,dependsOnTaskId:string) {
    return this.transaction(()=>{
      if(taskId===dependsOnTaskId) throw new Error('A task cannot depend on itself');
      const task=this.getTask(tenantId,taskId), parent=this.getTask(tenantId,dependsOnTaskId);
      if(!task || !parent) throw new Error('Both tasks must exist in the authenticated tenant');
      if(['completed','failed','cancelled'].includes(task.status)) throw new Error('Cannot change dependencies of a terminal task');
      const cycle=this.db.prepare(`WITH RECURSIVE ancestors(id) AS (
        SELECT depends_on_task_id FROM task_dependencies WHERE tenant_id=? AND task_id=?
        UNION
        SELECT d.depends_on_task_id FROM task_dependencies d JOIN ancestors a ON d.task_id=a.id WHERE d.tenant_id=?
      ) SELECT 1 AS found FROM ancestors WHERE id=? LIMIT 1`).get(tenantId,dependsOnTaskId,tenantId,taskId);
      if(cycle) throw new Error('Dependency would create a cycle');
      const now=new Date().toISOString();
      const inserted=this.db.prepare('INSERT OR IGNORE INTO task_dependencies(tenant_id,task_id,depends_on_task_id,created_at) VALUES(?,?,?,?)').run(tenantId,taskId,dependsOnTaskId,now);
      if(inserted.changes>0) this.addEvent(tenantId,taskId,'dependency','Dependency added',{dependsOnTaskId,title:parent.title});
      return this.dependencies(tenantId,taskId);
    });
  }
  dependencies(tenantId:string,taskId:string) {
    return this.db.prepare(`SELECT t.id,t.title,t.status,d.created_at AS createdAt FROM task_dependencies d JOIN tasks t ON t.id=d.depends_on_task_id AND t.tenant_id=d.tenant_id WHERE d.tenant_id=? AND d.task_id=? ORDER BY d.created_at ASC`).all(tenantId,taskId) as any[];
  }
  recoveryBriefing(tenantId:string,taskId:string) {
    const task=this.getTask(tenantId,taskId); if(!task) return null;
    const checkpoint=this.latestCheckpoint(tenantId,taskId), events=this.events(tenantId,taskId,30);
    const dependencies=this.dependencies(tenantId,taskId);
    const blockers=dependencies.filter(d=>d.status!=='completed');
    const errors=events.filter((e:any)=>e.kind==='error').slice(0,5);
    const lastActivity=events[0]??null;
    const guidance:string[]=[];
    if(task.status==='completed') guidance.push('Task is marked complete. Verify the recorded deliverable before treating it as accepted.');
    else if(task.status==='failed') guidance.push('Task is failed. Diagnose the cause and create a follow-up task rather than reopening it.');
    else if(task.status==='cancelled') guidance.push('Task is cancelled. Confirm whether it should remain cancelled or be replaced by a new task.');
    else guidance.push(checkpoint?'Resume from the latest checkpoint; validate its evidence before continuing.':'No checkpoint exists. Inspect the environment and establish a verified baseline before proceeding.');
    if(blockers.length) guidance.push('Blocked by dependencies: '+blockers.map(d=>d.title+' ['+d.status+']').join(', ')+'.');
    if(errors.length) guidance.push('Review recent errors before retrying. Do not repeat non-idempotent actions without checking their external effects.');
    return {task,checkpoint,dependencies,blockers,recentEvents:events,lastActivity,recentErrors:errors,resumeGuidance:guidance};
  }
  deleteTask(tenantId:string,taskId:string) {
    return this.transaction(()=>{
      if(!this.getTask(tenantId,taskId)) return {deleted:false};
      this.db.prepare('DELETE FROM events WHERE tenant_id=? AND task_id=?').run(tenantId,taskId);
      this.db.prepare('DELETE FROM checkpoints WHERE tenant_id=? AND task_id=?').run(tenantId,taskId);
      this.db.prepare('DELETE FROM task_dependencies WHERE tenant_id=? AND (task_id=? OR depends_on_task_id=?)').run(tenantId,taskId,taskId);
      this.db.prepare('DELETE FROM idempotency WHERE tenant_id=? AND resource_id=?').run(tenantId,taskId);
      this.db.prepare('DELETE FROM tasks WHERE tenant_id=? AND id=?').run(tenantId,taskId);
      return {deleted:true,taskId};
    });
  }
  health(){ return {sqlite:'ok',journalMode:'WAL',timestamp:new Date().toISOString()}; }
}
