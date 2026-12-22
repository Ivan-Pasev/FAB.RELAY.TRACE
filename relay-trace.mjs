import { createReadStream } from 'node:fs';
import { TextDecoder } from 'node:util';

export const limits = Object.freeze({ bytes: 8 * 1024 * 1024, line: 16 * 1024, events: 50000, tasks: 5000, deps: 64 });
const id = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(x);
const positive = x => Number.isSafeInteger(x) && x > 0;
const spec = new Map([
 ['declare', ['deps']], ['claim', ['actor', 'attempt']], ['start', ['actor', 'attempt']],
 ['submit', ['actor', 'attempt', 'artifact']], ['verify', ['actor', 'attempt', 'ref', 'pass']],
 ['accept', ['actor', 'attempt', 'ref']], ['release', ['actor', 'attempt']], ['cancel', []]
]);
export class TraceError extends Error {
 constructor(code, line, field = undefined) { super(code + ' at line ' + line + (field ? ' (' + field + ')' : '')); Object.assign(this, { code, line, field }); }
}
const err = (code, line, field) => { throw new TraceError(code, line, field); };

function validate(value, line) {
 if (value === null || typeof value !== 'object' || Array.isArray(value)) err('RECORD_REQUIRED', line);
 const { v, id: identifier, task, type } = value;
 const fields = spec.get(type);
 if (v !== 1 || !id(identifier) || !id(task) || !fields) err('INVALID_HEADER', line);
 const allowed = new Set(['v', 'id', 'task', 'type', ...fields]);
 if (Object.keys(value).length !== allowed.size || !Object.keys(value).every(k => allowed.has(k))) err('EXACT_FIELDS_REQUIRED', line);
 for (const f of ['actor','artifact','ref']) if (Object.hasOwn(value, f) && !id(value[f])) err('INVALID_ID', line, f);
 if (Object.hasOwn(value, 'attempt') && !positive(value.attempt)) err('INVALID_ATTEMPT', line);
 if (type === 'verify' && typeof value.pass !== 'boolean') err('BOOLEAN_REQUIRED', line, 'pass');
 if (type === 'declare' && (!Array.isArray(value.deps) || value.deps.length > limits.deps || value.deps.some(d => !id(d)) || new Set(value.deps).size !== value.deps.length || value.deps.includes(task))) err('INVALID_DEPENDENCIES', line);
 return value;
}

function readRecord(bytes, line) {
 let raw, value;
 try { raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { err('INVALID_UTF8', line); }
 if (!raw.trim()) return null;
 try { value = JSON.parse(raw); } catch { err('INVALID_JSON', line); }
 // Scan string tokens, not arbitrary quote positions. The schema allows no nested objects.
 const keys = new Set(); const token = /"(?:[^"\\]|\\.)*"/gs; let match;
 while ((match = token.exec(raw))) {
  if (!/^\s*:/.test(raw.slice(token.lastIndex))) continue;
  const key = JSON.parse(match[0]);
  if (keys.has(key)) err('DUPLICATE_FIELD', line);
  keys.add(key);
 }
 return validate(value, line);
}

class Replay {
 tasks = new Map();
 events = new Set();
 push(event, line) {
  const { task, type, id: key, actor, attempt } = event;
  if (this.events.size >= limits.events) err('EVENT_LIMIT',line);
  if (this.events.has(key)) err('DUPLICATE_EVENT',line);
  this.events.add(key);
  let t = this.tasks.get(task);
  if (type === 'declare') {
   if (t) err('DUPLICATE_TASK',line);
   if (this.tasks.size >= limits.tasks) err('TASK_LIMIT',line);
   t = { deps: [...event.deps].sort(), phase:'READY', attempt:0, trace:[], line };
   this.tasks.set(task,t); return;
  }
  if (!t) err('UNKNOWN_TASK',line);
  const allow = (...phases) => { if (!phases.includes(t.phase)) err('INVALID_TRANSITION',line); };
  const same = () => { if (attempt !== t.attempt) err('STALE_ATTEMPT',line); };
  const owner = () => { same(); if (actor !== t.owner) err('WRONG_OWNER',line); };
  switch (type) {
   case 'claim':
    allow('READY');
    if (attempt !== t.attempt + 1) err('NONCONSECUTIVE_ATTEMPT',line);
    if (!t.deps.every(d => this.tasks.get(d)?.phase === 'ACCEPTED')) err('DEPENDENCY_NOT_ACCEPTED',line);
    Object.assign(t,{ attempt, owner:actor, phase:'CLAIMED' }); break;
   case 'start': allow('CLAIMED'); owner(); t.phase='RUNNING'; break;
   case 'submit': allow('RUNNING'); owner(); t.phase='SUBMITTED'; t.submission=key; break;
   case 'verify':
    allow('SUBMITTED'); same();
    if (actor === t.owner) err('SELF_VERIFICATION',line);
    if (event.ref !== t.submission) err('WRONG_SUBMISSION',line);
    t.verification = key;
    t.phase = event.pass ? 'VERIFIED' : 'REJECTED'; break;
   case 'accept':
    allow('VERIFIED'); owner();
    if (event.ref !== t.verification) err('WRONG_VERIFICATION',line);
    t.phase='ACCEPTED'; break;
   case 'release':
    allow('CLAIMED','RUNNING','SUBMITTED','REJECTED','VERIFIED'); owner();
    t.phase='READY'; delete t.owner; delete t.submission; delete t.verification; break;
   case 'cancel': allow('READY','CLAIMED','RUNNING','SUBMITTED','REJECTED','VERIFIED'); t.phase='CANCELLED'; break;
  }
  const semantic = { type };
  for (const f of ['actor','attempt','artifact','pass']) if (Object.hasOwn(event,f)) semantic[f] = event[f];
  t.trace.push(semantic);
 }
 finish() {
  if (!this.events.size) err('EMPTY_TRACE',1);
  const pending = new Map(), reverse = new Map(), queue = [];
  for (const [task,t] of this.tasks) {
   pending.set(task,t.deps.length);
   if (!t.deps.length) queue.push(task);
   for (const d of t.deps) {
    if (!this.tasks.has(d)) err('UNKNOWN_DEPENDENCY',t.line);
    if (!reverse.has(d)) reverse.set(d,[]);
    reverse.get(d).push(task);
   }
  }
  for (let i=0;i<queue.length;i++) for (const dependent of reverse.get(queue[i]) ?? []) {
   const remaining=pending.get(dependent)-1; pending.set(dependent,remaining);
   if (!remaining) queue.push(dependent);
  }
  if (queue.length !== this.tasks.size) err('DEPENDENCY_CYCLE',[...this.tasks].find(([task])=>pending.get(task)>0)[1].line);
  const tasks=[...this.tasks.keys()].sort().map(task => {
   const { deps, phase, attempt, trace }=this.tasks.get(task);
   return { task, deps, phase, attempt, trace };
  });
  const counts={ READY:0, CLAIMED:0, RUNNING:0, SUBMITTED:0, VERIFIED:0, REJECTED:0, ACCEPTED:0, CANCELLED:0 };
  for (const t of tasks) counts[t.phase]++;
  return { schema:'relay-trace/report/1', eventCount:this.events.size, complete:tasks.every(t=>['ACCEPTED','CANCELLED'].includes(t.phase)), counts, tasks };
 }
}

export function replay(events) {
 if (!Array.isArray(events)) throw new TypeError('Expected an array of event objects');
 const r=new Replay();
 for (const [i,event] of events.entries()) r.push(validate(event,i+1),i+1);
 return r.finish();
}

export async function readTrace(path) {
 const stream=createReadStream(path,{ highWaterMark:16384 });
 const r=new Replay(); let total=0,line=0,tail=Buffer.alloc(0);
 const consume = bytes => { const event=readRecord(bytes,++line); if(event)r.push(event,line); };
 try {
  for await (const chunk of stream) {
   total += chunk.length; if(total>limits.bytes)err('INPUT_LIMIT',line+1);
   const block=Buffer.concat([tail,chunk]); let start=0,end;
   while ((end=block.indexOf(10,start))!==-1) {
    if(end-start>limits.line)err('LINE_LIMIT',line+1);
    consume(block.subarray(start,end)); start=end+1;
   }
   tail=block.subarray(start); if(tail.length>limits.line)err('LINE_LIMIT',line+1);
  }
  if(tail.length)consume(tail);
  return r.finish();
 } finally {stream.destroy();}
}

export function compare(left,right) {
 const a=new Map(left.tasks.map(t=>[t.task,t])), b=new Map(right.tasks.map(t=>[t.task,t]));
 const changes=[];
 for (const task of [...new Set([...a.keys(),...b.keys()])].sort()) {
  const x=a.get(task),y=b.get(task);
  if (!x || !y) { changes.push({ task, kind:x?'removed':'added' }); continue; }
  if (JSON.stringify(x.deps)!==JSON.stringify(y.deps)) changes.push({task,kind:'dependencies'});
  const n=Math.max(x.trace.length,y.trace.length);
  for(let i=0;i<n;i++) if(JSON.stringify(x.trace[i])!==JSON.stringify(y.trace[i])) {
   const l=x.trace[i],r=y.trace[i];
   const fields=['type','actor','attempt','artifact','pass'].filter(f=>l?.[f]!==r?.[f]);
   changes.push({task,kind:'transition',index:i+1,left:l?.type??null,right:r?.type??null,fields}); break;
  }
 }
 return {schema:'relay-trace/diff/1',equal:changes.length===0,changes};
}

