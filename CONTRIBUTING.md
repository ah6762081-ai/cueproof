# Contributing to CueProof

An issue with a short, reproducible caption sample is particularly helpful.
Replace names and dialogue with synthetic text and keep just enough timestamps
to reproduce the bug. Include the expected result, actual issue code, and
browser or Node version. Do not post client footage, private scripts, API
tokens, or full JSON reports. A report includes the subtitle payload.

## Work locally

Use Node 22 or 24 with full ICU. There are no dependencies to install.

1. Reproduce the problem in a small test under `test/`.
2. Keep parsing and checks in `src/core.mjs` independent of the DOM and Node APIs.
3. For a new rule, provide a stable code, severity, source line, English and
   Chinese messages, and boundary tests. Document how to suppress a false positive.
4. Run `node --test` and `node scripts/build.mjs`.
5. If the browser code changes, copy the rebuilt HTML into `offline/` and
   run `cd offline && sha256sum cueproof.html > SHA256SUMS` in a subshell.
   CI compares the standalone copy with a fresh build.
6. For a UI change, test both languages at desktop and phone widths, tab through
   the controls, and verify that an exported report matches the visible counts.
   Open the standalone page with the network disconnected as a final check.

A pull request should describe the behavior change and any compatibility impact.
Contributions are distributed under the project's MIT license.
