# Design Decisions & Platform Findings

> 中文译本：[`DECISIONS.zh.md`](./DECISIONS.zh.md) — English version is authoritative.

> This document records important decisions and empirical platform quirks
> encountered during development, so we don't re-investigate them later.
> The project is currently an unpublished single-maintainer effort; we use
> a lightweight single document instead of full ADR. If the contributor base
> grows, this can be upgraded to an ADR directory.

## Upstream alignment

Reference upstream: three.js prototype GPU test utilities (Vitest-based since
[three.js PR #35323](https://github.com/mrdoob/three.js/pull/35323)), currently at:

- [`gpu-test-utils.js`](https://github.com/mrdoob/three.js/blob/dev/test/unit/src/nodes/tsl/gpu-test-utils.js) — `gpuTest` / `gpuFuzzTest`
- [`gpu-raw-test-utils.js`](https://github.com/mrdoob/three.js/blob/dev/test/unit/src/nodes/tsl/gpu-raw-test-utils.js) — `rawComputeTest` / `readUintBuffer` / `readIntBuffer`

| Aspect                           | Upstream                                                                                                           | Our choice                                               | Rationale                                                                                                                                                                                                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| gpuFuzzTest shape                | `(name, count, buildFn, options)` positional                                                                       | `(name, spec)` object                                    | Self-documenting; CPU reference values are central to our purpose                                                                                                                                                                                                                      |
| Fuzz input generation            | GPU-side from `instanceIndex` (buildFn receives the instance index; inputs are derived by the user)                | CPU deterministic function → storage buffer              | Supports arbitrary distributions; matches CPU expected function model                                                                                                                                                                                                                  |
| Per-instance multiple assertions | site budget (`maxSitesPerInstance`)                                                                                | single `test` expression                                 | Avoids WebGL2 transform-feedback buffer budget issues                                                                                                                                                                                                                                  |
| message parameter                | yes                                                                                                                | yes                                                      | Implemented, tested, and documented                                                                                                                                                                                                                                                    |
| Backend configuration            | Per-call `backends` option only                                                                                    | Per-call `backends` option only                          | Aligned with upstream. A suite-level default is expressible as a one-line user-written wrapper around `gpuTest`; we do not ship one because the wrapper is trivial and users may want to define their own (e.g. from `process.env`).                                                   |
| Renderer lifecycle               | Shared cache, no automatic cleanup                                                                                 | Shared cache + auto-dispose via `afterAll` in main entry | Reduces boilerplate; pure entry remains opt-in for manual control                                                                                                                                                                                                                      |
| Canary value generation          | Random per test × backend (`randomCanaryValue()`)                                                                  | Random per test × backend (`randomCanaryValue()`)        | Adopted upstream strategy to prevent stale-kernel false positives on the WebGL2 fallback                                                                                                                                                                                               |
| gpuFuzzTest matrix support       | Opt-in via `maxColumnsPerSite` (default 1; 3/4 for mat3/mat4)                                                      | Not supported                                            | Matrix-valued outputs are not a strong fuzz use case — matrix formulas are polynomial, so a few hand-picked inputs cover what a large sample would. Per-row `vec2`/`vec3` fuzz calls express the same coverage with finer-grained failure reporting. Revisit on specific user request. |
| rawComputeTest context           | `{ assert, renderer }` (includes Vitest `assert` object)                                                           | `{ renderer }` (caller uses Vitest's `expect`)           | Framework-agnostic; caller controls assertion style                                                                                                                                                                                                                                    |
| Buffer readback helpers          | `readUintBuffer` / `readIntBuffer` in raw utils; float handled by an internal `readBuffer` in the assertion module | `readUintBuffer` / `readIntBuffer` in raw utils          | Aligned with upstream — both modules expose only the integer readback needed by atomic/subgroup tests. Float assertions belong to `gpuTest`.                                                                                                                                           |

**Overall strategy**: maintain our own implementation, absorb upstream design
ideas (canary detection, bare-instanceIndex addressing, AssertWriteNode-style
type resolution), and do not depend on three.js's internal test utilities.
We monitor commits touching `test/unit/src/nodes/tsl/gpu-test-utils.js` and
`test/unit/src/nodes/tsl/gpu-raw-test-utils.js` (migrated from QUnit to Vitest
in [three.js PR #35323](https://github.com/mrdoob/three.js/pull/35323)), and
will re-evaluate switching or providing a compatibility layer once the upstream
graduates into an official API. (Empirically, the upstream prototype has had
minimal evolution: PR #35323 only adapted the runner to Vitest and added
`disposeSharedRenderers()` with `test/gpu/setup.js` cleanup — no public API change.)

## API surface minimalism

- **Principle**: A public API is added only when the functionality it
  exposes cannot be achieved by the user in one or two lines of their
  own code, and when no existing API covers the same use case.
- **Applied during 0.0.x** (three APIs introduced then removed before
  release):
  - `createGpuTest({ backends })` — a closure-based suite-level default
    for backend selection. Replaced by a one-line user-written wrapper;
    the factory added no capability over `gpuTest(name, fn, { backends })`,
    and gave users no room to define their own defaults (e.g. from
    `process.env`).
  - `readFloatBuffer` — a public readback helper for float storage
    buffers. Float values are asserted through `gpuTest` / `gpuFuzzTest`,
    which handle tolerance and diagnostics; exposing raw float readback
    would invite users to bypass the assertion layer.
  - `canaryCheck()` — a public probe for "can this backend execute a
    compute kernel". The internal canary already covers the same failure
    mode within `gpuTest` / `gpuFuzzTest`; a standalone probe duplicated
    the mechanism without adding a user-facing capability.
- **Rationale**: All three were introduced during development and removed
  after asking "can the user do this in a few lines?" — the answer was
  yes for all three. Keeping them would have enlarged the public surface
  without adding capability.
- **Revisit**: If a future use case genuinely cannot be expressed in a
  few lines of user code, add the API then, with a rationale specific to
  that case.

## Local naming conventions

- `*Buffer` — `StorageInstancedBufferAttribute` instances (CPU-side descriptors)
- `*Storage` / `*StorageNode` — TSL `storage()` nodes (GPU-side shader variables)

Role-based naming over type-based naming; matches upstream
`gpu-test-utils.js` where `readUintBuffer(renderer, buffer)` uses
`buffer` for the same type. Unsuffixed `buffer` is acceptable when only
one buffer is in scope.

## Platform findings

### WebGL2 transform-feedback addressing constraint

- **Finding**: any write target other than the bare `instanceIndex` node
  (arithmetic offsets, JS constant indices) collapses to slot 0.
- **Impact**: batch dispatch must use `If(instanceIndex.equal(row), ...)`.
  When exactly one instance is dispatched per pass (e.g., the old
  single-call gpuTest) `instanceIndex` is always 0, so constant indexing must
  be used — the two patterns must not be mixed; choose according to dispatch
  structure.

### three r0.184–r0.187 WebGL2 duplicates transform varyings without explicit storage count

- **Finding**: on the WebGL2 fallback, a compute kernel whose `storage()` node
  is created without an explicit element count fails during shader linking with
  `Two transform feedback varyings specify the same output variable (nodeVarying0)`.
  Instrumenting `GLSLNodeBuilder.registerTransform` shows each storage node's
  `generate()` runs twice, pushing the same `${varyingName}` twice; the
  resulting pipeline has no `attributes`, which surfaces in this library as
  `Cannot read properties of undefined (reading 'isStorageInstancedBufferAttribute')`.
- **Verified upstream**: a minimal pure-three script
  (`storage(buffer, "vec4")` + `Fn(...).compute()`, WebGL2) reproduces the
  failure on r0.187 without importing this library; passing the count explicitly
  (`storage(buffer, "vec4", count)`) makes the same kernel link and run on
  r0.184–r0.187.
- **Fix**: every `storage()` call in this library now passes an explicit
  element count (`totalRows`). r0.188 also fixed the node build upstream.
  `v0.0.1`–`v0.0.6` already passed explicit counts and passed on r0.184–r0.187;
  `v0.0.7` dropped the count when storage creation became lazy and therefore
  requires r0.188 on WebGL2 despite declaring `three >=0.184.0` (recorded in
  `docs/guide/compatibility.md`).
- **Impact**: minimum supported peer remains `three >=0.184.0`; the CI matrix
  covers `0.184.0`, `0.185.1`, `0.186.1`, `0.187.0`, `0.188.0`. Consumers who
  call `storage()` themselves on old three should pass the count too.

### three r0.185 unused storage node breaks buffer registration

- **Finding**: creating a storage node that is never used inside a kernel
  causes backend buffer registration to fail for other used attributes
  (`getArrayBufferAsync` throws `'size' of undefined`).
- **Impact**: gpuTest's empty-assertion guard must run **before** reading
  `expectedStorage`, because with zero assertions that buffer is never written
  by the kernel.

### TSL `mat4(Matrix4)` transpose difference

- **Finding**: TSL's `mat4(Matrix4)` is transposed relative to
  `Matrix4.elements` (column-major).
- **Impact**: matrix tests should verify through transformation behavior
  (e.g., transformed vectors), not raw element comparison.

### TSL `compute` dispatch parameter semantics

- **Finding**: `node.compute(totalInvocations, [workgroupSize])` — the first
  argument is the **total number of invocations/instances**, not the number of
  workgroups. `instanceIndex` ranges from `0` to `totalInvocations - 1`.
  The optional second argument groups threads into workgroups; omit it or
  use `[1]` for single-thread-per-workgroup dispatch.
- **Impact**: tests like `rawComputeTest` that verify cross-workgroup atomicity
  should keep `totalInvocations` equal to the expected call count and use
  `[workgroupSize]` to control grouping.
- **Upstream reference**: three.js `GPUAtomicsStorage.tests.js` uses
  `.compute(dispatchCount, [WORKGROUP_SIZE])` throughout, with assertions
  expecting `dispatchCount` (not `dispatchCount * WORKGROUP_SIZE`).

### Canary silent failure detection

- **Finding**: when a shader fails to build (e.g., NaN literal reaching
  generated WGSL), `computeAsync` may **not reject**, only logging an async
  console error; all buffers read back zero-initialized, causing every
  assertion to silently pass as 0-vs-0.
- **Decision**: reserve one row for an unconditional canary, generated
  randomly per test × backend invocation (`randomCanaryValue()`). Check it
  after readback using strict equality (`===`). WebGL2 storage buffers are
  effectively single-read, so the canary and data comparisons share the same
  readback array.
- **Upstream note**: Upstream identified and reproduced a stale-kernel
  vulnerability with fixed constant canaries on the WebGL2 fallback. We have
  adopted the same random-canary strategy (`randomCanaryValue()`) to close
  that gap.

### TSL `color()` node type normalization

- **Finding**: `color(hex)` produces a node whose resolved type is `"color"`,
  not `"vec3"`, even though it behaves as vec3 in shaders.
- **Decision**: AssertionNode normalizes `"color"` to `"vec3"` before type
  comparison, so `closeRel(colorNode, [r, g, b])` works directly.

### fp32/f64 divergence at discontinuities (fuzz reference values)

- **Finding**: fuzz inputs are rounded to f32 for the GPU upload, but the CPU
  reference was computed from the f64 value. Near `fract`/`step` thresholds
  the two can land on opposite sides of a discontinuity and fail even though
  both are "correct".
- **Decision**: (1) `expected(x, i)` receives the f32-rounded input
  (`Math.fround`), matching what the GPU actually gets; (2) CPU references
  must compare against f32-rounded constants (`Math.fround(0.15)`, not
  `0.15`) when mirroring shader literals; (3) users are advised to use
  half-step sampling (`(i + 0.5) / n`) when sweeping near discontinuities
  (`fract`, `step`) so inputs never land exactly on them — this is a
  recommendation in the guide, not enforced by the library.

### Real-world snippet coverage

Planned snippets (not yet implemented):

- band shading (Fn/step/abs/mix/color)
- animated edge-distorted stripes (uv/time/distance/fract/negate)
- If/Else conditional color selection
- stylized rim-lit shading (normalize/dot/max/pow/smoothstep/clamp with a three-vec3 Fn)

Acceptance criteria for new snippets: they must cover compilation modes not
yet exercised, and geometry/render-context nodes (positionLocal, uv, time)
must be refactored into explicit parameters.

## Plugin & fixture extensibility

- The current assertion set (eq/closeAbs/closeRel/relational) is closed and
  sufficient for the initial release.
- A future plugin system for custom comparison kinds is feasible without any
  GPU-side changes: all comparisons happen on the CPU after readback, so it
  reduces to converting `compareComponents`/`describeFailure` into a
  registry (light-to-medium effort).
- A Vitest fixture extension (`test.extend()`) is feasible by wrapping
  `gpuTest` into a harness factory (`createGpuHarness()` returning
  assert/run/dispose); the renderer singleton can be made injectable if a
  fixture needs isolated instances (medium effort).
- Neither extension forces a breaking change of the existing `gpuTest`
  signature, so no groundwork is needed now.

## Multi-backend strategy

- Suites default to both backends: `['webgpu', 'webgl']` (the latter is
  `WebGPURenderer` with `forceWebGL: true`).
- Unavailable backends are soft-skipped with a `console.warn`; the test only
  fails when no requested backend is available.
- Backend selection is per-call only; the library does not provide a
  suite-level default API (users may write a one-line wrapper if desired).
- Backend-scoped failures append a `[backend: xxx]` tag to error messages
  (append-only, so message-based regex assertions keep matching).

## Renderer caching

- Renderers are cached per backend; failed init is remembered (`failed`
  flag) so probes stay cheap.
- A non-rethrowing `.catch` on the cached promise marks failure and logs,
  while preserving the original rejection for the first caller — later calls
  throw synchronously via the `failed` flag (no unhandledrejection noise).

## Raw compute buffer readback

- **Decision**: integer readback helpers require the storage attribute
  (`node.value`), not the TSL node itself. This gives compile-time safety
  and keeps the helper's responsibility single; unlike the untyped upstream
  prototype, we do not auto-unwrap nodes. Callers explicitly pass `.value`.
- **Decision**: when `requiredFeature` is set and the renderer does not
  support it (`renderer.hasFeature(...)` returns false), **or the backend
  does not provide feature detection** (`typeof renderer.hasFeature !== "function"`,
  e.g. WebGL fallback), the test is soft-skipped with a
  warning instead of failing. This keeps `subgroups` and other
  feature-dependent tests portable across backends and CI environments.

## Test classification

- Pure math/expression tests (`test/math.test.ts`)
- Fuzz testing (`test/fuzz.test.ts`)
- Multi-backend & probing tests (`test/backend.test.ts`)
- Canary mechanism (`test/canary.test.ts` — internal canary regression test)
- Raw compute & integer readback tests (`test/raw-compute.test.ts`)
- Tolerance semantics unit tests (`test/tolerance.test.ts`)

### Type-safety governance for three internals

- Minimal structural interfaces for untyped three APIs live in
  `src/three-internals.ts` (single source of truth for our assumptions).
- `AssertionNode.setup` types its builder as
  `NodeBuilderLike & Parameters<Node["getNodeType"]>[0]` instead of
  deep-importing three's internal NodeBuilder class (fragile across minor
  versions and conflicts with the externalization policy).

## Dependency strategy

- `three` and `vitest` / `@vitest/*` are always external and never inlined.
  An early build once auto-inlined vitest internals through a transitive
  entry; this is now guarded by the `neverBundle` config.
- `three >=0.184.0` and `vitest ^4.1.0 || ^5.0.0` are declared as
  peerDependencies; the library imports vitest at runtime, so consumers must
  have vitest installed directly. CI runs the browser suite on both Vitest 4
  and 5 (the only runtime touchpoint is `afterAll`). Vitest 4.0.x is excluded:
  `vitest@4.0.0` rejects the `getBuiltins` module-runner request used since
  Vite 7.2, so supporting it would mean pinning an outdated Vite.
- `pack.exports` auto-generation is disabled: tsdown's experimental exports
  metadata rewrites the package.json `exports` map without the `"types"`
  conditions, breaking TypeScript consumers under node16/nodenext/bundler
  resolution. The exports map is hand-maintained instead; revisit only if a
  future tsdown preserves existing conditions.

## Tolerance semantics

- `closeRel` uses the standard relative formula
  `|a - e| <= tolerance * max(|a|, |e|, 1e-12)`.
  This was chosen over the earlier floor-1 formula
  (`tolerance * max(1, |e|)`) because it behaves consistently for values
  smaller than 1: the floor-1 formula effectively became an absolute
  tolerance for small inputs, which was surprising and harder to reason
  about. The standard formula is also what most testing libraries use for
  relative comparisons.
- `closeAbs` remains available for explicit absolute tolerance.
- CPU constants can be passed directly to `closeAbs` / `closeRel`; they are
  converted internally via `cpuToNode()`.
- `gpuFuzzTest` defaults to relative tolerance (same formula as `closeRel`).
  `tolerance` accepts a bare number (relative) or `{ kind: "absolute", value }`
  for absolute tolerance (`|a - e| <= value`).

  Motivation: relative tolerance fails near zero crossings for periodic
  functions. For example, `sin(f32(π))` returns a value very close to 0 on
  the GPU, while `Math.sin(f32(π))` returns `-8.74e-8` in f64 on the CPU.
  With relative tolerance, the allowed error near zero is
  `tolerance * 1e-12` (due to `ZERO_FLOOR`), which is far smaller than the
  actual f32/f64 discrepancy, causing false failures. Absolute tolerance
  avoids this by comparing the raw difference against the tolerance value.

  The public API expresses this choice as a `tolerance` union
  (`number | { kind: "relative" | "absolute"; value: number }`) rather than
  a boolean switch (`absolute: boolean`). A bare number is shorthand for
  relative tolerance — the default and what nearly every call site needs,
  with the shortest possible syntax. A boolean (`absolute: true`) would have
  (a) a backwards default (`true` turning on the non-default mode), and
  (b) opaque semantics buried in a flag; the union's `kind` is self-describing
  and leaves room to add kinds like `ulps` without breaking existing calls.
