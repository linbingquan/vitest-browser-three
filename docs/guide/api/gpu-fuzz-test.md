# gpuFuzzTest

Run fuzz tests against three.js TSL expressions with deterministic inputs.

## Signature

```ts
gpuFuzzTest(name: string, spec: FuzzSpec): Promise<void>
```

## Parameters

```ts
interface FuzzSpec {
  instances: number; // Number of test instances (must be positive integer)
  input: (i: number) => number; // CPU input value generator (receives instance index)
  test: (x: Node<"float">) => Node; // TSL expression under test
  expected: (x: number, instance: number) => number | number[]; // CPU reference value
  // Tolerance: a bare number is relative (the default); use { kind: "absolute", value }
  // for periodic functions near zero crossings.
  tolerance?: number | { kind: "relative" | "absolute"; value: number };
  backends?: readonly BackendName[]; // Backends to run against. Defaults to DEFAULT_BACKENDS (['webgpu', 'webgl']). Unavailable backends are soft-skipped.
}
```

## Output Type and Precision

The GPU output must be a scalar or `vec2` / `vec3` / `vec4` node. Its type is
resolved from the real NodeBuilder during shader build, so computed expressions
(e.g. `vec2(x, x.mul(2)).add(...)`) are classified correctly rather than by
inspecting a detached probe node.

- `expected` must return exactly as many components as the GPU output width.
  A single number (or one-element array) broadcasts across all four components
  only when the GPU output is scalar.
- Integer outputs (`int`, `uint`, `ivecN`, `uvecN`) are written to storage and
  read back as exact 32-bit integers. Expected values are kept in f64 on the
  CPU, so values above 2^24 are compared exactly — use `tolerance: 0` (or a
  tolerance that makes sense) for integer expressions.

```ts
await gpuFuzzTest("exact uint add", {
  instances: 2,
  input: (i) => i,
  test: (x) => uint(x).add(uint(16777216)),
  expected: (_, i) => 16777216 + i,
  tolerance: 0,
});
```

## Examples

### Basic Fuzz Test

```ts
import { it } from "vitest";
import { gpuFuzzTest } from "vitest-browser-three";
import { sin } from "three/tsl";

it("sin", async () => {
  await gpuFuzzTest("sin", {
    instances: 128,
    input: (i) => (i / 128) * Math.PI * 2,
    test: (x) => sin(x),
    expected: (x) => Math.sin(x),
    tolerance: { kind: "absolute", value: 1e-3 }, // Use absolute tolerance for periodic functions
  });
});
```

### Sampling Near Discontinuities

When fuzzing functions with discontinuities (e.g., `fract`, `step`), use half-step sampling to avoid landing exactly on a discontinuity, where f32/f64 precision differences can cause spurious failures:

```ts
input: (i) => ((i + 0.5) / 128) * Math.PI * 2; // half-step
```

For continuous functions like `sin` and `cos`, both `(i / n)` and `((i + 0.5) / n)` work; half-step is a defensive habit recommended by the project's design decisions.

When to use absolute tolerance:

For periodic functions like `sin` and `cos`, f32 (GPU) and f64 (CPU) precision differences can cause relative tolerance to fail near zero crossings. For example, `sin(f32(π))` typically returns a value very close to 0 on GPU but `Math.sin(f32(π))` returns `-8.74e-8` due to double precision computation. Using absolute tolerance avoids this issue.

`tolerance` accepts a bare number (relative, the default) or the object form shown above. A bare number is all you need for the vast majority of cases; reach for `{ kind: "absolute" }` only when comparing values that can legitimately cross zero. The value must be a finite non-negative number and `kind` must be `"relative"` or `"absolute"`; anything else throws a `TypeError` before any GPU work starts.

### Identity Function

```ts
import { it } from "vitest";
import { gpuFuzzTest } from "vitest-browser-three";

it("identity", async () => {
  await gpuFuzzTest("identity", {
    instances: 64,
    input: (i) => i,
    test: (x) => x,
    expected: (x) => x,
  });
});
```

### Vector Output

```ts
import { it } from "vitest";
import { gpuFuzzTest } from "vitest-browser-three";
import { vec2 } from "three/tsl";

it("normalize", async () => {
  await gpuFuzzTest("normalize", {
    instances: 32,
    input: (i) => 0.1 + (i / 32) * 9.9,
    test: (x) => vec2(x, x.mul(2)).normalize(),
    expected: (x) => [x / Math.hypot(x, 2 * x), (2 * x) / Math.hypot(x, 2 * x)],
  });
});
```

### Pythagorean Identity

```ts
import { it } from "vitest";
import { gpuFuzzTest } from "vitest-browser-three";
import { sin, cos } from "three/tsl";

it("sin-cos-identity", async () => {
  await gpuFuzzTest("sin-cos-identity", {
    instances: 64,
    input: (i) => (i / 64) * Math.PI,
    test: (x) =>
      sin(x)
        .mul(sin(x))
        .add(cos(x).mul(cos(x))),
    expected: () => 1,
    tolerance: 1e-3,
  });
});
```

### Absolute Tolerance for Cos

```ts
import { it } from "vitest";
import { gpuFuzzTest } from "vitest-browser-three";
import { cos } from "three/tsl";

it("cos", async () => {
  await gpuFuzzTest("cos", {
    instances: 64,
    input: (i) => (i / 64) * Math.PI * 2,
    test: (x) => cos(x),
    expected: (x) => Math.cos(x),
    tolerance: { kind: "absolute", value: 1e-3 },
  });
});
```

## Error Handling

### Invalid Instance Count

```ts
import { it } from "vitest";
import { gpuFuzzTest } from "vitest-browser-three";

it("bad instance count", async () => {
  // Throws: instances must be a positive integer
  await gpuFuzzTest("bad", {
    instances: 0,
    input: (i) => i,
    test: (x) => x,
    expected: (x) => x,
  });
});
```

### Component Count Mismatch

```ts
import { it } from "vitest";
import { gpuFuzzTest } from "vitest-browser-three";

it("mismatch", async () => {
  // Throws: [vitest-browser-three] gpuFuzzTest expected must return 1-4 components, got 5
  // (a valid array whose length differs from the GPU output width is also rejected)
  await gpuFuzzTest("mismatch", {
    instances: 2,
    input: (i) => i,
    test: (x) => x,
    expected: () => [1, 2, 3, 4, 5], // 5 components not matching
  });
});
```

### Failing Instance Report

```ts
import { it } from "vitest";
import { gpuFuzzTest } from "vitest-browser-three";

it("failing", async () => {
  // Throws: reports the failing instance index and input
  await gpuFuzzTest("failing", {
    instances: 8,
    input: (i) => i,
    test: (x) => x.mul(10),
    expected: (x, i) => (i === 5 ? 999 : x * 10), // instance 5 is wrong
  });
});
// Error: gpuFuzzTest "failing" failed (1/8 instances):
//   - instance 5 (input 5.0), component 0: 50.0 !== 999.0 (tolerance relative 0.000001)
```
