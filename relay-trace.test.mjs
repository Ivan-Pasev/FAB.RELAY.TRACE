import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readTrace, replay, compare, limits, TraceError } from './relay-trace.mjs';
const event=(id,task,type,fields={})=>({v:1,id,task,type,...fields});
const lifecycle=(task,actor='maker',reviewer='reviewer')=>[
 event(task+'-d',task,'declare',{deps:[]}),
 event(task+'-c',task,'claim',{actor,attempt:1}),
 event(task+'-s',task,'start',{actor,attempt:1}),
 event(task+'-o',task,'submit',{actor,attempt:1,artifact:'artifact-1'}),
 event(task+'-v',task,'verify',{actor:reviewer,attempt:1,ref:task+'-o',pass:true}),
 event(task+'-a',task,'accept',{actor,attempt:1,ref:task+'-v'})
];
const fails=(input,code)=>assert.throws(()=>replay(input),{name:'Error',code});
const mutate=(idx,patch)=>{const a=lifecycle('task');Object.assign(a[idx],patch);return a;};
const withFile=async (data,action)=>{
 const dir=await mkdtemp(join(tmpdir(),'relay-qa-'));
 const file=join(dir,'trace.jsonl');
 try {await writeFile(file,data);return await action(file);}finally{await rm(file,{force:true});await rmdir(dir);}
};
const data=rows=>rows.map(x=>JSON.stringify(x)).join('\n');

test('valid task yields a complete trace',()=>{const r=replay(lifecycle('task'));assert.equal(r.complete,true);assert.equal(r.eventCount,6);assert.equal(r.counts.ACCEPTED,1);});
test('declarations are not execution',()=>assert.equal(replay(lifecycle('task').slice(0,1)).complete,false));
test('cancel is terminal, not accepted',()=>{const r=replay([...lifecycle('task').slice(0,2),event('cancel','task','cancel')]);assert.equal(r.complete,true);assert.equal(r.counts.ACCEPTED,0);assert.equal(r.counts.CANCELLED,1);});
test('cannot reuse event ID',()=>fails(mutate(2,{id:'task-c'}),'DUPLICATE_EVENT'));
test('cannot reuse task declaration',()=>fails([event('a','task','declare',{deps:[]}),event('b','task','declare',{deps:[]})],'DUPLICATE_TASK'));
test('wrong actor cannot start',()=>fails(mutate(2,{actor:'other'}),'WRONG_OWNER'));
test('stale attempt cannot submit',()=>fails(mutate(3,{attempt:2}),'STALE_ATTEMPT'));
test('attempt cannot jump',()=>fails(mutate(1,{attempt:4}),'NONCONSECUTIVE_ATTEMPT'));
test('cannot accept before verification',()=>fails(lifecycle('task').filter((_,i)=>i!==4),'INVALID_TRANSITION'));
test('a different label is required to verify',()=>fails(mutate(4,{actor:'maker'}),'SELF_VERIFICATION'));
test('verification must cite the exact submission',()=>fails(mutate(4,{ref:'task-s'}),'WRONG_SUBMISSION'));
test('accept must cite exact verification',()=>fails(mutate(5,{ref:'task-o'}),'WRONG_VERIFICATION'));
test('rejected verification cannot accept',()=>fails(mutate(4,{pass:false}),'INVALID_TRANSITION'));
test('rejects unknown task at use',()=>fails([event('e','task','cancel')],'UNKNOWN_TASK'));
test('acceptance requires own attempt',()=>fails(mutate(5,{attempt:3}),'STALE_ATTEMPT'));
test('old attempt cannot start after release/reclaim',()=>fails([...lifecycle('task').slice(0,2),event('release','task','release',{actor:'maker',attempt:1}),event('claim2','task','claim',{actor:'maker',attempt:2}),event('late','task','start',{actor:'maker',attempt:1})],'STALE_ATTEMPT'));
test('cannot reopen cancellation',()=>fails([event('a','task','declare',{deps:[]}),event('b','task','cancel'),event('c','task','claim',{actor:'maker',attempt:1})],'INVALID_TRANSITION'));
test('successful dependency must precede claim',()=>{const b=lifecycle('b');b[0].deps=['a'];assert.equal(replay([...lifecycle('a'),...b]).counts.ACCEPTED,2);fails([...b,...lifecycle('a')],'DEPENDENCY_NOT_ACCEPTED');});
test('unknown declared dependency is rejected',()=>fails([event('a-d','a','declare',{deps:['absent']})],'UNKNOWN_DEPENDENCY'));
test('cancellation is not accepted dependency',()=>fails([event('a-d','a','declare',{deps:[]}),event('a-x','a','cancel'),event('b-d','b','declare',{deps:['a']}),event('b-c','b','claim',{actor:'maker',attempt:1})],'DEPENDENCY_NOT_ACCEPTED'));
test('cycles are rejected without recursive traversal',()=>fails([event('a-d','a','declare',{deps:['b']}),event('b-d','b','declare',{deps:['a']})],'DEPENDENCY_CYCLE'));
test('unknown fields and invalid numeric types fail',()=>{fails(mutate(1,{unexpected:'x'}),'EXACT_FIELDS_REQUIRED');fails(mutate(1,{attempt:'1'}),'INVALID_ATTEMPT');fails(mutate(4,{pass:1}),'BOOLEAN_REQUIRED');});
test('special JS property names remain inert IDs',()=>assert.equal(replay(lifecycle('constructor')).counts.ACCEPTED,1));
test('empty logs fail',()=>fails([],'EMPTY_TRACE'));
test('independent schedules compare equal after interleaving',()=>{const a=lifecycle('a'),b=lifecycle('b');assert.equal(compare(replay([...a,...b]),replay(a.flatMap((x,i)=>[x,b[i]]))).equal,true);});
test('opaque event ID rewrites do not alter semantics',()=>{const x=lifecycle('task'),y=x.map(row=>({...row,id:'x-'+row.id,...(row.ref?{ref:'x-'+row.ref}:{})}));assert.equal(compare(replay(x),replay(y)).equal,true);});
test('diff detects same-final-state artifact divergence',()=>{const x=replay(lifecycle('task')),y=replay(mutate(3,{artifact:'different'})),d=compare(x,y);assert.equal(d.equal,false);assert.deepEqual(d.changes[0],{task:'task',kind:'transition',index:3,left:'submit',right:'submit',fields:['artifact']});});
test('JSONL preserves CRLF, blank lines, and final record without LF',()=>withFile('\r\n'+data(lifecycle('task')).replaceAll('\n','\r\n'),async f=>assert.equal((await readTrace(f)).complete,true)));
test('JSONL rejects Unicode-escaped duplicate key alias',()=>withFile('{"v":1,"id":"e","task":"t","type":"declare","deps":[],"\\u0069d":"other"}',async f=>assert.rejects(readTrace(f),{code:'DUPLICATE_FIELD',line:1})));
test('invalid UTF-8 is not replaced',()=>withFile(Buffer.from([0xc3,0x28]),async f=>assert.rejects(readTrace(f),{code:'INVALID_UTF8',line:1})));
test('oversized line is bounded',()=>withFile(' '.repeat(limits.line+1),async f=>assert.rejects(readTrace(f),{code:'LINE_LIMIT',line:1})));
test('oversized stream is bounded even when each line is legal',()=>withFile((' '.repeat(1023)+'\n').repeat(8193),async f=>assert.rejects(readTrace(f),{code:'INPUT_LIMIT'})));
test('CLI resolves success and incomplete to different exits',()=>withFile(data(lifecycle('task').slice(0,1)),async f=>{
 const run=(...a)=>spawnSync(process.execPath,['./cli.mjs',...a],{encoding:'utf8'});
 assert.equal(run('check',f).status,0);assert.equal(run('check','--complete',f).status,1);assert.equal(run('diff',f,f).status,0);assert.equal(run('invalid',f).status,2);
}));
test('CLI rejects a valid divergent history',()=>withFile(data(lifecycle('task')),async a=>withFile(data(mutate(3,{artifact:'different'})),async b=>{
 const out=spawnSync(process.execPath,['./cli.mjs','diff',a,b],{encoding:'utf8'});assert.equal(out.status,1);assert.equal(JSON.parse(out.stdout).equal,false);
})));

