# Troubleshooting

> **Scope**: Diagnosing and fixing **failing** tests. For writing robust tests in the first place, see [best-practices.md](./best-practices.md).

## WebGL2 error: "Two transform feedback varyings specify the same output variable"

With three.js `0.184.0`–`0.187.0` on the WebGL2 fallback, a compute kernel that
creates a `storage()` node **without an explicit element count** makes three.js
register the same transform-feedback varying twice:

```
THREE.WebGLProgram: Shader Error 0 - VALIDATE_STATUS false
Program Info Log: Two transform feedback varyings specify the same output variable (nodeVarying0).
```

In this library it surfaces as
`Cannot read properties of undefined (reading 'isStorageInstancedBufferAttribute')`.

- **Affected release**: `vitest-browser-three@0.0.7` declared `three >=0.184.0`
  but requires `three >=0.188.0` on WebGL2, because it dropped the explicit
  count when storage creation became lazy. `v0.0.1`–`v0.0.6` are unaffected.
- **Fixed in**: `vitest-browser-three@0.0.8` passes an explicit element count
  to every `storage()` call, restoring `0.184.0`–`0.187.0` support. three.js
  r188 also fixed the bug upstream.
- **Workaround**: upgrade to `vitest-browser-three@0.0.8`. If you must stay on
  `0.0.7`, use `three@0.188.0` or newer (or `v0.0.6`). If you create
  `storage()` nodes yourself on old three, pass the count explicitly:
  `storage(buffer, "vec4", count)`.

## Checking Backend Availability

The library [soft-skips](./configuration.md#backend-selection) backends that fail to initialize, so a "green" test suite does not guarantee the GPU pipeline actually executed. Use `isBackendAvailable()` to check whether a backend can initialize:

```ts
import { beforeAll } from "vitest";
import { isBackendAvailable } from "vitest-browser-three";

beforeAll(async () => {
  const webgpu = await isBackendAvailable("webgpu");
  const webgl = await isBackendAvailable("webgl");
  if (!webgpu && !webgl) {
    throw new Error("No GPU backend is available in this environment");
  }
});
```

**No separate pre-flight probe is needed**: `gpuTest` / `gpuFuzzTest` have an internal canary that detects shader build failures automatically. If a shader fails to build, the test will throw a clear error.

## WebGPU Not Available

### Symptom

```
[vitest-browser-three] gpuTest "test": skipping "webgpu" backend is not available in this environment.
```

### Causes

1. **Browser doesn't support WebGPU**
2. **WebGPU is disabled in browser flags**
3. **Headless mode doesn't expose WebGPU** (Playwright limitation)

### Solution

Tests will still run against the WebGL fallback. To force WebGPU in non-headless mode:

```ts
// vite.config.ts
browser: {
  provider: playwright({
    launchOptions: {
      args: ["--enable-unsafe-webgpu"],
    },
  }),
},
```

## Shader Compilation Errors

### Symptom

Tests silently pass with all zeros (canary failure):

```
[vitest-browser-three] Error: gpuTest "nan-literal": the compute kernel never ran (canary mismatch — got 0.0, expected 1234.0). This usually means the shader failed to build...
```

### Common Causes

1. **NaN literal in shader**: `float(Number.NaN)` is invalid WGSL
2. **Division by zero that produces a non-finite literal** may trigger validation errors (not always; some compilers optimize it away)
3. **Type mismatches**: Passing wrong type to TSL functions

### Debugging

Check browser console for WebGPU validation errors:

```
THREE.WebGPURenderer: Compute pipeline creation failed
Error while parsing WGSL: expected ')'
```

## Buffer Registration Errors

### Symptom

```
TypeError: Cannot read properties of undefined (reading 'size')
```

### Cause

On three.js r0.185, unused storage nodes can break buffer registration for other attributes.

### Solution

Only create storage buffers that are actually used in the kernel:

```ts
// BAD
const unused = instancedArray(1, "float");

// GOOD
const used = instancedArray(1, "float");
const kernel = Fn(() => {
  used.element(instanceIndex).assign(float(1)); // used in kernel; bare instanceIndex for WebGL2
})().compute(1);
```

## Precision Issues

### Symptom

Tests fail with small tolerance differences:

```
expected 1.000001, got 1.0
```

### Causes

1. **SwiftShader precision**: Software renderer has reduced precision
2. **f32/f64 divergence**: CPU uses f64, GPU uses f32

### Solutions

```ts
// Increase tolerance for transcendental functions
await gpuFuzzTest("sin", {
  tolerance: 1e-3, // Not 1e-6
});

// Use Math.fround for CPU constants
const rounded = Math.fround(0.1); // f32 rounded
closeRel(float(rounded), expected, 1e-5);
```

## WebGL Single-Read Limitation

### Symptom

Canary and data assertions share the same readback array.

### Cause

WebGL storage buffers are effectively single-read.

### Solution

The library handles this automatically — the canary and data comparisons share the same readback.

## GPU Rendering Mode

### Hardware vs Software

```bash
# Software (SwiftShader, default)
npx vitest

# Hardware (requires Vulkan GPU)
GPU_RENDER=hw npx vitest
```

### Limitations of Hardware Mode

- Requires working Vulkan ICD
- Chrome may silently fall back to SwiftShader
- WebGPU not available in headless mode (falls back to WebGL)

## Getting Help

If you encounter issues not covered here:

1. Check [docs/DECISIONS.md](https://github.com/linbingquan/vitest-browser-three/blob/main/docs/DECISIONS.md) for known limitations
2. Search [existing issues](https://github.com/linbingquan/vitest-browser-three/issues)
3. Open a new issue with reproduction steps
