# Behavior-preserving refactoring evidence

Consolidate Group table CSS at its definition and remove superseded three-column layout rules. Existing columns, family indentation and compact fallback are preserved.

Baseline and candidate diff fingerprint: [manifest](manifest.json). Captured 2026-11-30, Chromium on macOS, 1600×1000, light, Japanese/English, identical synthetic data in isolated temporary databases. No existing runtime data used.

- [after/en-group.png](after/en-group.png)
- [after/ja-group.png](after/ja-group.png)
- [before/en-group.png](before/en-group.png)
- [before/ja-group.png](before/ja-group.png)

Reproduction: run `test/e2e/group-list-layout.spec.ts` with `EVIDENCE_DIR` pointing to the before/after directory, before/after applying the source change. Open the Group with parent/children, tags, blocker and PR reference. Expected: unchanged layout and behavior. Observed: both language images are byte-identical. The test additionally checks metadata updates, blocker keyboard focus, cancel/confirm family removal and API/reload persistence. Images alone do not establish persistence. Narrow, archive and virtual-row behavior is covered by existing focused tests; no human usability study or real external provider calls.
