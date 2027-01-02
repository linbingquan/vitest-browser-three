# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- `peerDependencies.vitest` is now `^4.1.0 || ^5.0.0` (previously
  `^4.0.0 || ^5.0.0`): `vitest@4.0.0` fails with Vite >= 7.2
  (`Unknown method: getBuiltins`). The CI minimum cell now tests
  `vitest@4.1.0` with Vite 7 instead of pinning `vite@7.0.0`.
- `v0.0.7` is now marked deprecated on npm: its WebGL2 fallback requires
  `three >=0.188.0` despite the declared peer range. `README.md` and the
  compatibility matrix record the deprecation and point users to `v0.0.8`.

## [0.0.8] - 2027-01-02

### Added

- Per-release compatibility matrix (`docs/guide/compatibility.md`) recording
  verified three.js ranges and Vitest versions for `v0.0.1`–`v0.0.8`.
- `rawComputeTest` now allows omitting `options`: `rawComputeTest(name, fn)`
  uses the default backend.
- CI runs the browser suite against every supported three.js release
  (`0.184.0`, `0.185.1`, `0.186.1`, `0.187.0`, `0.188.0`; a weekly scheduled
  run also checks npm `latest`) and against Vitest 4 in addition to Vitest 5.
- `gpuTest` / `gpuFuzzTest` store and read back `int` / `uint` scalars and
  `ivecN` / `uvecN` vectors as exact 32-bit integers, so values above 2^24 are
  no longer collapsed by f32 rounding.
- `gpuFuzzTest` resolves the GPU output type during shader build, so computed
  expressions (e.g. `vec2(x, x.mul(2)).add(...)`) are classified correctly.
- Added `test/regression.test.ts` covering the fixes below.

### Changed

- `peerDependencies.vitest` is now `^4.0.0 || ^5.0.0` (previously `>=4.0.0`),
  matching the majors CI verifies; the only runtime touchpoint is `afterAll`.
- Failure messages now include more diagnostic detail:
  - `closeRel` reports the effective tolerance bound
    (`tolerance * max(|a|, |e|, 1e-12)`), which near zero can be orders of
    magnitude smaller than `tolerance`.
  - A `mat3` / `mat4` failure that passes once the CPU array is transposed now
    appends a `hint:` explaining TSL's constructor order vs `Matrix*.elements`.
  - Storage buffer readback errors explain that the buffer may not have been
    dispatched/registered yet and keep the original error as `cause`.

### Fixed

- Restored three.js `0.184.0`–`0.187.0` support on the WebGL2 fallback.
  `gpuTest` / `gpuFuzzTest` pass an explicit element count to every `storage()`
  node again; without the count, those releases register duplicate
  transform-feedback varyings (`Two transform feedback varyings specify the
  same output variable (nodeVarying0)`), which broke `0.184.0`–`0.187.0` in
  `v0.0.7`. three.js r188 also fixed the bug upstream.
- Invalid inputs now fail loudly instead of silently skipping checks:
  - `gpuTest` rejects async callbacks (assertions after an `await` were
    silently dropped and could let failing tests pass), negative or non-finite
    tolerances, and non-finite, sparse, or malformed expected values.
  - `gpuFuzzTest` rejects `null`, negative, or non-finite tolerances, and
    expected values whose component count does not match the GPU output width.
  - Unknown backend names passed to `gpuTest`, `gpuFuzzTest`, `rawComputeTest`,
    `isBackendAvailable`, or `disposeRenderer` throw instead of being treated as
    an unavailable environment.

### Compatibility

- Verified the full browser suite on `three` `0.184.0`, `0.185.1`, `0.186.1`,
  `0.187.0`, `0.188.0` (84 passed, 1 skipped on each) and on Vitest `4.1.12`
  and `5.1.2`.

Full Changelog: [v0.0.7...v0.0.8](https://github.com/linbingquan/vitest-browser-three/compare/v0.0.7...v0.0.8)

## [0.0.7] - 2026-12-29

### Added

- Exported the `Tolerance` type
  (`number | { kind: "relative" | "absolute"; value: number }`) from both
  `vitest-browser-three` and `vitest-browser-three/pure`. It was already
  referenced by the public `FuzzSpec.tolerance` field but not importable on its
  own, forcing callers to inline the union or index into `FuzzSpec`.

### Changed

- Dropped the removed third `count` argument from `storage()` calls (and
  documentation examples) for three.js r188 compatibility. `storage()` now
  takes only `(value, type)`; the buffer count is derived from the attribute.
  The two-argument form remains compatible with `three >=0.184.0`, so the peer
  dependency range is unchanged.
- `eq` failure messages no longer append a meaningless `(tolerance 0)` — exact
  equality has no tolerance. `closeAbs` / `closeRel` messages are unchanged.

### Compatibility

- Verified against `three@0.188.0` (r188) via browser-mode tests on both WebGPU
  and WebGL2 backends. `tsc --noEmit` passes with `@types/three@0.188.0`.

### Fixed

- `closeRel` / `closeAbs` (which back `gpuTest` and both `gpuFuzzTest` tolerance
  modes) no longer misjudge non-finite values:
  - Exactly equal values — including same-sign `±Infinity` — are now reported as
    equal. Previously `Infinity` vs `Infinity` failed because `Inf - Inf` is
    `NaN`.
  - A non-finite value is never treated as close to a _different_ value.
    Previously the relative bound `tolerance * max(|a|, |e|, 1e-12)` itself
    became `Infinity`, so `Infinity <= Infinity` silently accepted mismatches
    such as `+Infinity` vs `-Infinity`, or `Infinity` vs a finite value (a false
    pass that hid real errors).

  Finite-value comparisons are unchanged.

Full Changelog: [v0.0.6...v0.0.7](https://github.com/linbingquan/vitest-browser-three/compare/v0.0.6...v0.0.7)

## [0.0.6] - 2026-09-28

### Changed

- `gpuFuzzTest` now takes `tolerance` as a `number` (relative, the default)
  or `{ kind: "absolute", value: number }` (absolute) instead of the
  `absolute?: boolean` switch. A bare `tolerance: 1e-3` is unchanged; only
  callers that previously passed `absolute: true` must rewrite it as
  `tolerance: { kind: "absolute", value: 1e-3 }`.

  **Breaking**: `FuzzSpec.absolute` was removed. Callers still passing it will
  fail to compile (`Object literal may only specify known properties`).

  **Migration**:

  Before:

  ```ts
  await gpuFuzzTest("sin", {
    instances: 128,
    input: (i) => (i / 128) * Math.PI * 2,
    test: (x) => sin(x),
    expected: (x) => Math.sin(x),
    tolerance: 1e-3,
    absolute: true,
  });
  ```

  After:

  ```ts
  await gpuFuzzTest("sin", {
    instances: 128,
    input: (i) => (i / 128) * Math.PI * 2,
    test: (x) => sin(x),
    expected: (x) => Math.sin(x),
    tolerance: { kind: "absolute", value: 1e-3 },
  });
  ```

  **Validation**: the tolerance must now be a finite non-negative number
  (`value` in the object form) and `kind` must be `"relative"` or
  `"absolute"`; violations throw a `TypeError` before any GPU work starts.
  Previously `tolerance: NaN` or a negative tolerance made every instance
  report as a failure, `tolerance: Infinity` silently passed every
  comparison, and an unrecognized `kind` silently fell back to relative —
  all now rejected up front. Use a large-but-finite tolerance if you
  intentionally want to relax the check.

### Compatibility

- Developed and tested against `vitest@5.0.3`. The `vitest` peer
  dependency remains `>=4.0.0`: Vitest 4.x is also supported, since the
  only runtime Vitest touchpoint (`afterAll`) is stable across both
  major versions.
- **Breaking**: `FuzzSpec.absolute` has been removed (see `### Changed`).
  Passing it now fails TypeScript compilation; replace it with
  `tolerance: { kind: "absolute", value }`. This ships under the next
  major version bump.

Full Changelog: [v0.0.5...v0.0.6](https://github.com/linbingquan/vitest-browser-three/compare/v0.0.5...v0.0.6)

## [0.0.5] - 2026-09-15

### Changed

- **Breaking**: Removed `configureGPU()`, `getDefaultBackends()`, and
  `resetDefaultBackends()`. They mutated global state, which caused
  cross-file coupling in Vitest workers. Backend selection is now
  per-call only; `DEFAULT_BACKENDS` is a frozen readonly constant
  (`['webgpu', 'webgl']`).

  **Migration**:

  Before:

  ```ts
  beforeAll(() => configureGPU({ backends: ["webgpu"] }));
  ```

  After — pass `backends` per call, or define a one-line wrapper:

  ```ts
  // Option A: per-call
  await gpuTest("test", ({ eq }) => eq(float(1), float(1)), {
    backends: ["webgpu"],
  });

  // Option B: file-local wrapper
  const webgpuTest = (name, fn, opts = {}) =>
    gpuTest(name, fn, { ...opts, backends: opts.backends ?? ["webgpu"] });
  ```

- `gpuTest` failure output now dumps only the failed assertions instead of
  every assertion in the batch, making large-batch failures easier to read.

### Compatibility

- Verified against `three@0.184.0`, `three@0.185.1`, and `three@0.186.0` via local `vp test`.
- Peer range widened from `three >=0.185.0` to `three >=0.184.0`.
- Development dependencies upgraded to `three@0.186.0` and `@types/three@0.186.0`.

### Fixed

- Awaited `renderer.dispose()` during renderer cleanup to avoid a floating promise / unhandled rejection.
- `readUintBuffer` / `readIntBuffer` now throw a clear error when passed a
  non-storage `BufferAttribute`, instead of failing later with a cryptic
  backend error.

### Documentation

- Clarified installation steps and added a compatibility note.

Full Changelog: [v0.0.4...v0.0.5](https://github.com/linbingquan/vitest-browser-three/compare/v0.0.4...v0.0.5)

## [0.0.4] - 2026-09-09

### Added

- `resetDefaultBackends()` function to restore library-wide default backends.
- Public export of `getDefaultBackends()` for retrieving the current default backend configuration.

### Changed

- `GPUAssert` methods (`eq`, `greaterThan`, `greaterThanOrEqual`, `lessThan`, `lessThanOrEqual`) now accept `ExpectedValue` (`Node | number | number[] | TypedArray`) instead of only `Node`, enabling direct CPU constant comparisons.
- `configureGPU` now validates backend names, throwing an error for unsupported values.
- Installation commands in README and user guide unified to use `npm install -D` consistently.

### Fixed

- Corrected scalar broadcast in `padToVec4` when `count === 1`; scalar values now broadcast to all four components instead of only the first.
- `rawComputeTest` now soft-skips tests when the backend does not provide feature detection (`typeof renderer.hasFeature !== "function"`), matching the documented behavior.
- Canary value is now randomized per test × backend invocation, preventing stale-kernel false positives on the WebGL2 fallback.
- Improved error messages with defensive checks and accurate formatting.
- Test stability improvements: WebGPU-only tests are skipped when WebGPU is unavailable, and backend configuration tests no longer mutate global state.

### Refactored

- Replaced unsafe `as never` type assertions with typed checks.
- Removed duplicate code and redundant logging.
- Improved readability in `AssertionNode` by extracting a `SetupBuilder` type alias and removing the redundant `isMatrix` variable.

### Documentation

- Added Pure API guide and corresponding README section.
- Synchronized `requiredFeature` behavior and canary error examples with implementation.
- Added half-step sampling guidance and consolidated examples.
- Updated API reference for new types and signatures.
- Corrected platform notes and backend failure message format.
- Clarified that `pure` entry functions like `configureGPU` still mutate global state when called.

Full Changelog: [v0.0.3...v0.0.4](https://github.com/linbingquan/vitest-browser-three/compare/v0.0.3...v0.0.4)

## [0.0.3] - 2026-09-06

### Added

- `gpuFuzzTest` now supports an `absolute` tolerance option for comparing values using absolute error (`|a - e| <= tolerance`) instead of relative error. This is useful for periodic functions like `sin` and `cos` where f32/f64 precision differences can cause relative tolerance to fail near zero crossings.

### Changed

- Relaxed `peerDependencies` ranges: `three >=0.185.0` and `vitest >=4.0.0`, allowing users more upgrade flexibility.
- Documentation examples now include explicit vitest imports (`it`, `expect`) for a better copy-paste experience.
- Improved type annotations in code examples (e.g., `WebGPURenderer`).

### Fixed

- Corrected the WebGPU feature name in raw-compute examples (`subgroups`).
- Removed an unnecessary unsigned conversion (`>>> 0`) in the atomic bitwise operations example.

Full Changelog: [v0.0.2...v0.0.3](https://github.com/linbingquan/vitest-browser-three/compare/v0.0.2...v0.0.3)

## [0.0.2] - 2026-09-06

### Added

- `rawComputeTest`: Low-level GPU compute testing API with full control over dispatch shape, shared/atomic memory, and inspection of workgroup/subgroup identity values.
- `readUintBuffer` / `readIntBuffer`: Integer buffer readback functions for reading `uint` and `int` storage buffers, preserving exact integer values. These functions require explicitly passing the underlying storage attribute (`node.value`) rather than the TSL node itself, providing compile-time type safety.
- User documentation published with the package: `docs/guide/` now contains a complete user guide, API reference, and runnable examples.

### Changed

- Streamlined `README.md` to keep the quick start and feature overview, moving detailed content to `docs/guide/`.
- Updated internal `docs/DECISIONS.md` with the latest design decisions.
- Restructured the test suite by API functionality to improve maintainability.

Full Changelog: [v0.0.1...v0.0.2](https://github.com/linbingquan/vitest-browser-three/compare/v0.0.1...v0.0.2)

## [0.0.1] - 2026-08-23

### Added

- Initial release.
- `gpuTest` / `gpuFuzzTest`: GPU-native assertions for three.js TSL expressions.
- Assertions run as compute shaders on real backends (WebGPU, with WebGL2 fallback), with results read back and compared on the CPU.
- Dual entry points: default (`vitest-browser-three`, with automatic GPU cleanup) and side-effect-free (`vitest-browser-three/pure`).
- Multi-backend support with soft-skipping when a backend is unavailable.

Full Changelog: [v0.0.1](https://github.com/linbingquan/vitest-browser-three/commits/v0.0.1)

[0.0.7]: https://github.com/linbingquan/vitest-browser-three/compare/v0.0.6...v0.0.7
[0.0.6]: https://github.com/linbingquan/vitest-browser-three/compare/v0.0.5...v0.0.6
[0.0.5]: https://github.com/linbingquan/vitest-browser-three/compare/v0.0.4...v0.0.5
[0.0.4]: https://github.com/linbingquan/vitest-browser-three/compare/v0.0.3...v0.0.4
[0.0.3]: https://github.com/linbingquan/vitest-browser-three/compare/v0.0.2...v0.0.3
[0.0.2]: https://github.com/linbingquan/vitest-browser-three/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/linbingquan/vitest-browser-three/commits/v0.0.1
