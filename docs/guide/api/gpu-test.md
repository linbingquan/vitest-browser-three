# gpuTest

Run assertions against three.js TSL expressions using a batched GPU compute dispatch.

## Signature

```ts
gpuTest(name: string, fn: (ctx: GPUAssert) => void, options?: GPURunOptions): Promise<void>
```

## Parameters

| Parameter               | Type            | Description                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                  | `string`        | Test name                                                                                                                                                                                                                                                                                                                                                                                                   |
| `fn`                    | `(ctx) => void` | Callback receiving assertion context                                                                                                                                                                                                                                                                                                                                                                        |
| `options.backends`      | `BackendName[]` | Backend(s) to test against                                                                                                                                                                                                                                                                                                                                                                                  |
| `options.maxAssertions` | `number`        | Upper bound on assertion calls per test (default: 64). The library reserves one row (a vec4) for the canary value, so the maximum number of actual assertions is `maxAssertions - 1`. Internally each assertion is allocated a 4-row stride (one row per matrix column, padding unused rows), so `maxAssertions` counts assertions, not rows. Set `maxAssertions = N + 1` if you need exactly N assertions. |

## Assertion Context

- `actual`: must be a TSL node — the value computed on the GPU.
- `expected`: can be a TSL node or a CPU-side constant (`number`, `number[]`,
  `TypedArray`), converted internally to a TSL constant.

```ts
interface GPUAssert {
  eq: (actual: Node, expected: ExpectedValue, message?: string) => void;
  closeAbs: (actual: Node, expected: ExpectedValue, tolerance?: number, message?: string) => void;
  closeRel: (actual: Node, expected: ExpectedValue, tolerance?: number, message?: string) => void;
  greaterThan: (actual: Node, expected: ExpectedValue, message?: string) => void;
  greaterThanOrEqual: (actual: Node, expected: ExpectedValue, message?: string) => void;
  lessThan: (actual: Node, expected: ExpectedValue, message?: string) => void;
  lessThanOrEqual: (actual: Node, expected: ExpectedValue, message?: string) => void;
}
```

## Assertions

| Method                     | Comparison                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `eq(a, b)`                 | Exact component equality (`NaN !== NaN`)                                            |
| `closeAbs(a, b, tol)`      | `\|a - b\| <= tol` (tol defaults to `DEFAULT_TOLERANCE`)                            |
| `closeRel(a, b, tol)`      | `\|a - b\| <= tol * max(\|a\|, \|b\|, 1e-12)` (tol defaults to `DEFAULT_TOLERANCE`) |
| `greaterThan(a, b)`        | Component-wise `a > b`                                                              |
| `greaterThanOrEqual(a, b)` | Component-wise `a >= b`                                                             |
| `lessThan(a, b)`           | Component-wise `a < b`                                                              |
| `lessThanOrEqual(a, b)`    | Component-wise `a <= b`                                                             |

## Default Tolerance

`closeAbs` and `closeRel` default to `DEFAULT_TOLERANCE` when the `tolerance` argument is omitted.
The value is `1e-6` and the constant is exported from both the main entry and the pure entry.

```ts
import { DEFAULT_TOLERANCE } from "vitest-browser-three";
// or: import { DEFAULT_TOLERANCE } from "vitest-browser-three/pure";

console.log(DEFAULT_TOLERANCE); // 1e-6
```

## Supported Types

| Type                   | Recommended Assertions | Notes                                                                                                       |
| ---------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| `float`                | All                    | Standard case                                                                                               |
| `int`, `uint`          | `eq`, relational       | Exact comparison; exact 32-bit storage/readback                                                             |
| `ivec2..4`, `uvec2..4` | `eq`, relational       | Exact 32-bit integer storage/readback (never round-tripped via f32)                                         |
| `vec2`, `vec3`, `vec4` | All                    | Component-wise comparison                                                                                   |
| `mat3`, `mat4`         | All                    | Each matrix column writes one row (3 for `mat3`, 4 for `mat4`); `maxAssertions` counts assertions, not rows |
| `color()`              | `closeRel`, `closeAbs` | Normalized to `vec3`                                                                                        |

**`int` / `uint` and `ivecN` / `uvecN`**: integer equality is exact — prefer
`eq`. Integer scalars and vectors are stored and read back as exact 32-bit
integers, so values above 2^24 (e.g. `16777217`) are not collapsed by f32
rounding. Compare against TSL integer nodes (`int(...)`, `uint(...)`,
`ivec2(...)`, ...); CPU numeric arrays are converted to float vectors and will
report a type mismatch. Tolerance-based assertions (`closeAbs` / `closeRel`)
still compile but rarely make sense for integers.

**`color()`**: `color(hex)` nodes are normalized to `vec3` before type
comparison. `eq(colorNode, vec3Node)` is valid, but `eq` against CPU
constants like `[1, 0, 0]` may not match due to color-space conversion.

**`mat3` / `mat4` CPU array constants**: a 9- or 16-element CPU array is
consumed in TSL constructor order (`mat4(a0, a1, ...)`), which is the transpose
of three.js's `Matrix4.elements`. Consequently `eq(mat4(m), Array.from(m.elements))`
fails for non-symmetric matrices; pass the transposed elements instead, or
compare two `mat4(...)` nodes / assert via a transform such as `rot.mul(vec4(...))`.
When a matrix comparison fails only because of this transposition, `gpuTest`
appends a `hint:` line to the error message.

## Examples

### Basic Usage

```ts
import { it } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { float, sin } from "three/tsl";

it("scalar math", async () => {
  await gpuTest("scalar math", ({ eq, closeRel }) => {
    eq(float(2).add(3), float(5));
    closeRel(sin(float(Math.PI / 2)), 1, 1e-3);
  });
});
```

### Vector Operations

```ts
import { it } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { float, vec2, vec3 } from "three/tsl";

it("vector math", async () => {
  await gpuTest("vector math", ({ closeRel }) => {
    closeRel(vec3(1, 2, 3).mul(2), vec3(2, 4, 6));
    closeRel(vec2(3, 4).length(), float(5), 1e-5); // vec2.length()
  });
});
```

### Matrix Assertions

```ts
import { it } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { Matrix4 } from "three/webgpu";
import { mat4, vec4 } from "three/tsl";

it("mat4 rotation", async () => {
  await gpuTest(
    "mat4 rotation",
    ({ closeAbs }) => {
      const rot = mat4(new Matrix4().makeRotationZ(Math.PI / 2));
      // Use closeAbs near zero: closeRel's effective bound is
      // tolerance * max(|a|, |e|, 1e-12) = 1e-18 here, smaller than
      // the f32 cos(π/2) residual (~6.1e-17).
      closeAbs(rot.mul(vec4(1, 0, 0, 1)), vec4(0, 1, 0, 1), 1e-6);
    },
    { maxAssertions: 2 }, // 1 assertion + 1 canary slot
  );
});
```

### Relational Assertions

```ts
import { it } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { float } from "three/tsl";

it("relational", async () => {
  await gpuTest("relational", ({ greaterThan, lessThan }) => {
    greaterThan(float(5), float(3));
    lessThan(float(3), float(5));
  });
});
```

### CPU Constants

CPU-side constants are accepted directly:

```ts
import { it } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { float, vec3 } from "three/tsl";

it("cpu constants", async () => {
  await gpuTest("cpu constants", ({ closeRel }) => {
    closeRel(float(0.1).add(0.2), 0.3, 1e-6); // number
    closeRel(vec3(1, 2, 3).mul(2), [2, 4, 6], 1e-6); // array
  });
});
```

### Custom Messages

```ts
import { it } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { float } from "three/tsl";

it("with message", async () => {
  await gpuTest("with message", ({ closeRel }) => {
    closeRel(float(1), float(2), 1e-6, "custom context");
  });
});
// Error: custom context, component 0: expected 2.0, got 1.0 (tolerance 1e-6)
```

## Error Handling

### Type Mismatch

```ts
import { it, expect } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { float, vec3 } from "three/tsl";

it("type error is rejected", async () => {
  await expect(
    gpuTest("type error", ({ eq }) => {
      eq(float(1), vec3(1, 2, 3));
    }),
  ).rejects.toThrow(/type mismatch/);
});
```

### No Assertions

```ts
import { it, expect } from "vitest";
import { gpuTest } from "vitest-browser-three";

it("empty test is rejected", async () => {
  await expect(gpuTest("empty", () => {})).rejects.toThrow(/no assertions/);
});
```

### Tolerance Failure

```ts
import { it, expect } from "vitest";
import { gpuTest } from "vitest-browser-three";
import { float } from "three/tsl";

it("tolerance mismatch is rejected", async () => {
  await expect(
    gpuTest("mismatch", ({ closeRel }) => {
      closeRel(float(1.001), float(1), 1e-6);
    }),
  ).rejects.toThrow(/tolerance/);
});
```

## See Also

- [gpuFuzzTest](./gpu-fuzz-test.md) — Fuzz testing with deterministic inputs
- [rawComputeTest](./raw-compute.md) — Low-level GPU compute control
