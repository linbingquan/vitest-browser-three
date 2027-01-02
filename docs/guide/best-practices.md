# Best Practices

> **Scope**: How to write robust tests **before** they fail. For diagnosing and fixing failures, see [troubleshooting.md](./troubleshooting.md).

## Tolerance Selection

### Floating-Point Comparisons

Use `closeRel` for most floating-point comparisons.
Consider `closeAbs` for periodic functions near zero crossings.

### SwiftShader Considerations

SwiftShader (software renderer used in CI/containers) has reduced precision for transcendental functions:

```ts
import { it } from "vitest";
import { gpuFuzzTest } from "vitest-browser-three";
import { sin } from "three/tsl";

it("sin", async () => {
  // SwiftShader fast-math sin has ~1e-5 relative error
  await gpuFuzzTest("sin", {
    instances: 128,
    input: (i) => (i / 128) * Math.PI * 2,
    test: (x) => sin(x),
    expected: (x) => Math.sin(x),
    tolerance: 1e-3, // Use 1e-3 for trig functions (accounts for platform differences)
  });
});
```

**Why use 1e-3 instead of 1e-5?**

Tolerance must account for:

1. **Single operation error**: SwiftShader fast-math sin ≈ 1e-5 relative error
2. **Accumulated errors**: Multiple operations compound the error
3. **Platform variance**: Hardware GPUs may differ slightly from CPU reference

Start with 1e-3 for trig functions, or 1e-4 for simple arithmetic. If tests are flaky, relax the tolerance; if they pass consistently, you can try tightening it.

### Sampling Near Discontinuities

For functions with discontinuities (`fract`, `step`), use half-step sampling so inputs never land exactly on the boundary where f32 and f64 evaluations may disagree:

```ts
input: (i) => (i + 0.5) / instances; // instead of (i / n), instances = total test instances
```

This is especially important when the CPU reference computes in f64 while the GPU uses f32. See `docs/DECISIONS.md` for details.

### Integer Comparisons

Use `eq` for integers and exact values:

```ts
eq(float(2).add(3), float(5)); // Exact match
```

## Backend Selection

### WebGPU vs WebGL

| Feature         | WebGPU           | WebGL                                      |
| --------------- | ---------------- | ------------------------------------------ |
| Precision       | Full             | Limited                                    |
| Performance     | Hardware         | Hardware (may fall back to software in CI) |
| Storage buffers | Multi-read       | Single-read                                |
| Subgroups       | Via feature flag | Not supported                              |

### Default Behavior

Tests run against both backends by default. Use `backends` option to target specific backends:

```ts
import { it } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { float } from "three/tsl";

it("webgpu only", async () => {
  // WebGPU only (required for some features)
  await gpuTest("webgpu only", ({ eq }) => eq(float(2).add(3), float(5)), {
    backends: ["webgpu"],
  });
});
```

## Verify Your Environment

`gpuTest` / `gpuFuzzTest` soft-skip unavailable backends, so a green suite does
not guarantee the GPU pipeline ran. Add a fail-fast `beforeAll` check with
`isBackendAvailable()` when you want missing backends to fail loudly; see
[Checking Backend Availability](./troubleshooting.md#checking-backend-availability)
for the snippet. A shader build failure is already detected by the internal
canary (no separate pre-flight probe is needed) and reported with diagnostics.

## Memory Management

### Storage Buffer Constraints

Only create storage buffers that are actually used in the kernel — on three.js
r0.185 unused storage nodes can break buffer registration. See
[Buffer Registration Errors](./troubleshooting.md#buffer-registration-errors)
for the failing/succeeding example and use bare `instanceIndex` for WebGL2
writes.

## Matrix Assertions

TSL's `mat4(Matrix4)` is transposed relative to `Matrix4.elements`, so prefer
asserting through a transformation (`rot.mul(vec4(...))`) with `closeAbs` near
zero, or pass transposed elements. `gpuTest` appends a `hint:` line when a
matrix comparison fails only because of this transposition; see
[Supported Types](./api/gpu-test.md#supported-types) for details.

`maxAssertions` counts **assertions**, not matrix rows: internally each
assertion gets a 4-row stride, and one extra slot is reserved for the canary.
With the default 64 you can issue up to 63 assertions of any supported type,
including matrices. See [`gpuTest` parameters](./api/gpu-test.md#parameters).

## Test Organization

### Parallel Test Files

Vitest runs test files in separate workers, but a single worker may run
several files sequentially — and those files share module state. To
avoid cross-file coupling, pass `backends` per call (or define a
file-local wrapper, which is not shared with other files):

```ts
import { it } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { float } from "three/tsl";

it("parallel test", async () => {
  await gpuTest("parallel test", ({ eq }) => eq(float(2).add(3), float(5)), {
    backends: ["webgpu"],
  });
});
```

A file-local wrapper keeps the call sites clean without any shared state:

```ts
const webgpuTest = (name, fn, opts = {}) =>
  gpuTest(name, fn, { ...opts, backends: opts.backends ?? ["webgpu"] });
```

### Cleanup

The default entry auto-disposes the shared renderer via `afterAll`; the `pure`
entry requires a manual `afterAll(disposeRenderer)` hook. See
[Renderer Cleanup](./configuration.md#renderer-cleanup).
