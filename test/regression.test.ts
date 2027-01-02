import { describe, it, expect } from "vitest";
import {
  float,
  int,
  uint,
  ivec2,
  ivec4,
  uvec2,
  vec2,
  vec3,
  vec4,
  mat4,
  Fn,
  instancedArray,
  instanceIndex,
  atomicAdd,
} from "three/tsl";
import { Matrix4, StorageInstancedBufferAttribute } from "three/webgpu";
import {
  gpuTest,
  gpuFuzzTest,
  rawComputeTest,
  disposeRenderer,
  isBackendAvailable,
  readIntBuffer,
  readUintBuffer,
} from "../src/index.ts";
import { captureShaderErrors } from "../src/shader-errors.ts";

const webgpuAvailable = await isBackendAvailable("webgpu");

describe("black-box regression findings", () => {
  it("async gpuTest callback must not silently drop assertions", async () => {
    await expect(
      gpuTest("async-loss", async ({ eq }) => {
        eq(float(1), float(1));
        await Promise.resolve();
        eq(float(1), float(2));
      }),
    ).rejects.toThrow(/async callback|does not support/i);
  });

  it("uint assertions preserve 32-bit integer precision", async () => {
    await expect(
      gpuTest("uint-precision", ({ eq }) => {
        eq(uint(16777216), uint(16777217));
      }),
    ).rejects.toThrow(/16777217/);
  });

  it("int assertions preserve 32-bit integer precision", async () => {
    await expect(
      gpuTest("int-precision", ({ eq }) => {
        eq(int(-16777217), int(-16777216));
      }),
    ).rejects.toThrow(/-16777217/);
  });

  it("uint relational assertions preserve 32-bit integer precision", async () => {
    await gpuTest("uint-gt", ({ greaterThan }) => {
      greaterThan(uint(16777217), uint(16777216));
    });
  });

  it("gpuFuzzTest preserves 32-bit integer precision", async () => {
    await expect(
      gpuFuzzTest("fuzz-uint-precision", {
        instances: 2,
        input: (i) => 16777216 + i,
        test: (x) => uint(x),
        expected: (_, i) => 16777216 + (i === 1 ? 1 : 0),
        tolerance: 0,
      }),
    ).rejects.toThrow(/instance 1/);
  });

  it("gpuFuzzTest rejects a scalar expected for vec4 output", async () => {
    await expect(
      gpuFuzzTest("broadcast-mask", {
        instances: 4,
        input: (i) => i,
        test: (x) => vec4(x, x, x, x),
        expected: (x) => x,
      }),
    ).rejects.toThrow(/components|expected/);
  });

  it("gpuFuzzTest rejects a scalar expected for vec2 output", async () => {
    await expect(
      gpuFuzzTest("broadcast-bogus", {
        instances: 2,
        input: (i) => i,
        test: (x) => vec2(x, x),
        expected: (x) => x,
      }),
    ).rejects.toThrow(/components|expected/);
  });

  it("gpuFuzzTest rejects an over-long expected array", async () => {
    await expect(
      gpuFuzzTest("pad-coincidence", {
        instances: 2,
        input: (i) => i,
        test: (x) => vec3(x, x, x),
        expected: (x) => [x, x, x, x],
      }),
    ).rejects.toThrow(/components|expected/);
  });

  it("rawComputeTest must reject unknown backend names", async () => {
    await expect(
      rawComputeTest("typo-backend", { backend: "webgpuo" as any }, async () => {
        throw new Error("must not be silently skipped");
      }),
    ).rejects.toThrow(/backend/i);
  });

  it("mat4(Matrix4) vs CPU array failure must explain the transpose", async () => {
    await expect(
      gpuTest("mat4-cpu-array", ({ eq }) => {
        const m = new Matrix4().makeTranslation(3, 4, 5);
        eq(mat4(m), Array.from(m.elements));
      }),
    ).rejects.toThrow(/transpos/i);
  });

  it("closeRel near-zero failure must report the effective tolerance bound", async () => {
    await expect(
      gpuTest("official-mat4-example", ({ closeRel }) => {
        const rot = mat4(new Matrix4().makeRotationZ(Math.PI / 2));
        closeRel(rot.mul(vec4(1, 0, 0, 1)), vec4(0, 1, 0, 1), 1e-6);
      }),
    ).rejects.toThrow(/effective bound|absolute bound/i);
  });

  it("gpuTest must reject negative and NaN tolerance", async () => {
    await expect(
      gpuTest("neg-tol", ({ closeAbs }) => closeAbs(float(1), float(1), -1)),
    ).rejects.toThrow(/finite non-negative/);
    await expect(
      gpuTest("nan-tol", ({ closeRel }) => closeRel(float(1), float(1), Number.NaN)),
    ).rejects.toThrow(/finite non-negative/);
  });

  it("gpuFuzzTest must reject null tolerance", async () => {
    await expect(
      gpuFuzzTest("null-tol", {
        instances: 2,
        input: (i) => i,
        test: (x) => x,
        expected: (x) => x,
        tolerance: null as any,
      }),
    ).rejects.toThrow(/tolerance/);
  });

  it("gpuTest must validate expected values clearly", async () => {
    await expect(
      gpuTest("null-expected", ({ eq }) => eq(vec3(1, 2, 3), null as any)),
    ).rejects.toThrow(/expected value must be/);
    await expect(
      gpuTest("string-expected", ({ eq }) => eq(vec3(1, 2, 3), "abc" as any)),
    ).rejects.toThrow(/expected value must be/);
  });

  it("disposeRenderer must reject unknown backend names", async () => {
    await expect(disposeRenderer("bogus" as any)).rejects.toThrow(/backend/i);
  });

  it("readback must diagnose unregistered storage buffers", async () => {
    await rawComputeTest("undispatched-buffer", { backend: "webgpu" }, async ({ renderer }) => {
      const attr = new StorageInstancedBufferAttribute(new Uint32Array([1, 2]), 1);
      await expect(readUintBuffer(renderer, attr)).rejects.toThrow(/dispatch|registered/i);
    });
  });

  it("rawComputeTest allows omitting options", async () => {
    let ran = false;
    await rawComputeTest("default-options", () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });
});

function withHole<T>(values: T[]): T[] {
  const sparse = values.slice();
  delete sparse[1];
  return sparse;
}

describe("follow-up regressions from the fix audit", () => {
  it("gpuTest preserves 32-bit precision for ivec2", async () => {
    await expect(
      gpuTest("ivec2-precision", ({ eq }) => {
        eq(ivec2(16777216, 1), ivec2(16777217, 1));
      }),
    ).rejects.toThrow(/16777217/);
  });

  it("gpuTest preserves 32-bit precision for uvec2", async () => {
    await expect(
      gpuTest("uvec2-precision", ({ eq }) => {
        eq(uvec2(16777216, 1), uvec2(16777217, 1));
      }),
    ).rejects.toThrow(/16777217/);
  });

  it("gpuTest preserves exact 32-bit values for ivec4", async () => {
    await gpuTest("ivec4-exact", ({ eq }) => {
      eq(ivec4(16777217, -16777217, 3, 4), ivec4(16777217, -16777217, 3, 4));
    });
  });

  it("gpuFuzzTest resolves the output type of computed vector nodes", async () => {
    await gpuFuzzTest("computed-vec2-output", {
      instances: 4,
      input: (i) => i,
      test: (x) => vec2(x, x.mul(2)).add(vec2(1, 1)),
      expected: (x) => [x + 1, 2 * x + 1],
    });
  });

  it("gpuFuzzTest keeps exact 32-bit integer precision for computed outputs", async () => {
    await gpuFuzzTest("computed-uint-precision", {
      instances: 2,
      input: (i) => i,
      test: (x) => uint(x).add(uint(16777216)),
      expected: (_, i) => 16777216 + i,
      tolerance: 0,
    });
  });

  it("gpuTest rejects sparse CPU expected arrays", async () => {
    await expect(
      gpuTest("sparse-expected", ({ eq }) => {
        eq(vec4(1, 2, 3, 4), withHole([1, 2, 3, 4]));
      }),
    ).rejects.toThrow(/finite numbers/);
  });

  it("gpuFuzzTest rejects a null expected value", async () => {
    await expect(
      gpuFuzzTest("null-expected", {
        instances: 2,
        input: (i) => i,
        test: (x) => x,
        expected: () => null as unknown as number,
      }),
    ).rejects.toThrow(/number or array of numbers/);
  });

  it("gpuFuzzTest rejects a sparse expected array", async () => {
    await expect(
      gpuFuzzTest("sparse-expected-fuzz", {
        instances: 2,
        input: (i) => i,
        test: (x) => vec3(x, x, x),
        expected: () => withHole([1, 2, 3]),
      }),
    ).rejects.toThrow(/only numbers/);
  });

  it("isBackendAvailable rejects unknown backend names instead of returning false", async () => {
    await expect(isBackendAvailable("bogus" as never)).rejects.toThrow(/backend/i);
  });
});

describe("published-package black-box regression findings", () => {
  it("duplicate requested backends must not dispatch twice", async () => {
    let singleCalls = 0;
    await gpuTest(
      "dedupe-single",
      ({ eq }) => {
        singleCalls++;
        eq(float(1), float(1));
      },
      { backends: ["webgl"] },
    );

    let duplicateCalls = 0;
    await gpuTest(
      "dedupe-dup",
      ({ eq }) => {
        duplicateCalls++;
        eq(float(1), float(1));
      },
      { backends: ["webgl", "webgl"] },
    );

    expect(duplicateCalls).toBe(singleCalls);
  });

  it("gpuTest must validate the callback with a clear error", async () => {
    await expect(
      gpuTest("missing-callback", undefined as any, { backends: ["webgl"] }),
    ).rejects.toThrow(/\[vitest-browser-three\].*missing-callback.*callback must be a function/);
  });

  it("gpuTest must validate that actual is a TSL node", async () => {
    await expect(
      gpuTest("bad-actual", ({ eq }) => eq(1 as any, float(1)), { backends: ["webgl"] }),
    ).rejects.toThrow(/\[vitest-browser-three\].*actual.*TSL node/);
  });

  it("gpuFuzzTest must validate the spec and callbacks", async () => {
    await expect(gpuFuzzTest("missing-spec", undefined as any)).rejects.toThrow(
      /\[vitest-browser-three\].*spec must be an object/,
    );
    await expect(
      gpuFuzzTest("bad-input", {
        instances: 2,
        input: undefined as any,
        test: (x) => x,
        expected: (x) => x,
      }),
    ).rejects.toThrow(/\[vitest-browser-three\].*input.*must be a function/);
  });

  it("canary failures must include the underlying shader diagnostics", async () => {
    await expect(
      gpuTest(
        "nan-literal-diagnostics",
        ({ closeRel }) => {
          closeRel(float(Number.NaN).add(1), float(1));
        },
        { backends: ["webgl"] },
      ),
    ).rejects.toThrow(
      /canary mismatch[\s\S]*(Error while parsing WGSL|Shader Error|undeclared identifier)/i,
    );
  });

  it("mixed int/uint assertions must work on WebGL2", async () => {
    // Complements the scalar precision checks above: this case specifically
    // exercises int and uint storage kinds inside a single WebGL2 kernel.
    await gpuTest(
      "mixed-int-uint",
      ({ eq, greaterThan }) => {
        eq(int(16777217), int(16777217));
        eq(uint(16777217), uint(16777217));
        greaterThan(int(-1), int(-2));
      },
      { backends: ["webgl"] },
    );
  });

  it("mixed int/uint failures must be reported on WebGL2", async () => {
    await expect(
      gpuTest(
        "mixed-int-uint-fail",
        ({ eq }) => {
          eq(int(16777217), int(16777217));
          eq(uint(16777217), uint(16777218));
        },
        { backends: ["webgl"] },
      ),
    ).rejects.toThrow(/16777218/);
  });

  it("mixed float/int/uint assertions must work on WebGL2", async () => {
    await gpuTest(
      "mixed-float-int-uint",
      ({ eq }) => {
        eq(float(1.5), float(1.5));
        eq(int(16777217), int(16777217));
        eq(uint(16777217), uint(16777217));
      },
      { backends: ["webgl"] },
    );
  });

  it("rawComputeTest must report shader compile errors instead of silently passing", async () => {
    await expect(
      rawComputeTest("gl-atomic-compile-error", { backend: "webgl" }, async ({ renderer }) => {
        const counter = instancedArray(1, "uint").toAtomic();
        const kernel = Fn(() => {
          atomicAdd(counter.element(uint(0)), uint(1));
        })().compute(64, [8]);
        await renderer.computeAsync(kernel);
        await readUintBuffer(renderer, counter.value);
      }),
    ).rejects.toThrow(/shader error|compile|atomic/i);
  });

  it("rawComputeTest preserves shader diagnostics when the callback assertion fails", async () => {
    await expect(
      rawComputeTest("gl-atomic-callback-assert", { backend: "webgl" }, async ({ renderer }) => {
        const counter = instancedArray(1, "uint").toAtomic();
        const kernel = Fn(() => {
          atomicAdd(counter.element(uint(0)), uint(1));
        })().compute(64, [8]);
        await renderer.computeAsync(kernel);
        const data = await readUintBuffer(renderer, counter.value);
        expect(data[0]).toBe(64);
      }),
    ).rejects.toThrow(/shader compilation failed[\s\S]*(shader error|atomic)/i);
  });

  it.skipIf(!webgpuAvailable)(
    "rawComputeTest must report WebGPU shader compilation errors",
    async () => {
      await expect(
        rawComputeTest("webgpu-nan-shader-error", { backend: "webgpu" }, async ({ renderer }) => {
          const out = instancedArray(1, "float");
          const kernel = Fn(() => {
            out.element(instanceIndex).assign(float(Number.NaN).add(1));
          })().compute(1);
          await renderer.computeAsync(kernel);
        }),
      ).rejects.toThrow(/shader (compilation|error)|WGSL|pipeline/i);
    },
  );

  it("readback helper must give an actionable hint for raw TypedArray arguments", async () => {
    await rawComputeTest("typed-array-hint", { backend: "webgpu" }, async ({ renderer }) => {
      await expect(readUintBuffer(renderer, new Uint32Array([1]) as any)).rejects.toThrow(
        /instancedArray\(count, "uint"\)/,
      );
    });
  });

  it("readback helper must hint the matching storage type for Int32Array", async () => {
    await rawComputeTest("int32-array-hint", { backend: "webgpu" }, async ({ renderer }) => {
      await expect(readIntBuffer(renderer, new Int32Array([1]) as any)).rejects.toThrow(
        /instancedArray\(count, "int"\)/,
      );
    });
  });

  it("shader error capture restores hooks for overlapping captures", async () => {
    const originalConsoleError = console.error;
    const debug: { onShaderError?: ((...args: unknown[]) => void) | null } = {
      onShaderError: null,
    };
    const renderer = {
      debug,
      backend: {},
    } as unknown as Parameters<typeof captureShaderErrors>[0];

    const first = captureShaderErrors(renderer);
    const second = captureShaderErrors(renderer);
    console.error("shader error: overlap test");
    await first.finish();
    expect(console.error).not.toBe(originalConsoleError);
    await second.finish();
    expect(console.error).toBe(originalConsoleError);
    expect(debug.onShaderError).toBeNull();
  });

  it("shader error capture waits for asynchronously delivered diagnostics", async () => {
    const debug: { onShaderError?: ((...args: unknown[]) => void) | null } = {
      onShaderError: null,
    };
    const renderer = {
      debug,
      backend: {},
    } as unknown as Parameters<typeof captureShaderErrors>[0];
    const capture = captureShaderErrors(renderer);
    setTimeout(() => {
      console.error("WebGPURenderer: Async compute pipeline creation failed: WGSL invalid");
    }, 0);
    const diagnostics = await capture.finish();
    expect(diagnostics).toMatch(/pipeline creation failed.*WGSL/i);
    expect(debug.onShaderError).toBeNull();
  });

  it("shader error capture surfaces WebGPU validation errors from its device error scope", async () => {
    const debug: { onShaderError?: ((...args: unknown[]) => void) | null } = {
      onShaderError: null,
    };
    let pushed = 0;
    let popped = 0;
    const device = {
      pushErrorScope: (filter: string) => {
        expect(filter).toBe("validation");
        pushed++;
      },
      popErrorScope: async () => {
        popped++;
        return { message: "createComputePipeline: WGSL parse error" };
      },
    };
    const renderer = {
      debug,
      backend: { device },
    } as unknown as Parameters<typeof captureShaderErrors>[0];
    const capture = captureShaderErrors(renderer);
    const diagnostics = await capture.finish();
    expect(pushed).toBe(1);
    expect(popped).toBe(1);
    expect(diagnostics).toMatch(/WebGPU validation error: createComputePipeline: WGSL parse error/);
  });

  it("shader error capture pushes one device error scope for overlapping captures", async () => {
    const debug: { onShaderError?: ((...args: unknown[]) => void) | null } = {
      onShaderError: null,
    };
    let pushes = 0;
    let pops = 0;
    const device = {
      pushErrorScope: () => {
        pushes++;
      },
      popErrorScope: async () => {
        pops++;
        return null;
      },
    };
    const renderer = {
      debug,
      backend: { device },
    } as unknown as Parameters<typeof captureShaderErrors>[0];
    const first = captureShaderErrors(renderer);
    const second = captureShaderErrors(renderer);
    expect(pushes).toBe(1);
    await first.finish({ waitForDiagnostics: false });
    expect(pops).toBe(1);
    await second.finish({ waitForDiagnostics: false });
    expect(pops).toBe(1);
  });

  it("documented maxAssertions counts assertions, not matrix rows", async () => {
    await gpuTest(
      "mat-stride",
      ({ closeAbs }) => {
        const rot = mat4(new Matrix4().makeRotationZ(Math.PI / 2));
        closeAbs(rot.mul(vec4(1, 0, 0, 1)), vec4(0, 1, 0, 1), 1e-6);
        closeAbs(rot.mul(vec4(0, 1, 0, 1)), vec4(-1, 0, 0, 1), 1e-6);
      },
      { maxAssertions: 3, backends: ["webgl"] },
    );
  });
});
