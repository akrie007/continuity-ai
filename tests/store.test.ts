import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';

let dir:string|undefined; let store:Store|undefined;
function setup(){dir=mkdtempSync(join(tmpdir(),'continuity-test-'));store=new Store(dir);return store;}
afterEach(()=>{store?.close();store=undefined;if(dir)rmSync(dir,{recursive:true,force:true});dir=undefined;});

describe('CONTINUITY durable task store',()=>{
 it('creates and retrieves a task',()=>{const s=setup();const t=s.createTask('tenant',{title:'Build feature',objective:'Implement and verify'});expect(s.getTask('tenant',t.id)?.title).toBe('Build feature');expect(t.status).toBe('queued');});
 it('makes task creation idempotent',()=>{const s=setup();const a=s.createTask('tenant',{title:'One',objective:'Do it',idempotencyKey:'request-1'});const b=s.createTask('tenant',{title:'Two',objective:'Do something else',idempotencyKey:'request-1'});expect(b.id).toBe(a.id);});
 it('stores progress and checkpoint evidence',()=>{const s=setup();const t=s.createTask('tenant',{title:'Task',objective:'Objective'});s.updateTask('tenant',t.id,{status:'running',progress:40,currentStep:'Tests',summary:'Implementation complete'});const cp=s.checkpoint('tenant',t.id,{label:'Build passed',summary:'Build succeeded',evidence:'CI run #12 passed',nextSteps:'Run integration tests'});expect(s.latestCheckpoint('tenant',t.id)?.id).toBe(cp.id);expect(s.getTask('tenant',t.id)?.progress).toBe(40);});
 it('isolates tenants',()=>{const s=setup();const t=s.createTask('a',{title:'Private',objective:'Only tenant A'});expect(s.getTask('b',t.id)).toBeNull();});
 it('prevents reopening terminal tasks',()=>{const s=setup();const t=s.createTask('tenant',{title:'Task',objective:'Objective'});s.updateTask('tenant',t.id,{status:'completed',progress:100});expect(()=>s.updateTask('tenant',t.id,{status:'running'})).toThrow(/Terminal tasks/);});
 it('detects stale active tasks',()=>{const s=setup();const t=s.createTask('tenant',{title:'Task',objective:'Objective'});s.updateTask('tenant',t.id,{status:'running'});const findings=s.watchdog('tenant',0);expect(findings.some(f=>f.taskId===t.id&&f.stale)).toBe(true);});
 it('deduplicates event writes by idempotency key',()=>{const s=setup();const t=s.createTask('tenant',{title:'Task',objective:'Objective'});const a=s.addEvent('tenant',t.id,'info','Saved',{},'evt-1');const b=s.addEvent('tenant',t.id,'info','Saved',{},'evt-1');expect(a.duplicate).toBe(false);expect(b.duplicate).toBe(true);});
 it('detects repeated identical errors without claiming the task is stale',()=>{const s=setup();const t=s.createTask('tenant',{title:'Flaky task',objective:'Exercise watchdog'});s.updateTask('tenant',t.id,{status:'running'});s.addEvent('tenant',t.id,'error','Upstream timeout');s.addEvent('tenant',t.id,'error','Upstream timeout');s.addEvent('tenant',t.id,'error','Upstream timeout');const finding=s.watchdog('tenant',86400).find(f=>f.taskId===t.id);expect(finding?.repeatedFailurePattern).toBe(true);expect(finding?.stale).toBe(false);});
 it('does not include terminal tasks in watchdog scans',()=>{const s=setup();const t=s.createTask('tenant',{title:'Finished',objective:'Already done'});s.updateTask('tenant',t.id,{status:'completed',progress:100});expect(s.watchdog('tenant',15).some(f=>f.taskId===t.id)).toBe(false);});

});
