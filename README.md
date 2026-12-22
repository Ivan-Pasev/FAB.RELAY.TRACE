# Relay Trace

Dependency-free offline conformance checker and behavioral diff for multi-agent task logs. Use it in CI to catch workflow regressions after changing an orchestrator, adapting a new agent backend, or replaying an old trace. It does not run or contact the agents.

**Status:** experimental, standalone v0.1.0 utility. The [architecture and tutorial](ARCHITECTURE.md) explain what the checker can and cannot establish. See [Contributing](CONTRIBUTING.md) and [Security](SECURITY.md).

## Quick start

Requires Node.js 20 or later. No installation, accounts, credentials or network access required.

```sh
node cli.mjs check --complete examples/complete.jsonl
node cli.mjs diff examples/complete.jsonl examples/interleaved.jsonl
node cli.mjs check --complete examples/review-retry.jsonl
node --test
```

- **check** validates one exported JSON Lines log and emits a structured report with task states, counts and per-task transitions. `--complete` requires all declared tasks to be accepted or cancelled; cancellation remains separate from acceptance.
- **diff** validates both logs before comparing behavior. Reordering causally independent task events and renaming event IDs does not count as a change. Task IDs, dependencies, actor labels, attempts, artifact IDs, verification outcomes and per-task transitions do. The diff reports the first semantic divergence per task and separately reports additions, removals and changed dependencies. A final-count match alone is not equivalence.
- Exit **0** means valid/equivalent; **1** means nonconforming, different, or incomplete with `--complete`; **2** means I/O or invocation failure.

From JS, import `replay(events)`, `readTrace(path)` and `compare(leftReport,rightReport)` from `relay-trace.mjs`.

## Version 1 record format

One JSON object per line, in recorded ledger order. Blank lines and CRLF are accepted. Each record has exactly the four common fields `v:1`, `id`, `task`, `type`, plus the type-specific fields below. All identifiers are case-sensitive ASCII tokens, up to 96 characters, and contain no spaces. Event IDs are unique within each file. Task declarations must precede use, may name dependencies declared later, and must form a DAG at the end of replay.

| Type | Additional fields | Effect |
|---|---|---|
| declare | deps: array of task IDs | Create a ready task |
| claim | actor, attempt | Claim a ready task after all dependencies are accepted |
| start | actor, attempt | Claim owner starts work |
| submit | actor, attempt, artifact | Claim owner supplies an opaque artifact identifier |
| verify | actor, attempt, ref, pass: boolean | Different reviewer label records pass/fail for the exact submitted event |
| accept | actor, attempt, ref | Claim owner records acceptance bound to the exact passing verification event |
| release | actor, attempt | Claim owner releases an active attempt; another claim must increment the attempt |
| cancel | none | A recorded terminal cancellation; does not satisfy dependencies |

Attempts begin at 1 per task and increase consecutively; delayed events from an old attempt cannot be admitted into a re-claim. Accepted and cancelled are terminal. Failed verification is recoverable only by releasing and opening a fresh attempt. Submit and verification references cannot be carried across attempts. Records are rejected at the first issue, with a stable error code and line number.

## Boundaries

Relay Trace checks conformance of the **supplied records**, not external truth. Different actor labels are not identity attestation. A valid trace does not authenticate its producer or claims, validate artifact bytes, authorize work, prove execution, or prove that events were not omitted or reordered before export. The file order, event facts and chosen task IDs have to come from a trusted source when those properties matter. Do not feed real private logs to public CI; export capability-minimal, approved identifiers. The implementation uses bounded single-pass file reads (8 MiB total, 16 KiB per line, 50,000 records, 5,000 tasks and 64 dependencies per task); it neither makes network calls nor executes log contents.

This is an original implementation of general workflow validation patterns. It is not a vendor adapter or a replacement for a workflow engine. The included examples are synthetic.

## License

MIT. See [LICENSE](LICENSE).
