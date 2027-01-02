# vitest-browser-three

GPU-native assertions for [three.js](https://threejs.org) TSL expressions, running in
[Vitest Browser Mode](https://vitest.dev/guide/browser/).

Instead of mocking the GPU away, every assertion is compiled to a compute
shader, executed on a real GPU (WebGPU, with a WebGL2 fallback path), and the
results are read back and compared on the CPU — so failures report actual vs.
expected values instead of a bare test id.

## Documentation

> **For detailed documentation, examples, and API reference, see [docs/guide](./docs/guide/README.md).**

## Install

```bash
# 1. Install the library and its peer dependencies
npm install -D vitest-browser-three three vitest

# 2. Install Vitest Browser Mode packages (Playwright example)
npm install -D @vitest/browser @vitest/browser-playwright playwright

# 3. TypeScript users only, if you see a missing "three" declaration error
npm install -D @types/three
```

> If you already have Vitest Browser Mode configured, skip step 2.
>
> **Note:** Tested with `vitest ^4.1.0 || ^5.0.0`, `playwright >= 1.62.0`, and
> `three >=0.184.0`. Install `@vitest/browser-playwright` at the same version
> as `vitest` (Vitest 4 requires `@vitest/browser-playwright@4`, Vitest 5
> requires `@vitest/browser-playwright@5`); `@vitest/browser` is pulled in
> automatically.

## Quick Start

```ts
import { it } from "vitest";
import { gpuTest, gpuFuzzTest } from "vitest-browser-three";
import { float, sin } from "three/tsl";

it("declarative assertions", async () => {
  await gpuTest("scalar math", ({ eq, closeRel }) => {
    eq(float(2).add(3), float(5));
    closeRel(sin(float(Math.PI / 2)), 1, 1e-3);
  });
});

it("fuzz testing", async () => {
  await gpuFuzzTest("sin", {
    instances: 128,
    input: (i) => (i / 128) * Math.PI * 2,
    test: (x) => sin(x),
    expected: (x) => Math.sin(x),
    tolerance: { kind: "absolute", value: 1e-3 },
  });
});
```

## Features

- **Batch assertions**: A single compute dispatch per backend per test call
- **Multi-backend**: WebGPU with WebGL2 fallback, soft-skipped when unavailable
- **Fuzz testing**: Deterministic inputs with CPU reference comparison, supporting both relative and absolute tolerance
- **Type-safe**: Full TypeScript support
- **Raw compute access**: Full dispatch control, atomic memory, and integer buffer readback

## Compatibility

Supports `three >=0.184.0` and `vitest ^4.1.0 || ^5.0.0` with Playwright
`>= 1.62.0`. See the [compatibility matrix](./docs/guide/compatibility.md) for
per-release details and verified versions.

## More

- [Getting Started](./docs/guide/getting-started.md) — browser mode setup and first test
- [Configuration](./docs/guide/configuration.md) — backend selection, soft skips, renderer cleanup
- [Pure API](./docs/guide/pure.md) — side-effect-free entry (`vitest-browser-three/pure`) with manual cleanup
- [`gpuTest`](./docs/guide/api/gpu-test.md) / [`gpuFuzzTest`](./docs/guide/api/gpu-fuzz-test.md) / [`rawComputeTest`](./docs/guide/api/raw-compute.md) — API reference
- [Troubleshooting](./docs/guide/troubleshooting.md) — GPU availability and common errors
- [Contributing](./CONTRIBUTING.md) — development setup, CI matrices, release process
- [Design decisions](./docs/DECISIONS.md)

## License

MIT
