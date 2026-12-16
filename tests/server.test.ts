import { afterEach, describe, expect, it } from 'vitest';
import { createServer, request } from 'node:http';
import type { AddressInfo, Server } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { createApp } from '../src/server.js';

let dir:string|undefined;
let store:Store|undefined;
let server:Server|undefined;

async function start(dashboardEnabled=true):Promise<string> {
  dir=mkdtempSync(join(tmpdir(),'continuity-http-test-'));
  store=new Store(dir);
  server=createServer(createApp(store,{staleAfterSeconds:120,dashboardEnabled}));
  await new Promise<void>((resolve,reject)=>{
    server!.once('error',reject);
    server!.listen(0,'127.0.0.1',()=>resolve());
  });
  const address=server.address() as AddressInfo;
  return 'http://127.0.0.1:'+address.port;
}

afterEach(async()=>{
  if(server) await new Promise<void>((resolve,reject)=>server!.close(error=>error?reject(error):resolve()));
  server=undefined;
  store?.close(); store=undefined;
  if(dir) rmSync(dir,{recursive:true,force:true});
  dir=undefined;
});

describe('local dashboard boundary',()=>{
  it('serves a local dashboard and hides arbitrary task metadata from its overview API',async()=>{
    const base=await start(true);
    const task=store!.createTask('local-development',{title:'Local task',objective:'A local test',metadata:{secret:'do-not-serialize'}});
    const project=store!.createProject('local-development',{name:'Private project'});
    const page=await fetch(base+'/dashboard');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('CONTINUITY — Local Workspace');
    const response=await fetch(base+'/api/overview');
    const overview=await response.json() as any;
    expect(overview.tasks[0].id).toBe(task.id);
    expect(overview.tasks[0]).not.toHaveProperty('metadata');
    expect(overview.projects[0].id).toBe(project.id);
  });

  it('rejects cross-origin requests to the local dashboard API',async()=>{
    const base=await start(true);
    const response=await fetch(base+'/api/overview',{headers:{origin:'https://attacker.example'}});
    expect(response.status).toBe(403);
  });

  it('rejects requests with a non-local Host header',async()=>{
    const base=await start(true);
    const port=Number(new URL(base).port);
    const status=await new Promise<number>((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port,path:'/api/overview',headers:{host:'attacker.example'}},res=>{
        res.resume();
        res.on('end',()=>resolve(res.statusCode??0));
      });
      req.on('error',reject);req.end();
    });
    expect(status).toBe(403);
  });

  it('does not expose the dashboard when the server is configured for remote access',async()=>{
    const base=await start(false);
    expect((await fetch(base+'/dashboard')).status).toBe(404);
    expect((await fetch(base+'/api/overview')).status).toBe(404);
  });
});
