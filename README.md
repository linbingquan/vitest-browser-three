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
> **Note:** Tested with `vitest ^4.0.0 || ^5.0.0`, `playwright >= 1.62.0`, and `three >=0.184.0`. Install `@vitest/browser-playwright` at the same version as `vitest` (Vitest 4 requires `@vitest/browser-playwright@4`, Vitest 5 requires `@vitest/browser-playwright@5`); `@vitest/browser` is pulled in automatically.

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

## Pure API

For advanced users and library authors, the `vitest-browser-three/pure` entry
exports the same core GPU test primitives **without any implicit side effects**.
Unlike the main entry, it does not register a global `afterAll` hook to dispose
renderers — you are in full control of backend selection, resource lifecycle,
and test setup.

```ts
import { it, afterEach } from "vitest";
import { gpuTest, disposeRenderer } from "vitest-browser-three/pure";
import { float } from "three/tsl";

afterEach(async () => {
  await disposeRenderer();
});

it("manual setup", async () => {
  await gpuTest("core assertion", ({ eq }) => {
    eq(float(2).add(3), float(5));
  });
});
```

See [docs/guide/pure.md](./docs/guide/pure.md) for full documentation, including
`rawComputeTest` and low-level buffer readback.

## Checking GPU availability

Use `isBackendAvailable` to check whether a backend can initialize
(see [troubleshooting.md](./docs/guide/troubleshooting.md#checking-backend-availability)):

```ts
import { beforeAll } from "vitest";
import { isBackendAvailable } from "vitest-browser-three";

beforeAll(async () => {
  if (!(await isBackendAvailable("webgpu")) && !(await isBackendAvailable("webgl"))) {
    throw new Error("No GPU backend is available in this environment");
  }
});
```

If a shader fails to build, `gpuTest` / `gpuFuzzTest` will detect it
automatically (via an internal canary) and throw a clear error — you
do not need to probe manually.

## Compatibility

This library supports `three >=0.184.0` (tested against `0.184.0`, `0.185.1`,
`0.186.1`, `0.187.0`, `0.188.0`) and `vitest ^4.0.0 || ^5.0.0` (CI runs the
browser suite on both Vitest 4 and 5).

three.js `0.184.0`–`0.187.0` are supported: the library passes an explicit
element count to every `storage()` node, which avoids an upstream WebGL2 bug in
those releases (`Two transform feedback varyings specify the same output
variable`). The upstream fix landed in r188. `v0.0.8` restores the workaround;
released `v0.0.7` predates it and requires `three >=0.188.0` on WebGL2 despite
its declared peer range. `v0.0.7` is deprecated on npm (2027-01-02); upgrade to
`v0.0.8` or later. See the [compatibility matrix](./docs/guide/compatibility.md)
for per-release details.

The full browser test suite runs in CI against each supported three.js release
(`0.184.0`, `0.185.1`, `0.186.1`, `0.187.0`, `0.188.0`) via the
`three.js version matrix` jobs in `.github/workflows/ci.yml`; a weekly scheduled
run also checks the latest published three.js version. The same workflow tests
the lowest supported stack (Vitest 4.0.0, Playwright 1.62.0, three 0.184.0) and
the latest Vitest 4 and 5 releases. You can run a three.js matrix locally with:

```bash
npm run test:three
# or a subset / the latest release
npm run test:three -- --versions 0.184.0,0.188.0
npm run test:three -- --latest
```

To reproduce a Vitest/Playwright/three combination locally (run `npm ci`
afterwards to restore devDependencies):

```bash
npm run test:compat -- --vitest 4.0.0 --playwright 1.62.0 --vite 7 --three 0.184.0
npm run test:compat -- --vitest 5 --playwright latest
```

It declares `three >=0.184.0` and `vitest ^4.0.0 || ^5.0.0` as peer dependencies to allow flexibility. If you upgrade to a newer version and encounter issues:

1. Check the runtime error messages for clues
2. Consider pinning the dependency temporarily
3. Open an issue with your three/vitest version if you believe it's a bug

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) for development setup, testing conventions, and release process.

Design decisions are documented in [docs/DECISIONS.md](./docs/DECISIONS.md).

## License

MIT
