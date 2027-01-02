# Pure API Guide

The `vitest-browser-three/pure` entry point provides the core GPU test primitives
**without any implicit side effects**. It is intended for:

- Library authors who want to embed GPU assertions in their own test utilities
- Advanced users who need fine-grained control over backend selection and resource lifecycle
- Projects that want to keep their test setup minimal and avoid automatic global registrations

## What's different from the main entry?

| Feature                                                       | `vitest-browser-three` (main)                            | `vitest-browser-three/pure`                   |
| ------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------- |
| Renderer lifecycle management                                 | ✅ (registers `afterAll` hook to call `disposeRenderer`) | ❌ (you must call `disposeRenderer` yourself) |
| Core test APIs (`gpuTest`, `gpuFuzzTest`, …)                  | ✅                                                       | ✅                                            |
| Low-level compute access (`rawComputeTest`, integer readback) | ✅                                                       | ✅                                            |

The `pure` entry gives you the same building blocks, but without the
automatic `afterAll` cleanup — you control when renderers are disposed.

## Import

```ts
import {
  gpuTest,
  gpuFuzzTest,
  rawComputeTest,
  disposeRenderer,
  isBackendAvailable,
  readUintBuffer,
  readIntBuffer,
} from "vitest-browser-three/pure";
```

## Manual Cleanup

The only difference from the main entry is that you must dispose renderers
yourself — typically once per test file via `afterAll`:

```ts
// tests/setup.ts
import { afterAll } from "vitest";
import { disposeRenderer } from "vitest-browser-three/pure";

afterAll(async () => {
  // Dispose renderer(s) to free GPU memory
  await disposeRenderer();
});
```

Backend selection is per-call and works exactly as in the main entry (including
file-local wrapper defaults); see
[Backend Selection](./configuration.md#backend-selection).

## API Reference

All assertion APIs behave identically to the main entry:

- [`gpuTest`](./api/gpu-test.md) — batched TSL assertions
- [`gpuFuzzTest`](./api/gpu-fuzz-test.md) — fuzz testing with CPU references
- [`rawComputeTest`](./api/raw-compute.md) — low-level compute control, including
  `requiredFeature` soft-skips
- [Buffer Readback](./api/readback.md) — `readUintBuffer` / `readIntBuffer`
- [Troubleshooting](./troubleshooting.md#checking-backend-availability) —
  checking backend availability with `isBackendAvailable`

## TypeScript Support

All public APIs are fully typed. Common types you may want to import:

```ts
import type {
  GPUAssert,
  GPURunOptions,
  ExpectedValue,
  FuzzSpec,
  Tolerance,
  RawComputeTestOptions,
  RawComputeTestContext,
  BackendName,
} from "vitest-browser-three/pure";
```

## Best Practices

- **Use `isBackendAvailable`** to conditionally skip tests instead of relying
  on unavailable backends to soft-skip at runtime.
- **Prefer `gpuTest` for most assertions** — it batches work efficiently.
  Reserve `rawComputeTest` for cases that require direct control.
- **Be mindful of renderer reuse.** The renderer is cached per backend; if you
  need a fresh one, call `disposeRenderer(backend)` first (and re-register your
  `afterAll` cleanup if you dispose manually).
