# citation-researcher

status: DONE_WITH_CONCERNS

## Commands

- `node --test citation-researcher/test/manifest.test.js` — exit 0, pass 3, fail 0
- `node --test citation-researcher/test/manifest.test.js citation-researcher/test/citations.test.js` — exit 0, pass 11, fail 0
- `npm test --prefix citation-researcher` — exit 0, pass 18, fail 0
- `node --test citation-researcher/test/golden.test.js` — exit 1, pass 0, fail 1
- `npm test --prefix citation-researcher` (after Task 4) — exit 0, pass 18, fail 0

`citation-researcher/build/` does not exist.

## Task 4

`golden.test.js` is the plan's test, unchanged. `node --test citation-researcher/test/golden.test.js` failed:

```text
bootloader build failed (2): build is not wired
```

`bootloader/bin/manifold-bootloader` is present and exits 2 with stderr `build is not wired` before it looks for the harness. `runtime/bin/manifold` is absent. The test was not weakened and the bootloader was not stubbed.
