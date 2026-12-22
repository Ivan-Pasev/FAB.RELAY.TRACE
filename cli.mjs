#!/usr/bin/env node
import { compare, readTrace, TraceError } from './relay-trace.mjs';
const help = 'Usage: relay-trace check [--complete] TRACE.jsonl\n       relay-trace diff LEFT.jsonl RIGHT.jsonl\n\nExit 0: valid / equivalent. Exit 1: nonconforming / incomplete / different.\nExit 2: invocation or input I/O error.';
const args=process.argv.slice(2);
const emit = value => process.stdout.write(JSON.stringify(value,null,2)+'\n');
try {
 if (args.length===1 && ['--help','-h'].includes(args[0])) console.log(help);
 else if (args[0]==='check'&&(args.length===2||args.length===3&&args[1]==='--complete')) {
  const report=await readTrace(args.at(-1)); emit(report);
  if (args.length===3&&!report.complete) process.exitCode=1;
 } else if (args[0]==='diff'&&args.length===3) {
  const left=await readTrace(args[1]),right=await readTrace(args[2]);
  const result=compare(left,right);emit(result);if(!result.equal)process.exitCode=1;
 } else { console.error(help);process.exitCode=2; }
} catch(e) {
 if(e instanceof TraceError){console.error(e.message);process.exitCode=1;}
 else {console.error('Could not read the trace input.');process.exitCode=2;}
}

