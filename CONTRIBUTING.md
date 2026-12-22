# Contributing to Relay Trace

Research and engineering contributions are welcome, including from the Digital Fabrica Theory (DFT) community and GILC scientists. This is an open invitation to contribute to this project, not a statement of institutional ownership or endorsement.

A good first contribution is a small synthetic trace that distinguishes two behaviors an orchestrator might otherwise report as equivalent. Useful topics include dependency cancellation, delayed completions after reclaim, and the difference between log conformance and real-world evidence.

1. For a behavior change, start with a short issue: observed behavior, expected behavior, and a minimal synthetic example. For a straightforward documentation correction, open a pull request directly.
2. Keep the patch focused. Add a test that fails for the old behavior and passes with the change. Run `node --test` and the relevant CLI examples; report exact commands, Node version, OS, and checks not run.
3. Explain any format or output compatibility change. Prefer an explicit version change over silent reinterpretation of published traces.
4. Only submit material you have the right to contribute under this project's MIT license. Identify borrowed code or data, its source and license before copying it. If automated tools helped produce a material contribution, disclose their role and confirm that you reviewed the result and its rights.
5. Keep real logs, identifiers, private links, secrets and unpublished results out of issues, pull requests and test fixtures. For sensitive reports use [SECURITY.md](SECURITY.md).

Opening an issue or pull request does not confer access to any private project or review material. A maintainer reviews scope, rights and evidence before accepting a contribution.
