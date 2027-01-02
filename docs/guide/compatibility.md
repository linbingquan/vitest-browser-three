# Compatibility Matrix

Per-release support for `three.js` and `Vitest`, verified by running each
released tag's own browser test suite against every three.js version listed.

> **How this was measured** (2027-01-02): each tag was checked out in a clean
> worktree, dependencies installed from its lockfile, and `vitest run` executed
> in headless Chromium with software WebGL2 (SwiftShader under Xvfb). The
> WebGPU backend was not available in the test environment; the WebGL2 path is
> the stricter one for three.js `0.184.0`–`0.187.0`. `three` was swapped with
> `--no-save` / `--save-exact` per run so the tag's source stayed unchanged.

## Released versions

| Release             | Date       | Declared `three` peer | Verified on `three` (WebGL2)                                           | Vitest baseline |
| ------------------- | ---------- | --------------------- | ---------------------------------------------------------------------- | --------------- |
| v0.0.1              | 2026-08-23 | `>=0.185.0`           | 0.184.0–0.188.0 (46 passed)                                            | 4.1.10          |
| v0.0.2              | 2026-09-06 | `>=0.185.0`           | 0.184.0–0.188.0 (41 passed)                                            | 4.1.10          |
| v0.0.3              | 2026-09-06 | `>=0.185.0`           | 0.184.0–0.188.0 (48 passed)                                            | 4.1.10          |
| v0.0.4              | 2026-09-09 | `>=0.185.0`           | 0.184.0–0.188.0 (48 passed)                                            | 4.1.11          |
| v0.0.5              | 2026-09-15 | `>=0.184.0`           | 0.184.0–0.188.0 (50 passed, 1 skipped)                                 | 4.1.11          |
| v0.0.6              | 2026-10-08 | `>=0.184.0`           | 0.184.0–0.188.0 (54 passed, 1 skipped)                                 | 5.0.3           |
| v0.0.7 (deprecated) | 2026-12-29 | `>=0.184.0`           | **0.188.0 only** (66 passed, 1 skipped); 0.184.0–0.187.0 fail 21 tests | 5.1.2           |
| v0.0.8              | 2027-01-02 | `>=0.184.0`           | 0.184.0–0.188.0 (84 passed, 1 skipped)                                 | 4.1.12, 5.1.2   |

"Vitest baseline" is the version pinned in the release's `devDependencies` and
used to run the tests above. Releases `v0.0.1`–`v0.0.5` were developed against
Vitest 4.1.x and `v0.0.6`–`v0.0.7` against Vitest 5.x; all of them declare
`vitest >=4.0.0`. `v0.0.8` declares `vitest ^4.0.0 || ^5.0.0` and was verified
on both 4.1.12 and 5.1.2. Unreleased changes on `dev` are verified with the
same matrix before each release (`npm run test:three`); see `CHANGELOG.md`.

## Notes on v0.0.7 and three.js 0.184.0–0.187.0

`v0.0.7` is deprecated on npm (2027-01-02). It declares `three >=0.184.0`,
but on the WebGL2 fallback it fails on three.js `0.184.0`–`0.187.0` with:

```
Two transform feedback varyings specify the same output variable (nodeVarying0).
```

The trigger is three.js's own handling of `storage()` nodes created without an
explicit element count (`storage(buffer, "vec4")`). `v0.0.1`–`v0.0.6` passed
the count explicitly and work across `0.184.0`–`0.188.0`; `v0.0.7` dropped it
when storage creation became lazy. `v0.0.8` restores the explicit count, so
`>=0.184.0` is accurate again. three.js r188 also fixed the bug upstream.

**If you are on `v0.0.7`:** upgrade to `v0.0.8`, use `three >=0.188.0`, stay on
`v0.0.6`, or pass an explicit count if you create your own `storage()` nodes
(`storage(buffer, "vec4", count)`). See
[troubleshooting.md](./troubleshooting.md#webgl2-error-two-transform-feedback-varyings-specify-the-same-output-variable).

## Verifying locally

```bash
# current dev tree against every supported three.js version
npm run test:three

# minimum supported Vitest / Playwright / three stack
npm run test:compat -- --vitest 4.0.0 --playwright 1.62.0 --vite 7 --three 0.184.0

# latest supported Vitest majors (provider version tracks vitest exactly)
npm run test:compat -- --vitest 4 --playwright latest
npm run test:compat -- --vitest 5 --playwright latest

npm ci   # restore devDependencies after --no-save installs
```

`@vitest/browser-playwright` (and its `@vitest/browser` dependency) is pinned
to the exact matching `vitest` version, so only `vitest` is passed to the
compat script; it installs the matching provider automatically. CI runs the
minimum cell and the latest Vitest 4/5 cells in `.github/workflows/ci.yml`,
and the scheduled weekly run resolves `latest` versions fresh.

The full browser test suite also runs in CI against each supported three.js
release (`0.184.0`, `0.185.1`, `0.186.1`, `0.187.0`, `0.188.0`) via the
`three.js version matrix` jobs; a weekly scheduled run adds the latest
published three.js version.

If you upgrade and encounter issues, check the runtime error messages for
clues, consider pinning the dependency temporarily, and open an issue with your
three.js/Vitest/Playwright versions if you believe it is a bug.
