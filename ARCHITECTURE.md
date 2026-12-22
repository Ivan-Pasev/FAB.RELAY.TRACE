# Architecture

Relay Trace has three small layers:

```text
UTF-8 JSON Lines -> bounded parser + exact field validation
                 -> deterministic event replay + DAG validation
                 -> report / per-task behavioral comparison
```

The parser bounds bytes and records and rejects duplicate object keys before replay. The replay engine keeps one state per task and checks each event in ledger order. A dependent task may claim only after every declared dependency is accepted. A claim's attempt number advances upon re-claim; later records must reference that exact attempt. A passing review requires a reviewer label distinct from the claimant and a reference to the exact submission. Acceptance then refers to that exact review. Cancelling a task does not satisfy its dependents.

Comparison uses validated per-task histories. It discards opaque event labels and interleaving between independent tasks, not task identity, dependencies, attempt numbers, reviewers, artifact labels or review outcomes. This makes it possible to spot different behavior even when both traces end with the same totals.

## Reproduce a two-task review

```sh
node cli.mjs check --complete examples/review-retry.jsonl
```

The synthetic `draft` task fails its first review, is released and re-claimed, passes an independent review on attempt two, and is accepted. The dependent `index` task claims only after the accepted draft, then completes. Expect two accepted tasks, no cancellations, and attempts 2 and 1 respectively. Compare it to the independent-task example to see a dependency and transition divergence:

```sh
node cli.mjs diff examples/complete.jsonl examples/review-retry.jsonl
```

This second command should exit **1** because the histories differ; both inputs conform. Neither result proves that an external actor executed, reviewed or authorized anything. Adapters should export only allowed fields and use synthetic or explicitly disclosure-approved IDs. No network or action execution is needed to validate a log.
