import { describe, it, expect } from "vitest";
import { float, int, uint, ivec2, ivec4, uvec2, vec2, vec3, vec4, mat4 } from "three/tsl";
import { Matrix4, StorageInstancedBufferAttribute } from "three/webgpu";
import {
  gpuTest,
  gpuFuzzTest,
  rawComputeTest,
  disposeRenderer,
  isBackendAvailable,
  readUintBuffer,
} from "../src/index.ts";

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

  it("int/uint assertions must preserve 32-bit integer precision", async () => {
    await expect(
      gpuTest("uint-precision", ({ eq }) => {
        eq(uint(16777216), uint(16777217));
      }),
    ).rejects.toThrow(/16777217/);
    await expect(
      gpuTest("int-precision", ({ eq }) => {
        eq(int(-16777217), int(-16777216));
      }),
    ).rejects.toThrow(/-16777217/);
    await gpuTest("uint-gt", ({ greaterThan }) => {
      greaterThan(uint(16777217), uint(16777216));
    });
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

  it("gpuFuzzTest must validate expected component count against output", async () => {
    await expect(
      gpuFuzzTest("broadcast-mask", {
        instances: 4,
        input: (i) => i,
        test: (x) => vec4(x, x, x, x),
        expected: (x) => x,
      }),
    ).rejects.toThrow(/components|expected/);
    await expect(
      gpuFuzzTest("broadcast-bogus", {
        instances: 2,
        input: (i) => i,
        test: (x) => vec2(x, x),
        expected: (x) => x,
      }),
    ).rejects.toThrow(/components|expected/);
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
  it("gpuTest preserves 32-bit precision for ivec/uvec vectors", async () => {
    await expect(
      gpuTest("ivec2-precision", ({ eq }) => {
        eq(ivec2(16777216, 1), ivec2(16777217, 1));
      }),
    ).rejects.toThrow(/16777217/);
    await expect(
      gpuTest("uvec2-precision", ({ eq }) => {
        eq(uvec2(16777216, 1), uvec2(16777217, 1));
      }),
    ).rejects.toThrow(/16777217/);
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

  it("gpuFuzzTest validates malformed expected values clearly", async () => {
    await expect(
      gpuFuzzTest("null-expected", {
        instances: 2,
        input: (i) => i,
        test: (x) => x,
        expected: () => null as unknown as number,
      }),
    ).rejects.toThrow(/number or array of numbers/);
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
