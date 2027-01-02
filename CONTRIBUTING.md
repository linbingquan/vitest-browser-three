# Contributing

## Development Setup

```bash
npm install         # install dependencies
npm run check       # format + lint
npm run test:unit   # pure Node tests (no GPU required)
npm run test:ci     # CI gate: unit + browser tests, fails on unexpected skips
```

`npm test` runs the unit tests followed by the browser suite in
`test/*.test.ts`. `npm run test:ci` runs the same suites through
`scripts/run-tests.mjs`, requires both `webgpu` and `webgl` backends by default
(override with `REQUIRE_BACKENDS=...`), and also fails when any test was
skipped beyond the explicit allowlist, so it is the command CI and the
compatibility matrices use.

## Testing conventions

- **Pure unit tests** live in `test/unit/*.test.ts` and run in Node via
  `vitest.unit.config.ts` (`npm run test:unit`). They must not need a GPU
  backend or import the default library entry at runtime. Comparison math and
  shader-error hook handling belong here.
- **Browser-mode GPU tests** live at `test/*.test.ts` and require a Chromium
  with working WebGPU/WebGL2 backends (`vite.config.ts`). `test/unit/**` is
  excluded from that config.
- **No silent skips.** GPU-only tests use `it.skipIf(!webgpuAvailable)` /
  `describe.skipIf(...)`, which turns into a skipped test when a backend is
  missing. `scripts/run-tests.mjs` fails on any skipped test unless it matches
  `ALLOWED_SKIPS` (only the intentional "when WebGPU is unavailable" test).
  When adding a test that must skip in a fully capable environment, add an
  entry with a reason there; otherwise the CI job fails and lists the skipped
  tests. A local `vitest run -t ...` that reports `N passed | M skipped` is
  not GPU validation.

Tests that import from the default entry (`../src/index.ts`) get per-file GPU
renderer cleanup automatically — the entry registers `afterAll(disposeRenderer)`
on import. Do **not** add hand-written `afterAll` blocks in those files.

Manual cleanup is only needed when importing from the side-effect-free
`vitest-browser-three/pure`: either register `afterAll(disposeRenderer)`
yourself or use a Vitest setup file (see the [Renderer Cleanup](docs/guide/configuration.md#renderer-cleanup)
section in the configuration guide).

## Testing across three.js versions

`.github/workflows/ci.yml` (`three-versions` + `three-test` jobs) runs
`npm run test:ci` in a matrix, one job per three.js version. The version list lives in
`scripts/test-three-versions.mjs` (`DEFAULT_VERSIONS`); update it when the
supported range or the `devDependencies.three` baseline changes. The suite
passes on `0.184.0`–`0.188.0` under WebGL2 because every `storage()` node
receives an explicit element count; without the count, three r0.184–r0.187
registers duplicate transform-feedback varyings. The scheduled run adds
whatever npm currently tags as `latest`, so new three.js releases show up as
a failed job without a code change.

Reproduce the matrix locally (installs each version with `--no-save
--no-package-lock`, then restores the original version):

```bash
npm run test:three
npm run test:three -- --versions 0.184.0,0.188.0
npm run test:three -- --latest
```

Before pushing changes to shader generation, TSL builders, backend handling, or
error reporting, run the oldest and newest supported three.js versions at
minimum (`npm run test:three -- --versions 0.184.0,0.188.0`), or reproduce the
lowest compatibility cell:

```bash
npm run test:compat -- --vitest 4.1.0 --playwright 1.62.0 --vite 7 --three 0.184.0
```

Upstream behavior can differ across supported versions (for example three
r0.184 does not report WebGPU compute pipeline errors at all), so a regression
test that passes on the devDependency's three version is not enough.

Each CI job writes a pass/fail table to its job summary. Format and type
checks still run once against the current devDependency in `ci.yml`; the
matrix focuses on runtime browser tests.

## Testing across Vitest versions

`vitest` is declared as `^4.1.0 || ^5.0.0`. `@vitest/browser-playwright` and
`@vitest/browser` require the exact matching `vitest` version, so the
`compat` job in `ci.yml` derives the provider version from the resolved
`vitest` version. The matrix runs three cells: the lowest supported stack
(`vitest@4.1.0`, `@vitest/browser-playwright@4.1.0`, `playwright@1.62.0`,
`vite@7`, `three@0.184.0`), plus the latest Vitest 4 and latest Vitest 5 with
the latest Playwright. Vitest 4.0.x is excluded: `vitest@4.0.0` rejects
Vite's `getBuiltins` module-runner request introduced in Vite 7.2.0
(`Unknown method: getBuiltins`), so the 4.1 floor avoids pinning Vite to 7.0.x
for a single broken patch release. On the scheduled run, `latest` specs accept
fresh releases automatically; a weekly failed job reports upstream breakage
without a code change. Reproduce a cell locally with:

```bash
npm run test:compat -- --vitest 4.1.0 --playwright 1.62.0 --vite 7 --three 0.184.0
npm run test:compat -- --vitest 4 --playwright latest
npm run test:compat -- --vitest 5 --playwright latest
npm ci   # restore devDependencies (the script installs with --no-save)
```

For browser tests to exercise SwiftShader/Vulkan in restricted containers,
install Chromium with its system dependencies (`npx playwright install chromium
--with-deps`). If a backend still fails to initialize, the browser suite fails
and `npm run test:ci` lists the skipped GPU tests; do not count that run as
validation of GPU behavior — verify in CI or an environment with working
WebGPU/WebGL2 backends.

## Release process

Releases are published automatically by `.github/workflows/publish.yml`
using npm trusted publishing (OIDC) — no npm token is involved.

1. Finalize the changelog on `main`: rename `## [Unreleased]` in
   `CHANGELOG.md` to `## [X.Y.Z] - YYYY-MM-DD` (leave a fresh empty
   `[Unreleased]` on top) and commit.
2. Bump, tag, and push from `main`:

   ```bash
   npm run release   # bumpp: bumps package.json, commits, tags vX.Y.Z, pushes
   ```

3. The tag push triggers `publish.yml`: it validates the tag (semver format,
   matches package.json, on main, version not yet published), runs the full
   quality gate (format, lint, typecheck, browser-mode tests), publishes to
   npm with provenance, and creates the GitHub Release from the matching
   CHANGELOG.md section. The exact tarball published to npm is also
   attached to the Release.

Notes:

- Never reuse or move a published tag; bump a new version instead.
- If a run fails after `npm publish` succeeded, re-run the failed job: the
  workflow skips publishing and completes the GitHub Release.
- The filename `publish.yml` is registered with npm trusted publishing
  (`npm trust list vitest-browser-three`); renaming the file breaks publishing.
